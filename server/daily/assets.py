"""日报与本机书签、待办及简报的连接。"""
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import json
from uuid import UUID, uuid4, uuid5, NAMESPACE_URL

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, AwareDatetime, field_validator

from server.daily.client import sanitize_url
from server.storage.db import connect

router = APIRouter(prefix="/api")


class BookmarkInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=1000)
    summary: str = Field(default="", max_length=12000)
    source: str = Field(default="", max_length=500)
    url: str | None = Field(default=None, max_length=4000)

    @field_validator("url")
    @classmethod
    def valid_url(cls, value):
        if value is not None and sanitize_url(value) is None:
            raise ValueError("Invalid URL")
        return value

    @field_validator("title")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("Empty title")
        return value.strip()


def bookmark_key(data: BookmarkInput):
    return sha256((data.url or f"{data.source}\n{data.title}").encode()).hexdigest()


@router.get("/collections")
def collections(request: Request):
    with closing(connect(request.app.state.db_path)) as db:
        return {"items": [dict(row) for row in db.execute("SELECT * FROM bookmarks ORDER BY created_at DESC,key")]}


@router.put("/collections")
def save_bookmark(data: BookmarkInput, request: Request):
    key = bookmark_key(data)
    now = datetime.now(timezone.utc).isoformat()
    with closing(connect(request.app.state.db_path)) as db, db:
        db.execute(
            """INSERT INTO bookmarks(key,title,summary,url,source,created_at) VALUES(?,?,?,?,?,?)
               ON CONFLICT(key) DO UPDATE SET title=excluded.title,summary=excluded.summary,source=excluded.source""",
            (key, data.title, data.summary, data.url, data.source, now),
        )
    return {"key": key}


@router.delete("/collections/{key}")
def delete_bookmark(key: str, request: Request):
    with closing(connect(request.app.state.db_path)) as db, db:
        db.execute("DELETE FROM bookmarks WHERE key=?", (key,))
    return {"status": "ok"}


class TodoInput(BaseModel):
    request_id: UUID = Field(default_factory=uuid4)
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=1000)
    context: str = Field(max_length=16000)
    due_at: AwareDatetime

    @field_validator("title")
    @classmethod
    def nonblank(cls, value):
        if not value.strip():
            raise ValueError("Empty title")
        return value.strip()


@router.get("/daily-todos")
def todos(request: Request):
    with closing(connect(request.app.state.db_path)) as db:
        return {"items": [dict(row) for row in db.execute(
            "SELECT * FROM daily_todos WHERE completed_at IS NULL ORDER BY due_at,id")]}


@router.post("/daily-todos")
def create_todo(data: TodoInput, request: Request):
    id = str(data.request_id)
    now = datetime.now(timezone.utc).isoformat()
    with closing(connect(request.app.state.db_path)) as db, db:
        db.execute("INSERT OR IGNORE INTO daily_todos VALUES(?,?,?,?,NULL,?)",
                   (id, data.title, data.context, data.due_at.astimezone(timezone.utc).isoformat(), now))
    return {"id": id}


@router.patch("/daily-todos/{id}")
def complete_todo(id: str, request: Request):
    with closing(connect(request.app.state.db_path)) as db, db:
        row = db.execute("SELECT 1 FROM daily_todos WHERE id=?", (id,)).fetchone()
        if row is None:
            raise HTTPException(404, "找不到待办")
        db.execute("UPDATE daily_todos SET completed_at=COALESCE(completed_at,?) WHERE id=?",
                   (datetime.now(timezone.utc).isoformat(), id))
    return {"status": "ok"}


class SaveBrief(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_id: str = Field(min_length=1, max_length=100)
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")


@router.post("/ai-daily/brief")
def save_brief(data: SaveBrief, request: Request):
    try:
        datetime.strptime(data.date, "%Y-%m-%d")
    except ValueError:
        raise HTTPException(422, "日期格式无效") from None
    with closing(connect(request.app.state.db_path)) as db, db:
        row = db.execute(
            """SELECT * FROM chat_turns WHERE session_id=? AND status='completed'
               ORDER BY created_at DESC,id DESC LIMIT 1""", (data.session_id,),
        ).fetchone()
        if row is None or not row["assistant_text"]:
            raise HTTPException(409, "请先完成一次 AI 摘要生成")
        id = str(uuid5(NAMESPACE_URL, "mini-paw:daily:" + row["id"]))
        now = datetime.now(timezone.utc).isoformat()
        db.execute(
            """INSERT OR IGNORE INTO brief_runs
               (id,topic,status,sources,model_id,created_at,finished_at,result_markdown)
               VALUES(?,?,'completed',?,?,?,?,?)""",
            (id, f"AI 日报执行摘要 · {data.date}", json.dumps([{"source_id": "S1", "name": f"AIHOT 日报 · {data.date}"}], ensure_ascii=False),
             row["model_id"], row["created_at"], now, row["assistant_text"]),
        )
    return {"id": id}
