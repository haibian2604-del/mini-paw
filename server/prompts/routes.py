from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator

from server.prompts.repository import (
    create_prompt, delete_prompt, get_prompt, list_prompts, update_prompt,
)

router = APIRouter(prefix="/api/prompts")


def _clean_name(name: str | None) -> str | None:
    if name is None:
        return None
    name = name.strip()
    if not 1 <= len(name) <= 120:
        raise ValueError("Invalid name length")
    return name


def _clean_content(content: str | None) -> str | None:
    if content is None:
        return None
    if not content.strip():
        raise ValueError("Empty content")
    return content


def _clean_tags(tags: list[str] | None) -> list[str] | None:
    if tags is None:
        return None
    cleaned = [tag.strip() for tag in tags]
    if any(not 1 <= len(tag) <= 30 for tag in cleaned):
        raise ValueError("Invalid tag length")
    return cleaned


class PromptCreate(BaseModel):
    name: str
    content: str = Field(min_length=1, max_length=4000)
    tags: list[str] = Field(default=[], max_length=10)

    @field_validator("name")
    @classmethod
    def valid_name(cls, name: str | None) -> str | None:
        return _clean_name(name)

    @field_validator("content")
    @classmethod
    def valid_content(cls, content: str | None) -> str | None:
        return _clean_content(content)

    @field_validator("tags")
    @classmethod
    def valid_tags(cls, tags: list[str] | None) -> list[str] | None:
        return _clean_tags(tags)


class PromptPatch(BaseModel):
    name: str | None = None
    content: str | None = Field(default=None, min_length=1, max_length=4000)
    tags: list[str] | None = Field(default=None, max_length=10)

    @field_validator("name")
    @classmethod
    def valid_name(cls, name: str | None) -> str | None:
        return _clean_name(name)

    @field_validator("content")
    @classmethod
    def valid_content(cls, content: str | None) -> str | None:
        return _clean_content(content)

    @field_validator("tags")
    @classmethod
    def valid_tags(cls, tags: list[str] | None) -> list[str] | None:
        return _clean_tags(tags)


@router.get("")
def index(request: Request, q: str | None = None):
    return {"items": list_prompts(request.app.state.db_path, q)}


@router.post("")
def create(payload: PromptCreate, request: Request):
    return create_prompt(request.app.state.db_path, payload.name, payload.content, payload.tags)


@router.patch("/{id}")
def update(id: str, payload: PromptPatch, request: Request):
    prompt = update_prompt(request.app.state.db_path, id, name=payload.name, content=payload.content,
                           tags=payload.tags)
    if prompt is None:
        raise HTTPException(404, "找不到该模板")
    return prompt


@router.delete("/{id}")
def delete(id: str, request: Request):
    if not delete_prompt(request.app.state.db_path, id):
        raise HTTPException(404, "找不到该模板")
    return {"ok": True}
