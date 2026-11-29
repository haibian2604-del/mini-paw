import os
from contextlib import closing
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator

from server.documents.files import list_sources, preview_sources
from server.documents.folders import resolve_folder
from server.storage.db import connect

router = APIRouter(prefix="/api/sources")


class PreviewRequest(BaseModel):
    names: list[str] = Field(min_length=1, max_length=4)

    @field_validator("names")
    @classmethod
    def unique_names(cls, names: list[str]) -> list[str]:
        if len(set(names)) != len(names):
            raise ValueError("Source names must be unique")
        return names


@router.get("")
def sources(request: Request):
    return {"items": list_sources(request.app.state.settings.source_dir)}


@router.post("/preview")
def preview(selection: PreviewRequest, request: Request):
    return {"items": preview_sources(request.app.state.settings.source_dir, selection.names)}


@router.post("/import")
async def import_source(request: Request, name: str, folder_id: str | None = None):
    from server.documents.files import MAX_BYTES, open_directory, source_format

    # folder_id 在写文件前校验，未知目录直接 404；省略时保持旧调用行为（只写文件不归档）。
    folder_id = resolve_folder(request.app.state.db_path, folder_id)
    source_format(name)
    content = await request.body()
    if not content or len(content) > MAX_BYTES:
        raise HTTPException(413, "请选择 10 MiB 以内的非空文件")
    if name.lower().endswith(".md"):
        try:
            content.decode("utf-8")
        except UnicodeDecodeError:
            raise HTTPException(422, "Markdown 文件必须使用 UTF-8 编码") from None
    elif not content.startswith(b"%PDF-"):
        raise HTTPException(422, "请选择有效的 PDF 文件")
    with open_directory(request.app.state.settings.source_dir) as directory:
        temporary = f".import-{uuid4().hex}"
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
        try:
            with os.fdopen(fd, "wb") as target:
                target.write(content)
                target.flush()
                os.fsync(target.fileno())
            try:
                os.link(temporary, name, src_dir_fd=directory, dst_dir_fd=directory, follow_symlinks=False)
            except FileExistsError:
                raise HTTPException(409, "同名文件已存在，请重命名后导入") from None
        finally:
            os.unlink(temporary, dir_fd=directory)
    if folder_id is not None:
        with closing(connect(request.app.state.db_path)) as connection, connection:
            connection.execute("INSERT INTO documents (id,relative_path,tags,folder_id) VALUES (?,?,?,?)",
                               (str(uuid4()), name, "[]", folder_id))
    return {"name": name}
