import json
from contextlib import closing
from pathlib import Path
from typing import Literal
from uuid import uuid4

from server.briefs.repository import now
from server.storage.db import connect

TURN_KEYS = (
    "id,session_id,request_id,user_text,assistant_text,status,error_code,model_id,source_names_json,created_at,finished_at"
)


def _turn(row) -> dict:
    turn = dict(row)
    turn["source_names"] = json.loads(turn.pop("source_names_json"))
    return turn


def create_session(db_path: Path, title: str = "新对话") -> dict:
    id = str(uuid4())
    timestamp = now()
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "INSERT INTO chat_sessions (id,title,created_at,updated_at) VALUES (?,?,?,?)",
            (id, title, timestamp, timestamp),
        )
    return {"id": id, "title": title, "created_at": timestamp, "updated_at": timestamp}


def list_sessions(db_path: Path) -> list[dict]:
    with closing(connect(db_path)) as connection:
        rows = connection.execute(
            "SELECT * FROM chat_sessions ORDER BY updated_at DESC, id DESC"
        ).fetchall()
    return [dict(row) for row in rows]


def get_session(db_path: Path, session_id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute("SELECT * FROM chat_sessions WHERE id=?", (session_id,)).fetchone()
        if row is None:
            return None
        turns = connection.execute(
            f"SELECT {TURN_KEYS} FROM chat_turns WHERE session_id=? ORDER BY created_at, id",
            (session_id,),
        ).fetchall()
    session = dict(row)
    session["turns"] = [_turn(turn) for turn in turns]
    return session


def rename_session(db_path: Path, session_id: str, title: str) -> dict | None:
    with closing(connect(db_path)) as connection, connection:
        cursor = connection.execute(
            "UPDATE chat_sessions SET title=?,updated_at=? WHERE id=?",
            (title, now(), session_id),
        )
        if cursor.rowcount == 0:
            return None
    return get_session(db_path, session_id)


def delete_session(db_path: Path, session_id: str) -> Literal["deleted", "missing", "running"]:
    with closing(connect(db_path)) as connection, connection:
        connection.execute("BEGIN IMMEDIATE")
        running = connection.execute(
            "SELECT 1 FROM chat_turns WHERE session_id=? AND status='running' LIMIT 1", (session_id,)
        ).fetchone()
        if running:
            return "running"
        connection.execute("DELETE FROM chat_turns WHERE session_id=?", (session_id,))
        cursor = connection.execute("DELETE FROM chat_sessions WHERE id=?", (session_id,))
        return "deleted" if cursor.rowcount else "missing"


def create_turn(
    db_path: Path, session_id: str, request_id: str, user_text: str,
    model_id: str, source_names: list[str],
) -> dict:
    id = str(uuid4())
    timestamp = now()
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "INSERT INTO chat_turns (id,session_id,request_id,user_text,status,model_id,source_names_json,created_at) "
            "VALUES (?,?,?,?,'running',?,?,?)",
            (id, session_id, request_id, user_text, model_id, json.dumps(source_names, ensure_ascii=False), timestamp),
        )
        connection.execute(
            "UPDATE chat_sessions SET updated_at=? WHERE id=?",
            (timestamp, session_id),
        )
    return get_turn(db_path, id)


def finish_turn(
    db_path: Path, turn_id: str, status: Literal["completed", "failed", "cancelled"], *,
    assistant_text: str | None = None, error_code: str | None = None,
) -> None:
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "UPDATE chat_turns SET status=?,assistant_text=?,error_code=?,finished_at=? WHERE id=? AND status='running'",
            (status, assistant_text, error_code, now(), turn_id),
        )


def get_turn(db_path: Path, turn_id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute(f"SELECT {TURN_KEYS} FROM chat_turns WHERE id=?", (turn_id,)).fetchone()
    return _turn(row) if row else None


def get_turn_by_request(db_path: Path, session_id: str, request_id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute(
            f"SELECT {TURN_KEYS} FROM chat_turns WHERE session_id=? AND request_id=?",
            (session_id, request_id),
        ).fetchone()
    return _turn(row) if row else None


def interrupt_running(db_path: Path) -> None:
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "UPDATE chat_turns SET status='failed',error_code='interrupted',finished_at=? WHERE status='running'",
            (now(),),
        )
