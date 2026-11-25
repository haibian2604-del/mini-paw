import os
import sqlite3
from html.parser import HTMLParser
import json
import subprocess
import sys
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from server.careers.time import normalize_time
from server.documents.files import MAX_BYTES, MAX_CHARS, PDF_TIMEOUT, PDF_WORKER, SourceError, extract_pdf, open_directory, read_source, source_format
from server.documents.repository import get_document
from server.storage.db import connect

router = APIRouter(prefix="/api/resume-versions")


class ResumeMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: str = Field(min_length=1, max_length=200)
    direction: str = Field(default="", max_length=120)
    version_number: str = Field(default="", max_length=40)
    notes: str = Field(default="", max_length=2000)
    is_default: bool = False


class ResumeInput(ResumeMetadata):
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
        if (self.model_fields_set - {"direction", "version_number", "notes", "is_default"}) != allowed or any(getattr(self, field) is None for field in allowed):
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
        "is_default": bool(version["is_default"]),
        "application_count": version.get("application_count", 0),
    }


@router.get("")
def list_versions(request: Request):
    with closing(connect(request.app.state.db_path)) as connection:
        items = [public_version(dict(row)) for row in connection.execute(
            """SELECT r.*, (SELECT count(*) FROM applications a WHERE a.resume_version_id=r.id) AS application_count
               FROM resume_versions r ORDER BY is_default DESC,created_at DESC,id"""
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
    return store_version(state, data, format_name, content, data.document_id, data.parent_version_id)


class ResumeUpload(ResumeMetadata):
    filename: str = Field(min_length=1, max_length=255)


@router.post("/upload")
async def upload_version(request: Request):
    metadata, separator, content = (await request.body()).partition(b"\n")
    if not separator or len(metadata) > 16 * 1024:
        raise HTTPException(422, "上传信息无效")
    data = ResumeUpload.model_validate_json(metadata)
    format_name = Path(data.filename).suffix.lower().lstrip(".")
    if format_name not in ("md", "html", "pdf"):
        raise HTTPException(422, "请选择 PDF、HTML 或 Markdown 文件")
    if len(content) > MAX_BYTES:
        raise HTTPException(413, "文件超过 10 MiB")
    if format_name == "pdf":
        if not content.startswith(b"%PDF-"):
            raise HTTPException(422, "无法识别 PDF 文件")
    else:
        try:
            content.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise SourceError("invalid_utf8") from None
    return await run_in_threadpool(store_version, request.app.state, data, format_name, content)


def store_version(state, data, format_name, content, document_id=None, parent_version_id=None):
    if not data.label.strip():
        raise HTTPException(422, "请输入版本名称")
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
        "parent_version_id": parent_version_id,
        "document_id": document_id,
        **data.model_dump(include={"direction", "version_number", "notes", "is_default"}),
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
            if version["is_default"]:
                connection.execute("UPDATE resume_versions SET is_default=0 WHERE is_default=1")
            connection.execute(
                """INSERT INTO resume_versions
                   (id,label,snapshot_path,format,created_at,parent_version_id,document_id,direction,version_number,notes,is_default)
                   VALUES (:id,:label,:snapshot_path,:format,:created_at,:parent_version_id,:document_id,:direction,:version_number,:notes,:is_default)""",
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
    if format_name not in ("pdf", "md", "html") or version["snapshot_path"] != f"resumes/{filename}":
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
    return Response(content, media_type="application/pdf" if format_name == "pdf" else "application/octet-stream" if format_name == "html" else "text/markdown", headers={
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
    if format_name == "html":
        parser = ResumeText()
        parser.feed(text)
        parser.close()
        text = " ".join(parser.parts)
    return {"text": text[:MAX_CHARS], "truncated": len(text) > MAX_CHARS}


class ResumeText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.hidden = []

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "head", "template"):
            self.hidden.append(tag)

    def handle_endtag(self, tag):
        if self.hidden and self.hidden[-1] == tag:
            self.hidden.pop()

    def handle_data(self, data):
        if not self.hidden and data.strip():
            self.parts.append(data.strip())


@router.get("/{id}/inline")
def inline(id: str, request: Request):
    root, filename, format_name = snapshot_location(id, request)
    return Response(read_snapshot(root, filename), media_type={
        "pdf": "application/pdf", "html": "text/html", "md": "text/plain",
    }[format_name], headers={
        "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'" if format_name == "html" else "default-src 'none'",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
    })


@router.get("/{id}/info")
def file_info(id: str, request: Request):
    root, filename, format_name = snapshot_location(id, request)
    content = read_snapshot(root, filename)
    info = {"bytes": len(content), "pages": None}
    if format_name == "pdf":
        try:
            result = subprocess.run([sys.executable, str(PDF_WORKER), "0", "pages"],
                                    input=content, capture_output=True, timeout=PDF_TIMEOUT)
            if result.returncode == 0:
                info["pages"] = json.loads(result.stdout).get("pages")
        except (OSError, subprocess.TimeoutExpired, ValueError):
            pass
    return info


@router.put("/{id}/default")
def set_default(id: str, request: Request):
    with closing(connect(request.app.state.db_path)) as connection, connection:
        connection.execute("BEGIN IMMEDIATE")
        if not connection.execute("SELECT 1 FROM resume_versions WHERE id=?", (id,)).fetchone():
            raise HTTPException(404, "找不到简历版本")
        connection.execute("UPDATE resume_versions SET is_default=0 WHERE is_default=1")
        connection.execute("UPDATE resume_versions SET is_default=1 WHERE id=?", (id,))
    return {"ok": True}


@router.delete("/{id}")
def delete_version(id: str, request: Request):
    root, filename, _ = snapshot_location(id, request)
    try:
        with closing(connect(request.app.state.db_path)) as connection, connection:
            connection.execute("DELETE FROM resume_versions WHERE id=?", (id,))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "此版本已关联投递或派生版本，无法删除") from None
    # The database is authoritative. If cleanup fails, the orphan is inaccessible.
    try:
        with open_directory(root) as directory:
            os.unlink(filename, dir_fd=directory)
    except OSError:
        pass
    return {"ok": True}


@router.get("/{id}/print-view")
def print_view(id: str, request: Request):
    root, filename, format_name = snapshot_location(id, request)
    if format_name != "html":
        raise HTTPException(404, "此版本没有 HTML 排版")
    return Response(read_snapshot(root, filename), media_type="text/html", headers={
        "Content-Security-Policy": "sandbox allow-same-origin allow-modals; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
    })
