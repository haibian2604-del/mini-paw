from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, field_validator

from server.chat.repository import create_session, get_session, list_sessions, rename_session

router = APIRouter(prefix="/api/chat")


class SessionCreate(BaseModel):
    title: str = "新对话"

    @field_validator("title")
    @classmethod
    def valid_title(cls, title: str) -> str:
        title = title.strip()
        if not 1 <= len(title) <= 120:
            raise ValueError("Invalid title length")
        return title


class SessionPatch(BaseModel):
    title: str

    @field_validator("title")
    @classmethod
    def valid_title(cls, title: str) -> str:
        title = title.strip()
        if not 1 <= len(title) <= 120:
            raise ValueError("Invalid title length")
        return title


@router.post("/sessions")
def create(payload: SessionCreate, request: Request):
    return create_session(request.app.state.db_path, payload.title)


@router.get("/sessions")
def history(request: Request):
    return {"items": list_sessions(request.app.state.db_path)}


@router.get("/sessions/{id}")
def detail(id: str, request: Request):
    session = get_session(request.app.state.db_path, id)
    if session is None:
        raise HTTPException(404, "找不到该会话")
    return session


@router.patch("/sessions/{id}")
def rename(id: str, payload: SessionPatch, request: Request):
    session = rename_session(request.app.state.db_path, id, payload.title)
    if session is None:
        raise HTTPException(404, "找不到该会话")
    return session
