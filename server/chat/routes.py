from server.models.reasoning import ReasoningEffort, with_reasoning
from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from server.briefs.routes import ConfirmedSource
from server.briefs.service import GenerationResponse
from server.chat.repository import (
    create_session, create_turn, delete_session, finish_turn, get_session, get_turn_by_request, list_sessions, rename_session,
)
from server.chat.service import generate
from server.settings import resolve_chat_model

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


@router.delete("/sessions/{id}", status_code=204)
async def remove_session(id: str, request: Request):
    result = delete_session(request.app.state.db_path, id)
    if result == "missing":
        raise HTTPException(404, "找不到该会话")
    if result == "running":
        raise HTTPException(409, "会话正在生成，请停止后再删除")
    return Response(status_code=204)


class ChatRequest(BaseModel):
    reasoning_effort: ReasoningEffort = "default"
    request_id: str = Field(min_length=1, max_length=100)
    text: str = Field(min_length=1, max_length=4000)
    model_profile_id: str | None = Field(default=None, min_length=1, max_length=64)
    sources: list[ConfirmedSource] = Field(default=[], max_length=4)

    @field_validator("text")
    @classmethod
    def nonblank_text(cls, text: str) -> str:
        if not text.strip():
            raise ValueError("Empty message")
        return text

    @model_validator(mode="after")
    def unique_sources(self):
        if len({source.source_id for source in self.sources}) != len(self.sources):
            raise ValueError("Duplicate source identifiers")
        if len({source.name for source in self.sources}) != len(self.sources):
            raise ValueError("Duplicate source names")
        return self


@router.post("/sessions/{id}/stream")
async def stream(id: str, selection: ChatRequest, request: Request):
    state = request.app.state
    settings = with_reasoning(resolve_chat_model(request, selection.model_profile_id), selection.reasoning_effort)
    session = get_session(state.db_path, id)
    if session is None:
        raise HTTPException(404, "找不到该会话")
    if not all((settings.model_base_url, settings.model_id, settings.model_api_key)):
        return JSONResponse({"error": {"code": "model_not_configured", "message": "请配置模型地址、名称和密钥。"}}, status_code=503)
    if state.generation_busy:
        return JSONResponse({"error": {"code": "generation_busy", "message": "已有生成正在进行，请稍后重试。"}}, status_code=409)
    existing = get_turn_by_request(state.db_path, id, selection.request_id)
    if existing is not None:
        return JSONResponse(
            {"error": {"code": "request_exists", "message": "该请求已提交过，请勿重复发送。"}, "turn_id": existing["id"]},
            status_code=409,
        )

    # Check and assignment have no await between them in the single-process server.
    state.generation_busy = True
    try:
        sources = [{"source_id": source.source_id, "name": source.name, "text": source.text}
                   for source in selection.sources]
        turn = create_turn(state.db_path, id, selection.request_id, selection.text, settings.model_id,
                           [source["name"] for source in sources])
        completed = [item for item in session["turns"] if item["status"] == "completed"]
        return GenerationResponse(
            generate(turn["id"], state.db_path, settings, selection.text, sources, completed, state.model_stream,
                     selection.reasoning_effort),
            state=state, on_cancel=lambda: finish_turn(state.db_path, turn["id"], "cancelled"),
        )
    except BaseException:
        state.generation_busy = False
        raise
