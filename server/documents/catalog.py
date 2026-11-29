import json
import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from server.documents.files import SourceError, resolve_source, source_chunks
from server.documents.folders import ROOT_ID, resolve_folder
from server.documents.repository import decode_document, get_document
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

    @model_validator(mode="after")
    def validate_patch(self):
        if not self.model_fields_set or any(getattr(self, key) is None for key in self.model_fields_set):
            raise ValueError("Empty patch or null value")
        if self.tags is not None:
            self.tags = DocumentInput.clean_tags(self.tags)
        return self


def available_document(root: Path, document: dict) -> dict:
    try:
        resolve_source(root, document["relative_path"])
        available = True
    except SourceError:
        available = False
    return document | {"available": available}


@router.get("")
def list_documents(request: Request, q: str = "", tag: str | None = None, folder_id: str = "all"):
    state = request.app.state
    clauses = ["trashed_at IS NULL"]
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
    try:
        with closing(connect(state.db_path)) as connection, connection:
            values = dict(fields)
            if "tags" in values:
                values["tags"] = json.dumps(values["tags"], ensure_ascii=False)
            assignments = ", ".join(f"{field}=?" for field in values)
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
    return source_chunks(state.settings.source_dir, document["relative_path"])
