import json
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal, NotRequired, TypedDict

from server.storage.db import connect


class SourceRef(TypedDict):
    source_id: str
    name: str
    format: NotRequired[str]
    excerpt: NotRequired[str]


class BriefRun(TypedDict):
    id: str
    topic: str
    status: str
    sources: list[SourceRef]
    model_id: str
    result_markdown: str | None
    error_code: str | None
    created_at: str
    finished_at: str | None


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def create_run(db_path: Path, id: str, topic: str, sources: list[SourceRef], model_id: str) -> None:
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "INSERT INTO brief_runs (id,topic,status,sources,model_id,created_at) VALUES (?,?,'running',?,?,?)",
            (id, topic, json.dumps(sources, ensure_ascii=False), model_id, now()),
        )


def finish_run(
    db_path: Path, id: str, status: Literal["completed", "failed", "cancelled"], *,
    result_markdown: str | None = None, error_code: str | None = None,
) -> None:
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            """UPDATE brief_runs SET status=?,result_markdown=?,error_code=?,finished_at=?
               WHERE id=? AND status='running'""",
            (status, result_markdown, error_code, now(), id),
        )


def get_run(db_path: Path, id: str) -> BriefRun | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute("SELECT * FROM brief_runs WHERE id=?", (id,)).fetchone()
    if row is None:
        return None
    run = dict(row)
    run["sources"] = json.loads(run["sources"])
    return run


def interrupt_running(db_path: Path) -> None:
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "UPDATE brief_runs SET status='failed',error_code='interrupted',finished_at=? WHERE status='running'",
            (now(),),
        )


def list_runs(db_path: Path) -> list[dict]:
    with closing(connect(db_path)) as connection:
        rows = connection.execute(
            """SELECT id,topic,status,sources,model_id,error_code,created_at,finished_at,
                      substr(result_markdown, 1, 280) AS summary
               FROM brief_runs ORDER BY created_at DESC,id DESC"""
        ).fetchall()
    items = [dict(row) for row in rows]
    for item in items:
        item["sources"] = [{key: value for key, value in source.items() if key != "excerpt"}
                           for source in json.loads(item["sources"])]
    return items
