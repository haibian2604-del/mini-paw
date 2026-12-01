import json
import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from server.documents.files import SourceError, chunks_from_text, resolve_source, source_chunks
from server.documents.folders import NOT_FOUND, ROOT_ID, resolve_folder
from server.documents.repository import decode_document, get_document
from server.documents.versions import active_text
from server.storage.db import connect

router = APIRouter(prefix="/api/documents")


class DocumentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    relative_path: str = Field(min_length=1, max_length=255)
    tags: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("tags")
    @classmethod
    def clean_tags(cls, tags: list[str]) -> list[str]:
        values = [tag.strip() for tag in tags]
        if any(not 1 <= len(tag) <= 40 for tag in values):
            raise ValueError("Invalid tag length")
        return list(dict.fromkeys(values))


class DocumentPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    relative_path: str | None = Field(default=None, min_length=1, max_length=255)
    tags: list[str] | None = Field(default=None, max_length=20)
    folder_id: str | None = Field(default=None, min_length=1, max_length=64)  # 移动目标目录，根 ID 表示未分类

    @model_validator(mode="after")
    def validate_patch(self):
        if not self.model_fields_set or any(getattr(self, key) is None for key in self.model_fields_set):
            raise ValueError("Empty patch or null value")
        if self.tags is not None:
            self.tags = DocumentInput.clean_tags(self.tags)
        return self


def available_document(root: Path, document: dict) -> dict:
    if document.get("active_version_id"):
        return document | {"available": True}  # 应用管理的版本内容可读，不依赖本机原文件
    try:
        resolve_source(root, document["relative_path"])
        available = True
    except SourceError:
        available = False
    return document | {"available": available}


def name_taken(connection, folder_id: str, name: str, exclude_id: str | None = None) -> bool:
    """目录内活跃资料的显示名占用检查（NULL folder_id 视为根）；显示名缺省回落 relative_path。"""
    condition = "AND id != ?" if exclude_id else ""
    values = (name, folder_id, folder_id, ROOT_ID) + ((exclude_id,) if exclude_id else ())
    return connection.execute(
        "SELECT 1 FROM documents WHERE trashed_at IS NULL AND COALESCE(display_name, relative_path)=? "
        f"AND (folder_id = ? OR (folder_id IS NULL AND ? = ?)) {condition}", values).fetchone() is not None


@router.get("")
def list_documents(request: Request, q: str = "", tag: str | None = None, folder_id: str = "all", trash: str = ""):
    state = request.app.state
    clauses = ["trashed_at IS NOT NULL" if trash else "trashed_at IS NULL"]
    values: list[str] = []
    if folder_id != "all":
        # folder_id 为 NULL 的资料按根目录归档。
        clauses.append("folder_id = ?" if folder_id != ROOT_ID else "(folder_id = ? OR folder_id IS NULL)")
        values.append(folder_id)
    with closing(connect(state.db_path)) as connection:
        documents = [decode_document(row) for row in connection.execute(
            f"SELECT * FROM documents WHERE {' AND '.join(clauses)} ORDER BY relative_path,id", values)]
    items = [available_document(state.settings.source_dir, item) for item in documents
             if q.casefold() in item["relative_path"].casefold() and (tag is None or tag in item["tags"])]
    return {"items": items}


@router.post("")
def register(data: DocumentInput, request: Request, verify_chunks: bool = False, folder_id: str | None = None):
    state = request.app.state
    metadata = resolve_source(state.settings.source_dir, data.relative_path)
    folder_id = resolve_folder(state.db_path, folder_id)
    if verify_chunks and not source_chunks(state.settings.source_dir, metadata["name"])["items"]:
        raise HTTPException(422, "文件中没有可选文字片段")
    id = str(uuid4())
    try:
        with closing(connect(state.db_path)) as connection, connection:
            connection.execute("INSERT INTO documents (id,relative_path,tags,folder_id) VALUES (?,?,?,?)",
                               (id, metadata["name"], json.dumps(data.tags, ensure_ascii=False), folder_id))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "该资料已归档") from None
    return available_document(state.settings.source_dir, get_document(state.db_path, id))


@router.patch("/{id}")
def update(id: str, data: DocumentPatch, request: Request):
    state = request.app.state
    document = get_document(state.db_path, id)
    if document is None:
        raise HTTPException(404, "找不到资料")
    fields = data.model_dump(exclude_unset=True)
    if "relative_path" in fields:
        resolve_source(state.settings.source_dir, fields["relative_path"])
    moving = "folder_id" in fields
    try:
        with closing(connect(state.db_path)) as connection:
            connection.execute("BEGIN IMMEDIATE")  # 写事务内校验目录与占用，串行化并发移动
            values = dict(fields)
            if "tags" in values:
                values["tags"] = json.dumps(values["tags"], ensure_ascii=False)
            target = None
            if moving:
                # 根目录资料按惯例存 NULL，与 register/list/name_taken 一致；目标目录必须在
                # 同一写事务内校验，否则与删除目录并发时资料会指向已删除的文件夹。
                target = None if fields["folder_id"] == ROOT_ID else fields["folder_id"]
                if target is not None and connection.execute(
                        "SELECT 1 FROM document_folders WHERE id=?", (target,)).fetchone() is None:
                    raise HTTPException(404, NOT_FOUND)
                values["folder_id"] = target
            if moving and name_taken(connection, target or ROOT_ID,
                                     document["display_name"] or document["relative_path"], exclude_id=id):
                return JSONResponse({"error": {"code": "display_name_conflict", "message": "目标文件夹已有同名资料。"}},
                                    status_code=409)
            assignments = ", ".join(f"{field}=?" for field in values)
            with connection:
                connection.execute(f"UPDATE documents SET {assignments} WHERE id=?", (*values.values(), id))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "该路径已被其他资料使用") from None
    return available_document(state.settings.source_dir, get_document(state.db_path, id))


@router.get("/{id}/chunks")
def chunks(id: str, request: Request):
    state = request.app.state
    document = get_document(state.db_path, id)
    if document is None:
        raise HTTPException(404, "找不到资料")
    # 统一活跃版本读取：版本化资料读版本文件，旧资料仍读本机原文件。
    return chunks_from_text(active_text(document, db_path=state.db_path, source_dir=state.settings.source_dir,
                                       versions_dir=state.settings.data_dir / "versions"))


class RestoreRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    folder_id: str | None = Field(default=None, min_length=1, max_length=64)
    display_name: str | None = Field(default=None, min_length=1, max_length=120)

    @field_validator("display_name")
    @classmethod
    def clean_name(cls, name: str | None) -> str | None:
        return name.strip() if name else name


@router.post("/{id}/restore")
def restore(id: str, data: RestoreRequest, request: Request):
    """恢复回收站资料：保留原 ID 与版本；目标目录已有同名活跃资料时返回 409，可用新目录或新名称恢复。"""
    state = request.app.state
    document = get_document(state.db_path, id)
    if document is None:
        raise HTTPException(404, "找不到资料")
    if document["trashed_at"] is None:
        raise HTTPException(409, "资料不在回收站")
    folder_id = resolve_folder(state.db_path, data.folder_id) if data.folder_id is not None else document["folder_id"]
    # NULL folder_id 按根目录参与重名检查（显示名缺省回落 relative_path）。
    name = data.display_name or document["display_name"] or document["relative_path"]
    with closing(connect(state.db_path)) as connection:
        if name_taken(connection, folder_id or ROOT_ID, name, exclude_id=id):
            return JSONResponse({"error": {"code": "display_name_conflict", "message": "目标文件夹已有同名资料。"}},
                                status_code=409)
    values = {"trashed_at": None}
    if data.folder_id is not None:
        values["folder_id"] = folder_id
    if data.display_name:
        values["display_name"] = name
    with closing(connect(state.db_path)) as connection, connection:
        assignments = ", ".join(f"{field}=?" for field in values)
        connection.execute(f"UPDATE documents SET {assignments} WHERE id=?", (*values.values(), id))
    return available_document(state.settings.source_dir, get_document(state.db_path, id))
