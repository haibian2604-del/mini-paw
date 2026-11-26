from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, field_validator

from server.skills import repository as repo
from server.skills.repository import SkillExists

router = APIRouter(prefix="/api/skills")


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


def _skill_id(id: str) -> str:
    try:
        UUID(id)
    except ValueError:
        raise HTTPException(422, "Skill 标识不合法")
    return id


def _conflict() -> JSONResponse:
    return JSONResponse({"error": {"code": "skill_exists", "message": "Skill 名称已存在。"}}, status_code=409)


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


# 静态路径 /import/preview、/{id}/export 必须先于这里的 GET /{id} 注册，否则会被当成 Skill ID。
@router.get("/{id}")
def detail(id: str, request: Request):
    _skill_id(id)
    skill = repo.get_skill(request.app.state.db_path, id)
    if skill is None:
        raise HTTPException(404, "找不到该 Skill")
    return JSONResponse(skill)
