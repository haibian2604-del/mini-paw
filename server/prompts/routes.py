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
    pinned: bool | None = None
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


@router.post("/import-examples")
def import_examples(request: Request):
    from contextlib import closing
    from uuid import uuid5, NAMESPACE_URL
    import json
    from server.briefs.repository import now
    from server.storage.db import connect

    samples = [
        ("岗位匹配与简历建议", "请根据目标岗位 {{目标岗位}} 与岗位 JD：\n{{岗位JD}}\n分析简历 {{简历内容}} 的匹配点与可改进之处，保持事实准确。", "求职与简历"),
        ("代码与架构评审", "请审阅 {{仓库地址}} 中的 {{目标内容}}，说明设计、潜在缺陷以及按优先级排列的改进建议。", "代码与架构"),
        ("整理工作简报", "请根据以下材料撰写简洁简报，区分事实、问题与下一步行动：\n{{目标内容}}", "写作与简报"),
    ]
    count = 0
    with closing(connect(request.app.state.db_path)) as connection, connection:
        connection.execute("BEGIN IMMEDIATE")
        for name, content, tag in samples:
            id = str(uuid5(NAMESPACE_URL, "mini-paw:prompt-example:" + name))
            if connection.execute("SELECT 1 FROM prompt_templates WHERE id=? OR name=?", (id, name)).fetchone():
                continue
            timestamp = now()
            connection.execute(
                "INSERT INTO prompt_templates(id,name,content,tags_json,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                (id, name, content, json.dumps([tag], ensure_ascii=False), timestamp, timestamp),
            )
            count += 1
    return {"added": count}


@router.patch("/{id}")
def update(id: str, payload: PromptPatch, request: Request):
    prompt = update_prompt(request.app.state.db_path, id, name=payload.name, content=payload.content,
                           tags=payload.tags, pinned=payload.pinned)
    if prompt is None:
        raise HTTPException(404, "找不到该模板")
    return prompt


@router.delete("/{id}")
def delete(id: str, request: Request):
    if not delete_prompt(request.app.state.db_path, id):
        raise HTTPException(404, "找不到该模板")
    return {"ok": True}
