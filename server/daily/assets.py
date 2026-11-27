"""日报与本机书签、待办及简报的连接。"""
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import json
from typing import Literal
from uuid import UUID, uuid4, uuid5, NAMESPACE_URL

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, AwareDatetime, field_validator

from server.daily.client import sanitize_url
from server.storage.db import connect

router = APIRouter(prefix="/api")


def asset_record(row):
    return {**dict(row), "tags": json.loads(row["tags"])}


def clean_tags(tags: list[str]) -> list[str]:
    return list(dict.fromkeys(tag.strip() for tag in tags if tag.strip()))


class SnippetInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=120)
    language: str = Field(min_length=1, max_length=40)
    tags: list[str] = Field(default_factory=list, max_length=10)
    code: str = Field(min_length=1, max_length=20000)
    note: str = Field(default="", max_length=2000)

    @field_validator("title", "language", "code")
    @classmethod
    def nonblank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Empty field")
        return value


def insert_snippet(db, id: str, data: SnippetInput, stamp: str):
    db.execute(
        "INSERT OR IGNORE INTO snippets VALUES(?,?,?,?,?,?,?)",
        (id, data.title.strip(), data.language.strip(), json.dumps(clean_tags(data.tags), ensure_ascii=False),
         data.code, data.note.strip(), stamp),
    )


@router.get("/snippets")
def snippets(request: Request):
    with closing(connect(request.app.state.db_path)) as db:
        return {"items": [asset_record(row) for row in db.execute("SELECT * FROM snippets ORDER BY created_at DESC,id")]}


@router.post("/snippets")
def save_snippet(data: SnippetInput, request: Request):
    id = str(uuid4())
    with closing(connect(request.app.state.db_path)) as db, db:
        insert_snippet(db, id, data, datetime.now(timezone.utc).isoformat())
    return {"id": id}


@router.delete("/snippets/{id}")
def delete_snippet(id: str, request: Request):
    with closing(connect(request.app.state.db_path)) as db, db:
        db.execute("DELETE FROM snippets WHERE id=?", (id,))
    return {"status": "ok"}


class BookmarkInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=1000)
    summary: str = Field(default="", max_length=12000)
    source: str = Field(default="", max_length=500)
    url: str | None = Field(default=None, max_length=4000)

    tags: list[str] | None = Field(default=None, max_length=10)
    note: str | None = Field(default=None, max_length=2000)
    origin: Literal["daily", "github", "web"] | None = None

    @field_validator("url")
    @classmethod
    def valid_url(cls, value):
        if value is None:
            return None
        value = value.strip()
        try:
            safe = sanitize_url(value)
        except ValueError:
            safe = None
        if safe is None or any(char.isspace() or ord(char) < 32 or char == chr(92) for char in value):
            raise ValueError("Invalid URL")
        return safe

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
        return {"items": [asset_record(row) for row in db.execute("SELECT * FROM bookmarks ORDER BY created_at DESC,key")]}


@router.put("/collections")
def save_bookmark(data: BookmarkInput, request: Request):
    key = bookmark_key(data)
    now = datetime.now(timezone.utc).isoformat()
    with closing(connect(request.app.state.db_path)) as db, db:
        db.execute(
            """INSERT INTO bookmarks(key,title,summary,url,source,created_at,tags,note,origin)
               VALUES(?,?,?,?,?,?,?,?,?)
               ON CONFLICT(key) DO UPDATE SET title=excluded.title,
                 summary=CASE WHEN excluded.summary='' THEN bookmarks.summary ELSE excluded.summary END,
                 source=excluded.source, origin=excluded.origin,
                 tags=COALESCE(?,bookmarks.tags), note=COALESCE(?,bookmarks.note)""",
            (key, data.title, data.summary, data.url, data.source, now,
             json.dumps(clean_tags(data.tags or []), ensure_ascii=False), data.note or "",
             data.origin or ("github" if data.source == "GitHub" else "daily"),
             None if data.tags is None else json.dumps(clean_tags(data.tags), ensure_ascii=False), data.note),
        )
    return {"key": key}


@router.delete("/collections/{key}")
def delete_bookmark(key: str, request: Request):
    with closing(connect(request.app.state.db_path)) as db, db:
        db.execute("DELETE FROM bookmarks WHERE key=?", (key,))
    return {"status": "ok"}


@router.post("/collections/import-examples")
def import_collection_examples(request: Request):
    stamp = datetime.now(timezone.utc).isoformat()
    snippet = SnippetInput(title="读取 JSON 文件", language="Python", tags=["示例", "文件处理"],
                           code='import json\nfrom pathlib import Path\n\ndata = json.loads(Path("data.json").read_text(encoding="utf-8"))',
                           note="用 UTF-8 读取本机 JSON 配置。")
    bookmark = BookmarkInput(title="Python 标准库文档", url="https://docs.python.org/3/library/",
                             source="Python 文档", origin="web", tags=["示例", "参考"],
                             note="查找 Python 内置模块与常用 API。")
    with closing(connect(request.app.state.db_path)) as db, db:
        insert_snippet(db, "example-json", snippet, stamp)
        db.execute(
            """INSERT OR IGNORE INTO bookmarks(key,title,summary,url,source,created_at,tags,note,origin)
               VALUES(?,?,'',?,?,?,?,?,?)""",
            (bookmark_key(bookmark), bookmark.title, bookmark.url, bookmark.source, stamp,
             json.dumps(bookmark.tags, ensure_ascii=False), bookmark.note, bookmark.origin),
        )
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
def todos(request: Request, include_completed: bool = False):
    with closing(connect(request.app.state.db_path)) as db:
        return {"items": [dict(row) for row in db.execute(
            "SELECT * FROM daily_todos WHERE (? OR completed_at IS NULL) ORDER BY due_at,id", (include_completed,))]}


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
