"""文件夹路由：/api/document-folders。文件夹只是资料库的元数据组织，不移动磁盘文件；no-store 由 server/app.py 的中间件统一提供。"""

import sqlite3
from contextlib import closing
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, model_validator

from server.briefs.repository import now
from server.storage.db import connect

router = APIRouter(prefix="/api/document-folders")

ROOT_ID = "00000000-0000-4000-8000-0000000000f0"
NOT_FOUND = "找不到目标文件夹。"


def fail(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status)


class FolderInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    parent_id: str
    name: str

    @model_validator(mode="after")
    def clean(self):
        self.name = self.name.strip()
        if not 1 <= len(self.name) <= 60:
            raise ValueError("文件夹名称需为 1–60 个字符")
        return self


class FolderPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = None
    parent_id: str | None = None

    @model_validator(mode="after")
    def clean(self):
        if not self.model_fields_set or any(getattr(self, key) is None for key in self.model_fields_set):
            raise ValueError("Empty patch or null value")
        if self.name is not None:
            self.name = self.name.strip()
            if not 1 <= len(self.name) <= 60:
                raise ValueError("文件夹名称需为 1–60 个字符")
        return self


def get_folder(db_path, id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute("SELECT * FROM document_folders WHERE id=?", (id,)).fetchone()
    return dict(row) if row else None


def resolve_folder(db_path, folder_id: str | None) -> str | None:
    """校验可选 folder_id 参数：None 表示未指定（按根处理），未知文件夹 → 404。供 catalog 与导入路由复用。"""
    if folder_id is not None and get_folder(db_path, folder_id) is None:
        raise HTTPException(404, NOT_FOUND)
    return folder_id


def count_documents(connection, folder_id: str) -> int:
    # folder_id 为 NULL 的历史/新注册资料按根目录处理。
    condition = "folder_id = ? OR folder_id IS NULL" if folder_id == ROOT_ID else "folder_id = ?"
    return connection.execute(
        f"SELECT COUNT(*) FROM documents WHERE trashed_at IS NULL AND ({condition})", (folder_id,)).fetchone()[0]


def descendants(connection, folder_id: str) -> set[str]:
    found: set[str] = set()
    frontier = [folder_id]
    while frontier:
        marks = ",".join("?" * len(frontier))
        rows = connection.execute(f"SELECT id FROM document_folders WHERE parent_id IN ({marks})", frontier).fetchall()
        frontier = [row["id"] for row in rows if row["id"] not in found]
        found.update(frontier)
    return found


def folder_path(db_path, folder_id: str) -> str:
    """根到目标文件夹的名称路径快照（斜杠连接），供任务固化历史展示。"""
    with closing(connect(db_path)) as connection:
        names: list[str] = []
        current: str | None = folder_id
        while current:
            row = connection.execute("SELECT parent_id,name FROM document_folders WHERE id=?", (current,)).fetchone()
            if row is None:
                break
            names.append(row["name"])
            current = row["parent_id"]
    return "/".join(reversed(names))


def sibling_conflict(connection, parent_id: str, name: str, folder_id: str | None = None) -> bool:
    condition = "AND id != ?" if folder_id else ""
    values = (parent_id, name) + ((folder_id,) if folder_id else ())
    return connection.execute(
        f"SELECT 1 FROM document_folders WHERE parent_id=? AND name=? {condition}", values).fetchone() is not None


@router.get("")
def list_folders(request: Request):
    with closing(connect(request.app.state.db_path)) as connection:
        items = []
        for row in connection.execute("SELECT * FROM document_folders ORDER BY created_at,id"):
            folder = dict(row)
            items.append({"id": folder["id"], "parent_id": folder["parent_id"], "name": folder["name"],
                          "document_count": count_documents(connection, folder["id"])})
    return {"items": items}


@router.post("")
def create(data: FolderInput, request: Request):
    db_path = request.app.state.db_path
    if get_folder(db_path, data.parent_id) is None:
        raise HTTPException(404, NOT_FOUND)
    id = str(uuid4())
    stamp = now()
    try:
        with closing(connect(db_path)) as connection, connection:
            if sibling_conflict(connection, data.parent_id, data.name):
                return fail(409, "folder_exists", "同级已存在同名文件夹。")
            connection.execute("INSERT INTO document_folders VALUES (?,?,?,?,?)",
                               (id, data.parent_id, data.name, stamp, stamp))
    except sqlite3.IntegrityError:  # 唯一索引兜底并发
        return fail(409, "folder_exists", "同级已存在同名文件夹。")
    return JSONResponse({"id": id, "parent_id": data.parent_id, "name": data.name, "document_count": 0}, status_code=201)


@router.patch("/{id}")
def update(id: str, data: FolderPatch, request: Request):
    db_path = request.app.state.db_path
    folder = get_folder(db_path, id)
    if folder is None:
        raise HTTPException(404, NOT_FOUND)
    fields = data.model_dump(exclude_unset=True)
    if "name" in fields and id == ROOT_ID:
        raise HTTPException(409, "根文件夹不能改名。")
    name = fields.get("name", folder["name"])
    parent_id = fields.get("parent_id", folder["parent_id"])
    try:
        with closing(connect(db_path)) as connection:
            if connection.execute("SELECT 1 FROM document_folders WHERE id=?", (parent_id,)).fetchone() is None:
                raise HTTPException(404, NOT_FOUND)
            if parent_id != folder["parent_id"] and (parent_id == id or parent_id in descendants(connection, id)):
                return fail(422, "folder_cycle", "不能移动到自身或其子文件夹。")
            if sibling_conflict(connection, parent_id, name, id):
                return fail(409, "folder_exists", "同级已存在同名文件夹。")
            with connection:
                connection.execute("UPDATE document_folders SET name=?, parent_id=?, updated_at=? WHERE id=?",
                                   (name, parent_id, now(), id))
            return {"id": id, "parent_id": parent_id, "name": name, "document_count": count_documents(connection, id)}
    except sqlite3.IntegrityError:  # 唯一索引兜底并发（与 create 同一竞态窗口）
        return fail(409, "folder_exists", "同级已存在同名文件夹。")


@router.delete("/{id}")
def remove(id: str, request: Request):
    db_path = request.app.state.db_path
    if id == ROOT_ID:
        raise HTTPException(409, "根文件夹不能删除。")
    if get_folder(db_path, id) is None:
        raise HTTPException(404, NOT_FOUND)
    with closing(connect(db_path)) as connection:
        has_children = connection.execute("SELECT 1 FROM document_folders WHERE parent_id=? LIMIT 1", (id,)).fetchone()
        # 回收站资料保留 folder_id，同样阻止删除，避免恢复时文件夹已消失。
        has_documents = connection.execute("SELECT 1 FROM documents WHERE folder_id=? LIMIT 1", (id,)).fetchone()
        if has_children or has_documents:
            raise HTTPException(409, "只能删除空文件夹。")
        with connection:
            connection.execute("DELETE FROM document_folders WHERE id=?", (id,))
    return Response(status_code=204)
