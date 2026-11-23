import os
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from server.careers.time import normalize_time
from server.documents.files import MAX_CHARS, SourceError, extract_pdf, open_directory, read_source, source_format
from server.documents.repository import get_document
from server.storage.db import connect

router = APIRouter(prefix="/api/resume-versions")


class ResumeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: str = Field(min_length=1, max_length=200)
    document_id: str | None = Field(default=None, min_length=1)
    markdown: str | None = Field(default=None, min_length=1, max_length=32000)
    parent_version_id: str | None = Field(default=None, min_length=1)

    @field_validator("label", "markdown")
    @classmethod
    def nonblank(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("Blank text")
        return value

    @model_validator(mode="after")
    def one_source(self):
        allowed = {"label", "document_id"} if self.document_id is not None else {"label", "markdown", "parent_version_id"}
        if self.model_fields_set != allowed or any(getattr(self, field) is None for field in allowed):
            raise ValueError("Select one resume source")
        return self


def get_version(db_path: Path, id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute("SELECT * FROM resume_versions WHERE id=?", (id,)).fetchone()
    return dict(row) if row else None


def resume_file_url(id: str) -> str:
    return f"/api/resume-versions/{id}/file"


def public_version(version: dict) -> dict:
    return {key: value for key, value in version.items() if key != "snapshot_path"} | {
        "file_url": resume_file_url(version["id"]),
    }


@router.get("")
def list_versions(request: Request):
    with closing(connect(request.app.state.db_path)) as connection:
        items = [public_version(dict(row)) for row in connection.execute(
            "SELECT * FROM resume_versions ORDER BY created_at DESC,id"
        )]
    return {"items": items}


@router.post("")
def create_version(data: ResumeInput, request: Request):
    state = request.app.state
    if data.document_id is not None:
        document = get_document(state.db_path, data.document_id)
        if document is None:
            raise HTTPException(404, "找不到资料")
        name = document["relative_path"]
        format_name = source_format(name)
        try:
            with open_directory(state.settings.source_dir) as directory:
                content = read_source(directory, name)
        except FileNotFoundError:
            raise HTTPException(404, "找不到简历原件") from None
        except OSError:
            raise SourceError("source_unreadable", name) from None
    else:
        if get_version(state.db_path, data.parent_version_id) is None:
            raise HTTPException(404, "找不到父简历版本")
        format_name = "md"
        try:
            content = data.markdown.encode("utf-8")
        except UnicodeEncodeError:
            raise SourceError("invalid_utf8") from None
    if not content:
        raise HTTPException(422, "简历文件为空")

    id = str(uuid4())
    filename = f"{id}.{format_name}"
    version = {
        "id": id,
        "label": data.label.strip(),
        "snapshot_path": f"resumes/{filename}",
        "format": format_name,
        "created_at": normalize_time(datetime.now(timezone.utc)),
        "parent_version_id": data.parent_version_id,
        "document_id": data.document_id,
    }
    snapshots = state.settings.data_dir / "resumes"
    try:
        snapshots.mkdir(mode=0o700, exist_ok=True)
        with open_directory(snapshots) as directory:
            publish_version(state.db_path, directory, filename, content, version)
    except (OSError, sqlite3.Error):
        raise HTTPException(500, "无法保存简历快照") from None
    return public_version(version)


def publish_version(db_path: Path, directory: int, filename: str, content: bytes, version: dict):
    pending = f".pending-{filename}"
    fd = os.open(pending, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=directory)
    published = False
    try:
        try:
            with os.fdopen(fd, "wb") as file:
                file.write(content)
                file.flush()
                os.fsync(file.fileno())
            if read_source(directory, pending) != content:
                raise OSError("Incomplete resume snapshot")
            os.link(pending, filename, src_dir_fd=directory, dst_dir_fd=directory, follow_symlinks=False)
            published = True
        finally:
            os.unlink(pending, dir_fd=directory)
        os.fsync(directory)

        with closing(connect(db_path)) as connection, connection:
            connection.execute(
                """INSERT INTO resume_versions
                   (id,label,snapshot_path,format,created_at,parent_version_id,document_id)
                   VALUES (:id,:label,:snapshot_path,:format,:created_at,:parent_version_id,:document_id)""",
                version,
            )
    except BaseException:
        if published:
            os.unlink(filename, dir_fd=directory)
        raise


def snapshot_location(id: str, request: Request) -> tuple[Path, str, str]:
    version = get_version(request.app.state.db_path, id)
    if version is None:
        raise HTTPException(404, "找不到简历版本")
    try:
        safe_id = str(UUID(id))
    except ValueError:
        raise SourceError("invalid_name") from None
    format_name = version["format"]
    filename = f"{safe_id}.{format_name}"
    if source_format(filename) != format_name or version["snapshot_path"] != f"resumes/{filename}":
        raise SourceError("invalid_name")
    return request.app.state.settings.data_dir / "resumes", filename, format_name


def read_snapshot(root: Path, filename: str) -> bytes:
    try:
        with open_directory(root) as directory:
            return read_source(directory, filename)
    except FileNotFoundError:
        raise HTTPException(404, "找不到简历快照文件") from None
    except OSError:
        raise SourceError("source_unreadable") from None


@router.get("/{id}/file")
def download(id: str, request: Request):
    root, filename, format_name = snapshot_location(id, request)
    content = read_snapshot(root, filename)
    return Response(content, media_type="application/pdf" if format_name == "pdf" else "text/markdown", headers={
        "Content-Disposition": f'attachment; filename="{filename}"',
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
    })


@router.get("/{id}/preview")
def preview(id: str, request: Request):
    root, filename, format_name = snapshot_location(id, request)
    content = read_snapshot(root, filename)
    if format_name == "pdf":
        text = extract_pdf(content, filename)
    else:
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise SourceError("invalid_utf8", filename) from None
    return {"text": text[:MAX_CHARS], "truncated": len(text) > MAX_CHARS}
