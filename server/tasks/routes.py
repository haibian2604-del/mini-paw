from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from server.briefs.routes import ConfirmedSource
from server.briefs.service import GenerationResponse
from server.settings import resolve_chat_model
from server.tasks.repository import create_task, finish_task, get_task, get_task_by_request, list_tasks, start_run
from server.tasks.service import plan_stream, start_run_stream

router = APIRouter(prefix="/api/tasks")


class PlanRequest(BaseModel):
    request_id: str = Field(min_length=1, max_length=100)
    goal: str = Field(min_length=1, max_length=4000)
    model_profile_id: str | None = Field(default=None, min_length=1, max_length=64)

    @field_validator("goal")
    @classmethod
    def nonblank_goal(cls, goal: str) -> str:
        if not goal.strip():
            raise ValueError("Empty goal")
        return goal


@router.post("/plan/stream")
async def plan(selection: PlanRequest, request: Request):
    state = request.app.state
    profile_id = selection.model_profile_id
    if profile_id is None:
        routing = state.model_routing
        profile_id = routing.global_profile if routing.assistant_profile == "global" else routing.assistant_profile
    settings = resolve_chat_model(request, profile_id)
    if not all((settings.model_base_url, settings.model_id, settings.model_api_key)):
        return JSONResponse({"error": {"code": "model_not_configured", "message": "请配置模型地址、名称和密钥。"}}, status_code=503)
    if state.generation_busy:
        return JSONResponse({"error": {"code": "generation_busy", "message": "已有生成正在进行，请稍后重试。"}}, status_code=409)
    existing = get_task_by_request(state.db_path, selection.request_id)
    if existing is not None:
        return JSONResponse(
            {"error": {"code": "request_exists", "message": "该请求已提交过，请勿重复发送。"}, "task_id": existing["id"]},
            status_code=409,
        )

    # Check and assignment have no await between them in the single-process server.
    state.generation_busy = True
    try:
        task_id = str(uuid4())
        create_task(state.db_path, task_id, selection.request_id, selection.goal, settings.model_id,
                    profile_id)
        return GenerationResponse(
            plan_stream(task_id, state.db_path, settings, selection.goal, state.model_stream),
            state=state, on_cancel=lambda: finish_task(state.db_path, task_id, "cancelled"),
        )
    except BaseException:
        state.generation_busy = False
        raise


class RunRequest(BaseModel):
    sources: list[ConfirmedSource] = Field(min_length=1, max_length=4)
    step_ids: list[str] | None = Field(default=None, min_length=1, max_length=3)
    model_profile_id: str | None = Field(default=None, min_length=1, max_length=64)

    @model_validator(mode="after")
    def unique_sources(self):
        if len({source.source_id for source in self.sources}) != len(self.sources):
            raise ValueError("Duplicate source identifiers")
        if len({source.name for source in self.sources}) != len(self.sources):
            raise ValueError("Duplicate source names")
        return self


@router.post("/{task_id}/run/stream")
async def run(task_id: str, selection: RunRequest, request: Request):
    state = request.app.state
    task = get_task(state.db_path, task_id)
    if task is None:
        raise HTTPException(404, "找不到该任务")
    not_ready = {"error": {"code": "task_not_awaiting_confirmation", "message": "任务不在待执行状态，请刷新后重试。"}}
    if task["status"] != "awaiting_confirmation":
        return JSONResponse(not_ready, status_code=409)
    ids = selection.step_ids
    if ids is not None and (len(set(ids)) != len(ids) or not set(ids) <= {step["id"] for step in task["steps"]}):
        raise HTTPException(422, "请选择当前计划中的有效步骤")
    # 请求未指定档案时用任务上记录的那一个：历史打开的任务也要按原档案执行。
    settings = resolve_chat_model(request, selection.model_profile_id or task["model_profile_id"])
    if not all((settings.model_base_url, settings.model_id, settings.model_api_key)):
        return JSONResponse({"error": {"code": "model_not_configured", "message": "请配置模型地址、名称和密钥。"}}, status_code=503)
    if state.generation_busy:
        return JSONResponse({"error": {"code": "generation_busy", "message": "已有生成正在进行，请稍后重试。"}}, status_code=409)
    sources = [source.model_dump() for source in selection.sources]
    if start_run(state.db_path, task_id, [source["name"] for source in sources], settings.model_id, ids) != "started":
        return JSONResponse(not_ready, status_code=409)

    # Check and assignment have no await between them in the single-process server.
    state.generation_busy = True
    try:
        stream, cancel = start_run_stream(task_id, state.db_path, settings, sources, state.model_stream)
        return GenerationResponse(stream, state=state, on_cancel=cancel)
    except BaseException:
        state.generation_busy = False
        raise


@router.get("")
def history(request: Request):
    return {"items": list_tasks(request.app.state.db_path)}


@router.get("/{task_id}")
def detail(task_id: str, request: Request):
    task = get_task(request.app.state.db_path, task_id)
    if task is None:
        raise HTTPException(404, "找不到该任务")
    return task
