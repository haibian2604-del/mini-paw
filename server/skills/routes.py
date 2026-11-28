from uuid import UUID
import base64
import binascii
import io
import zipfile
import yaml
from pathlib import PurePosixPath

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ValidationError, field_validator, model_validator

from server.skills import repository as repo
from server.skills.markdown import SkillMarkdownError, parse_skill_markdown, render_skill_markdown
from server.skills.repository import SkillExists

router = APIRouter(prefix="/api/skills")
MAX_FILE_BYTES = 64 * 1024


class SkillInput(BaseModel):
    name: str
    description: str
    body: str

    @field_validator("name")
    @classmethod
    def clean_name(cls, name: str) -> str:
        name = name.strip()
        if not 1 <= len(name) <= 60:
            raise ValueError("Invalid name")
        return name

    @field_validator("description")
    @classmethod
    def clean_description(cls, description: str) -> str:
        description = description.strip()
        if not 1 <= len(description) <= 500:
            raise ValueError("Invalid description")
        return description

    @field_validator("body")
    @classmethod
    def clean_body(cls, body: str) -> str:
        # 正文保留原样（含 Markdown 缩进），只统一换行符；长度在规范化之后计算。
        body = body.replace("\r\n", "\n")
        if not 1 <= len(body) <= 12000 or not body.strip():
            raise ValueError("Invalid body")
        return body

    @model_validator(mode="after")
    def utf8_text(self):
        # JSON 转义的孤立代理项（如 \ud800）能通过 str 校验，但 sqlite3 按 UTF-8 编码字段时会抛 UnicodeEncodeError → 500。
        # 逐字段检查：相邻两个字段拼起来可能恰好是合法代理对。
        try:
            for value in (self.name, self.description, self.body):
                value.encode("utf-8")
        except UnicodeEncodeError:
            raise HTTPException(422, "内容不是有效的 UTF-8 文本。") from None
        return self


class ImportInput(BaseModel):
    content: str


def _skill_id(id: str) -> str:
    try:
        UUID(id)
    except ValueError:
        raise HTTPException(422, "Skill 标识不合法")
    return id


def _conflict() -> JSONResponse:
    return JSONResponse({"error": {"code": "skill_exists", "message": "Skill 名称已存在。"}}, status_code=409)


def _load_skill(request: Request, id: str) -> dict:
    _skill_id(id)
    skill = repo.get_skill(request.app.state.db_path, id)
    if skill is None:
        raise HTTPException(404, "找不到该 Skill")
    return skill


@router.get("")
def skills(request: Request):
    return JSONResponse({"items": repo.list_skills(request.app.state.db_path)})


@router.post("")
def create_skill(payload: SkillInput, request: Request):
    try:
        skill = repo.create_skill(request.app.state.db_path, payload.name, payload.description, payload.body)
    except SkillExists:
        return _conflict()
    return JSONResponse(skill, status_code=201)


@router.put("/{id}")
def update_skill(id: str, payload: SkillInput, request: Request):
    _skill_id(id)
    try:
        skill = repo.update_skill(request.app.state.db_path, id, payload.name, payload.description, payload.body)
    except SkillExists:
        return _conflict()
    if skill is None:
        raise HTTPException(404, "找不到该 Skill")
    return JSONResponse(skill)


@router.delete("/{id}")
def delete_skill(id: str, request: Request):
    _skill_id(id)
    if not repo.delete_skill(request.app.state.db_path, id):
        raise HTTPException(404, "找不到该 Skill")
    return Response(status_code=204)


@router.post("/import/preview")
def preview_import(payload: ImportInput, request: Request):
    # 只解析和查询，不写入。先按 UTF-8 字节数限大小，再解析。
    try:
        size = len(payload.content.encode("utf-8"))
    except UnicodeEncodeError:
        raise HTTPException(422, "文件不是有效的 UTF-8 文本。") from None
    if size > MAX_FILE_BYTES:
        return JSONResponse({"error": {"code": "skill_file_too_large", "message": "文件超过 64 KiB 上限。"}}, status_code=413)
    try:
        name, description, body, warnings = parse_skill_markdown(payload.content)
        skill = SkillInput(name=name, description=description, body=body)
    except SkillMarkdownError as exc:
        raise HTTPException(422, str(exc)) from None
    except ValidationError:
        raise HTTPException(422, "文件内容不符合 Skill 要求：名称 1–60 字，用途说明 1–500 字，正文 1–12000 字且非空白。") from None
    conflict = next(({"id": item["id"], "name": item["name"]} for item in repo.list_skills(request.app.state.db_path)
                     if item["name"] == skill.name), None)
    return JSONResponse({"skill": skill.model_dump(), "warnings": warnings, "conflict": conflict})



class PackageFile(BaseModel):
    path: str
    content: str


class PackageInput(BaseModel):
    files: list[PackageFile]


@router.post("/import/package")
def import_package(payload: PackageInput, request: Request):
    if not 1 <= len(payload.files) <= 500:
        raise HTTPException(422, "Skill 文件数量须在 1 到 500 之间。")
    files = []
    seen = set()
    total = 0
    for item in payload.files:
        path = PurePosixPath(item.path)
        if (not item.path or item.path.startswith("/") or "\\" in item.path
                or any(part in ("", ".", "..") for part in item.path.split("/"))
                or path.as_posix() in seen):
            raise HTTPException(422, "文件路径不合法或重复。")
        seen.add(path.as_posix())
        try:
            content = base64.b64decode(item.content, validate=True)
        except (ValueError, binascii.Error):
            raise HTTPException(422, "文件内容无法读取。") from None
        total += len(content)
        if total > 10 * 1024 * 1024:
            raise HTTPException(413, "Skill 文件总大小不能超过 10 MiB。")
        files.append((path.as_posix(), content))
    roots = [content for path, content in files if path == "SKILL.md"]
    if len(roots) != 1 or len(roots[0]) > MAX_FILE_BYTES:
        raise HTTPException(422, "文件夹根目录需要一个不超过 64 KiB 的 SKILL.md。")
    try:
        name, description, body, warnings = parse_skill_markdown(roots[0].decode("utf-8"))
        skill = SkillInput(name=name, description=description, body=body)
    except (UnicodeDecodeError, SkillMarkdownError, ValidationError):
        raise HTTPException(422, "SKILL.md 内容不符合要求。") from None
    try:
        created = repo.create_skill_package(request.app.state.db_path, skill.name, skill.description, skill.body,
                                            files)
    except SkillExists:
        return _conflict()
    return JSONResponse({"skill": created, "warnings": warnings}, status_code=201)


@router.get("/{id}/files")
def list_skill_files(id: str, request: Request):
    _load_skill(request, id)
    return JSONResponse({"files": [path for path, _ in repo.skill_files(request.app.state.db_path, id) if path != "SKILL.md"]})


@router.get("/{id}/package")
def export_package(id: str, request: Request):
    skill = _load_skill(request, id)
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as archive:
        files = repo.skill_files(request.app.state.db_path, id)
        original = next((content for path, content in files if path == "SKILL.md"), None)
        if original:
            name, description, body, _ = parse_skill_markdown(original.decode("utf-8"))
            if (name, description, body) != (skill["name"], skill["description"], skill["body"]):
                text = original.decode("utf-8").removeprefix("\ufeff").replace("\r\n", "\n")
                lines = text.split("\n")
                end = next(index for index, line in enumerate(lines[1:], 1) if line in ("---", "..."))
                header = yaml.safe_load("\n".join(lines[1:end]))
                header.update(name=skill["name"], description=skill["description"])
                original = ("---\n" + yaml.safe_dump(header, allow_unicode=True, sort_keys=False)
                            + "---\n\n" + skill["body"]).encode("utf-8")
        archive.writestr("SKILL.md", original if original else render_skill_markdown(skill))
        for path, content in files:
            if path != "SKILL.md":
                archive.writestr(path, content)
    return Response(output.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": 'attachment; filename="skill.zip"'})


@router.get("/{id}/export")
def export_skill(id: str, request: Request):
    skill = _load_skill(request, id)
    return Response(render_skill_markdown(skill), media_type="text/markdown",
                    headers={"Content-Disposition": 'attachment; filename="SKILL.md"'})


# 静态路径 /import/preview、/{id}/export 必须先于这里的 GET /{id} 注册，否则会被当成 Skill ID。
@router.get("/{id}")
def detail(id: str, request: Request):
    return JSONResponse(_load_skill(request, id))
