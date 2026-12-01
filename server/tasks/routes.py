import json
from server.models.reasoning import ReasoningEffort, with_reasoning
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from server.briefs.routes import ConfirmedSource
from server.briefs.service import GenerationResponse
from server.documents.folders import NOT_FOUND, ROOT_ID, folder_path, get_folder
from server.documents.workspace import STALE_MESSAGE, WorkspaceStale, suggest_fragments, validate_confirmed
from server.settings import resolve_chat_model
from server.skills.repository import get_skill
from server.tasks.repository import create_task, finish_task, get_task, get_task_by_request, list_tasks, skill_snapshot, start_run
from server.tasks.file_changes import ChangeInvalid, apply_changes, list_changes
from server.tasks.role_presets import PresetExists, create_preset, delete_preset, get_preset, list_presets, update_preset
from server.tasks.service import plan_stream, start_run_stream

router = APIRouter(prefix="/api/tasks")

# 一级资料库：工作目录只接受真实一级文件夹 ID；旧客户端的 include_descendants=false 仍可接受。
ROOT_ONLY_MESSAGE = "工作目录只能选择一级文件夹，不能选择根目录。"
RECURSIVE_MESSAGE = "已不支持包含子文件夹的目录范围，请只选择单个一级目录。"
REPLAN_MESSAGE = "目录范围规则已更新，请重新选择工作目录并规划。"


def fail(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status)


class WorkspaceSource(BaseModel):
    source_id: str = Field(pattern=r"^S[1-4]$")
    document_id: str = Field(min_length=1, max_length=64)
    fingerprint: str = Field(pattern=r"^[\da-f]{32}$")
    text: str = Field(min_length=1, max_length=4000)


class PlanRequest(BaseModel):
    reasoning_effort: ReasoningEffort = "default"
    request_id: str = Field(min_length=1, max_length=100)
    goal: str = Field(min_length=1, max_length=4000)
    model_profile_id: str | None = Field(default=None, min_length=1, max_length=64)
    role_preset_id: str | None = Field(default=None, min_length=1, max_length=64)
    skill_id: str | None = Field(default=None, min_length=1, max_length=64)
    skill_ids: list[str] | None = Field(default=None, max_length=10)
    # 工作目录任务：folder_id 为空时保持历史路径，确认片段必须与目录同时出现。
    folder_id: str | None = Field(default=None, min_length=1, max_length=64)
    include_descendants: bool = False
    confirmed_sources: list[WorkspaceSource] = Field(default_factory=list, max_length=4)

    @field_validator("goal")
    @classmethod
    def nonblank_goal(cls, goal: str) -> str:
        if not goal.strip():
            raise ValueError("Empty goal")
        return goal

    @model_validator(mode="after")
    def workspace_consistency(self):
        if (self.folder_id is None) != (not self.confirmed_sources):
            raise ValueError("Workspace folder and confirmed sources must be provided together")
        return self


@router.post("/plan/stream")
async def plan(selection: PlanRequest, request: Request):
    state = request.app.state
    if selection.include_descendants:
        return fail(422, "include_descendants_unsupported", RECURSIVE_MESSAGE)
    profile_id = selection.model_profile_id
    if profile_id is None:
        routing = state.model_routing
        profile_id = routing.global_profile if routing.assistant_profile == "global" else routing.assistant_profile
    settings = with_reasoning(resolve_chat_model(request, profile_id), selection.reasoning_effort)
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
    # 工作目录任务：目录与片段在占用名额、创建任务前复核（角色与 Skill 的 404 在其后）。
    fragments = None
    if selection.folder_id is not None:
        if selection.folder_id == ROOT_ID:
            return fail(422, "folder_root_only", ROOT_ONLY_MESSAGE)
        if get_folder(state.db_path, selection.folder_id) is None:
            return JSONResponse({"error": {"code": "folder_not_found", "message": NOT_FOUND}}, status_code=404)
        try:
            fragments = validate_confirmed(state.db_path, state.settings.source_dir,
                                           state.settings.data_dir / "versions", selection.folder_id,
                                           [source.model_dump() for source in selection.confirmed_sources])
        except WorkspaceStale:
            return JSONResponse({"error": {"code": "workspace_stale", "message": STALE_MESSAGE}}, status_code=409)
    # 角色与 Skill 失效须在占用名额和创建任务前返回；这里的查找与下方写入快照之间没有 await。
    preset = get_preset(state.db_path, selection.role_preset_id) if selection.role_preset_id else None
    if selection.role_preset_id and preset is None:
        return JSONResponse(
            {"error": {"code": "role_preset_not_found", "message": "所选角色预设已不存在，请重新选择。"}},
            status_code=404,
        )
    if selection.skill_id and get_skill(state.db_path, selection.skill_id) is None:
        return JSONResponse({"error": {"code": "skill_not_found", "message": "所选 Skill 已不存在，请重新选择。"}}, status_code=404)
    selected_ids = selection.skill_ids if selection.skill_ids is not None else (preset["skill_ids"] if preset else [])
    if len(set(selected_ids)) != len(selected_ids) or any(not preset or id not in preset["skill_ids"] for id in selected_ids):
        raise HTTPException(422, "请选择该角色已绑定的 Skills")
    bound = [get_skill(state.db_path, id) for id in selected_ids]
    if any(skill is None for skill in bound):
        raise HTTPException(409, "角色绑定的 Skill 已不存在，请在管理角色中重新配置")
    if selection.skill_id and (not preset or selection.skill_id not in preset["skill_ids"]):
        raise HTTPException(422, "请先在角色预设中绑定该 Skill")
    skill = {
        "name": "、".join(item["name"] for item in bound),
        "description": "\n".join(item["description"] for item in bound),
        "body": "\n\n".join(f'## {item["name"]}\n{item["body"]}' for item in bound),
    } if bound else None
    if len(bound) == 1:
        skill = {key: bound[0][key] for key in ("name", "description", "body")}

    # Check and assignment have no await between them in the single-process server.
    state.generation_busy = True
    try:
        task_id = str(uuid4())
        create_task(state.db_path, task_id, selection.request_id, selection.goal, settings.model_id, profile_id,
                    role_name=preset and preset["name"], role_instructions=preset and (preset["instructions"] + ("\n\n职责边界\n" + preset["boundary"] if preset["boundary"] else "")),
                    skill_name=skill and skill["name"], skill_description=skill and skill["description"],
                    skill_body=skill and skill["body"], reasoning_effort=selection.reasoning_effort,
                    folder_id=selection.folder_id,
                    folder_path=folder_path(state.db_path, selection.folder_id) if selection.folder_id else None,
                    confirmed_sources_json=json.dumps(fragments, ensure_ascii=False) if fragments else None)
        return GenerationResponse(
            plan_stream(task_id, state.db_path, settings, state.model_stream, selection.reasoning_effort),
            state=state, on_cancel=lambda: finish_task(state.db_path, task_id, "cancelled"),
        )
    except BaseException:
        state.generation_busy = False
        raise


class SuggestRequest(BaseModel):
    folder_id: str = Field(min_length=1, max_length=64)
    include_descendants: bool = False
    goal: str = Field(min_length=1, max_length=4000)

    @field_validator("goal")
    @classmethod
    def nonblank_goal(cls, goal: str) -> str:
        if not goal.strip():
            raise ValueError("Empty goal")
        return goal


@router.post("/workspace/suggest")
def workspace_suggest(data: SuggestRequest, request: Request):
    state = request.app.state
    if data.include_descendants:
        return fail(422, "include_descendants_unsupported", RECURSIVE_MESSAGE)
    if data.folder_id == ROOT_ID:
        return fail(422, "folder_root_only", ROOT_ONLY_MESSAGE)
    if get_folder(state.db_path, data.folder_id) is None:
        return JSONResponse({"error": {"code": "folder_not_found", "message": NOT_FOUND}}, status_code=404)
    return suggest_fragments(state.db_path, state.settings.source_dir, state.settings.data_dir / "versions",
                             data.folder_id, data.goal)


class StepEdit(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(min_length=1, max_length=2000)

    @field_validator("title", "description")
    @classmethod
    def nonblank(cls, text: str) -> str:
        if not text.strip():
            raise ValueError("Empty step")
        return text.strip()


class RunRequest(BaseModel):
    sources: list[ConfirmedSource] = Field(min_length=1, max_length=4)
    step_edits: list[StepEdit] = Field(default_factory=list, max_length=3)
    step_ids: list[str] | None = Field(default=None, min_length=1, max_length=3)
    model_profile_id: str | None = Field(default=None, min_length=1, max_length=64)
    # 工作目录任务的资料以任务快照为准：不同目录允许同名资料，名称可不唯一。
    workspace: bool = False

    @model_validator(mode="after")
    def unique_sources(self):
        if len({source.source_id for source in self.sources}) != len(self.sources):
            raise ValueError("Duplicate source identifiers")
        if not self.workspace and len({source.name for source in self.sources}) != len(self.sources):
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
    edited = {step.id for step in selection.step_edits}
    if len(edited) != len(selection.step_edits) or not edited <= set(ids or [step["id"] for step in task["steps"]]):
        raise HTTPException(422, "只能编辑本次执行的步骤")
    # 请求未指定档案时用任务上记录的那一个：历史打开的任务也要按原档案执行。
    settings = with_reasoning(resolve_chat_model(request, selection.model_profile_id or task["model_profile_id"]), task["reasoning_effort"])
    if not all((settings.model_base_url, settings.model_id, settings.model_api_key)):
        return JSONResponse({"error": {"code": "model_not_configured", "message": "请配置模型地址、名称和密钥。"}}, status_code=503)
    if state.generation_busy:
        return JSONResponse({"error": {"code": "generation_busy", "message": "已有生成正在进行，请稍后重试。"}}, status_code=409)
    sources = [source.model_dump() for source in selection.sources]
    if task["folder_id"] is not None:
        # 一级资料库前的旧任务（递归范围或绑定根目录）已不能按原范围执行：提示重新规划。
        if task["include_descendants"] or task["folder_id"] == ROOT_ID:
            return fail(409, "workspace_replan_required", REPLAN_MESSAGE)
        # 工作目录任务：执行前按任务快照复核确认片段；消息与记录的来源以服务端复核结果为准。
        try:
            sources = validate_confirmed(state.db_path, state.settings.source_dir,
                                         state.settings.data_dir / "versions", task["folder_id"],
                                         task["confirmed_sources"])
        except WorkspaceStale:
            return JSONResponse({"error": {"code": "workspace_stale", "message": STALE_MESSAGE}}, status_code=409)
    if start_run(state.db_path, task_id, [source["name"] for source in sources], settings.model_id, ids, [step.model_dump() for step in selection.step_edits]) != "started":
        return JSONResponse(not_ready, status_code=409)

    # Check and assignment have no await between them in the single-process server.
    state.generation_busy = True
    try:
        stream, cancel = start_run_stream(task_id, state.db_path, settings, sources, state.model_stream,
                                          task["reasoning_effort"])
        return GenerationResponse(stream, state=state, on_cancel=cancel)
    except BaseException:
        state.generation_busy = False
        raise


def _clean(text: str, limit: int) -> str:
    text = text.strip()
    if not 1 <= len(text) <= limit:
        raise ValueError("Invalid length")
    return text


class PresetRequest(BaseModel):
    boundary: str | None = Field(default=None, max_length=2000)
    skill_ids: list[str] | None = Field(default=None, max_length=10)
    name: str
    instructions: str
    tag: str | None = Field(default=None, max_length=40)
    icon: str | None = Field(default=None, max_length=32)
    isDefault: bool | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, name: str) -> str:
        return _clean(name, 60)

    @field_validator("instructions")
    @classmethod
    def clean_instructions(cls, instructions: str) -> str:
        return _clean(instructions, 4000)


def _preset_id(id: str) -> str:
    try:
        UUID(id)
    except ValueError:
        raise HTTPException(422, "角色标识不合法")
    return id


def _conflict() -> JSONResponse:
    return JSONResponse({"error": {"code": "role_preset_exists", "message": "角色名称已存在。"}}, status_code=409)


# 静态路径 /role-presets 必须先于下方的 GET /{task_id} 注册，否则会被当成任务 ID。
@router.get("/role-presets")
def role_presets(request: Request):
    return JSONResponse({"items": list_presets(request.app.state.db_path)})


@router.post("/role-presets")
def create_role_preset(payload: PresetRequest, request: Request):
    try:
        preset = create_preset(request.app.state.db_path, payload.name, payload.instructions, (payload.tag or "").strip(), bool(payload.isDefault), (payload.icon or "").strip(), (payload.boundary or "").strip(), payload.skill_ids)
    except PresetExists:
        return _conflict()
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    return JSONResponse(preset, status_code=201)


@router.put("/role-presets/{id}")
def update_role_preset(id: str, payload: PresetRequest, request: Request):
    _preset_id(id)
    try:
        preset = update_preset(request.app.state.db_path, id, payload.name, payload.instructions, payload.tag.strip() if payload.tag is not None else None, payload.isDefault, payload.icon.strip() if payload.icon is not None else None, payload.boundary.strip() if payload.boundary is not None else None, payload.skill_ids)
    except PresetExists:
        return _conflict()
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    if preset is None:
        raise HTTPException(404, "找不到该角色预设")
    return JSONResponse(preset)


@router.delete("/role-presets/{id}")
def delete_role_preset(id: str, request: Request):
    _preset_id(id)
    if not delete_preset(request.app.state.db_path, id):
        raise HTTPException(404, "找不到该角色预设")
    return Response(status_code=204)


def _public(task: dict) -> dict:
    """角色指令、Skill 正文与确认片段只供服务端读取：历史与详情只增加 role_name、skill_name，详情另附 skill_snapshot。"""
    return {key: value for key, value in task.items()
            if key not in ("role_instructions", "skill_description", "skill_body", "confirmed_sources")}


@router.get("")
def history(request: Request):
    return {"items": [_public(task) for task in list_tasks(request.app.state.db_path)]}


@router.get("/{task_id}")
def detail(task_id: str, request: Request):
    task = get_task(request.app.state.db_path, task_id)
    if task is None:
        raise HTTPException(404, "找不到该任务")
    return _public(task) | {"skill_snapshot": skill_snapshot(task)}


@router.get("/{task_id}/file-changes")
def file_changes(task_id: str, request: Request):
    state = request.app.state
    if get_task(state.db_path, task_id) is None:
        raise HTTPException(404, "找不到该任务")
    return list_changes(state.db_path, state.settings.source_dir, state.settings.data_dir / "versions", task_id)


class ApplyRequest(BaseModel):
    idempotency_key: str = Field(min_length=1, max_length=100)
    change_ids: list[str] = Field(min_length=1, max_length=100)


@router.post("/{task_id}/file-changes/apply")
def apply_file_changes(task_id: str, selection: ApplyRequest, request: Request):
    state = request.app.state
    task = get_task(state.db_path, task_id)
    if task is None:
        raise HTTPException(404, "找不到该任务")
    try:
        return apply_changes(state.db_path, state.settings.source_dir, state.settings.data_dir / "versions",
                             task, selection.idempotency_key, selection.change_ids)
    except ChangeInvalid:
        raise HTTPException(422, "请选择该任务的待确认变更") from None
