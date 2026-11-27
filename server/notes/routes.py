"""随记路由：/api/notes。本地 SQLite 存储的增删改查；no-store 由 server/app.py 的中间件统一提供。"""

from contextlib import closing
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, model_validator

from server.briefs.repository import now
from server.storage.db import connect

router = APIRouter(prefix="/api/notes")

# LIKE 通配符按普通字符匹配：搜索词统一转义后交给参数化的 LIKE ? ESCAPE '\'。
ESCAPES = str.maketrans({"\\": "\\\\", "%": "\\%", "_": "\\_"})


class NoteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = None
    body: str

    @model_validator(mode="after")
    def clean(self):
        self.title = None if self.title is None else self.title.strip() or None
        if self.title is not None and len(self.title) > 120:
            raise ValueError("标题过长")
        if not self.body.strip():
            raise ValueError("正文不能为空")
        if len(self.body) > 20000:
            raise ValueError("正文过长")
        try:  # JSON 转义的孤立代理项（如 \ud800）通过 str 校验，但 sqlite3 编码时抛 UnicodeEncodeError → 500。
            self.body.encode("utf-8")
        except UnicodeEncodeError:
            raise HTTPException(422, "内容不是有效的 UTF-8 文本。") from None
        return self


def excerpt(row) -> str:
    if row["title"]:
        return row["title"]
    for line in row["body"].splitlines():
        line = line.strip()
        if line:
            return line[:80]
    return ""


def summary(row) -> dict:
    return {"id": row["id"], "title": row["title"], "excerpt": excerpt(row), "updated_at": row["updated_at"]}


def list_notes(db_path: Path, q: str | None, limit: int, offset: int) -> dict:
    clause, params = "", []
    if q is not None:
        pattern = "%" + q.translate(ESCAPES) + "%"
        clause = "WHERE title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\'"
        params = [pattern, pattern]
    with closing(connect(db_path)) as connection:
        # 多取一行判断是否还有下一页；LIKE 对 ASCII 不区分大小写（SQLite 默认行为，可接受）。
        rows = connection.execute(
            f"SELECT id,title,body,updated_at FROM notes {clause} ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?",
            [*params, limit + 1, offset],
        ).fetchall()
    return {"items": [summary(row) for row in rows[:limit]], "next_offset": offset + limit if len(rows) > limit else None}


def get_note(db_path: Path, id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute("SELECT id,title,body,created_at,updated_at FROM notes WHERE id=?", (id,)).fetchone()
    return dict(row) if row else None


def create_note(db_path: Path, title: str | None, body: str) -> dict:
    id = str(uuid4())
    timestamp = now()
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "INSERT INTO notes (id,title,body,created_at,updated_at) VALUES (?,?,?,?,?)",
            (id, title, body, timestamp, timestamp),
        )
    return get_note(db_path, id)


def update_note(db_path: Path, id: str, title: str | None, body: str) -> dict | None:
    """ID 不存在时返回 None。"""
    with closing(connect(db_path)) as connection, connection:
        cursor = connection.execute("UPDATE notes SET title=?,body=?,updated_at=? WHERE id=?", (title, body, now(), id))
        if cursor.rowcount == 0:
            return None
    return get_note(db_path, id)


def delete_note(db_path: Path, id: str) -> bool:
    with closing(connect(db_path)) as connection, connection:
        cursor = connection.execute("DELETE FROM notes WHERE id=?", (id,))
    return cursor.rowcount > 0


def _note_id(id: str) -> str:
    try:
        UUID(id)
    except ValueError:
        raise HTTPException(422, "随记标识不合法。") from None
    return id


@router.get("")
def list_route(request: Request, q: str | None = Query(None, max_length=200),
               limit: int = Query(30, ge=1, le=100), offset: int = Query(0, ge=0)):
    return JSONResponse(list_notes(request.app.state.db_path, q, limit, offset))


@router.post("")
def create_route(payload: NoteInput, request: Request):
    note = create_note(request.app.state.db_path, payload.title, payload.body)
    return JSONResponse(note, status_code=201)


@router.put("/{id}")
def update_route(id: str, payload: NoteInput, request: Request):
    _note_id(id)
    note = update_note(request.app.state.db_path, id, payload.title, payload.body)
    if note is None:
        raise HTTPException(404, "找不到该随记。")
    return JSONResponse(note)


@router.delete("/{id}")
def delete_route(id: str, request: Request):
    _note_id(id)
    if not delete_note(request.app.state.db_path, id):
        raise HTTPException(404, "找不到该随记。")
    return Response(status_code=204)


@router.get("/{id}")
def detail_route(id: str, request: Request):
    _note_id(id)
    note = get_note(request.app.state.db_path, id)
    if note is None:
        raise HTTPException(404, "找不到该随记。")
    return JSONResponse(note)
