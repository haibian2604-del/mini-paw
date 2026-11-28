import asyncio
import ipaddress
import json
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from openai import AsyncOpenAI, DefaultAsyncHttpxClient, APIConnectionError, APIError, APIStatusError, APITimeoutError

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, field_validator

from server.config import Settings

router = APIRouter(prefix="/api/settings")
PROBE_TIMEOUT = 15
CONFIG_LIMIT = 16384
CHAT_MODELS_LIMIT = 256 * 1024
MAX_CHAT_MODELS = 16


def origin(url: str):
    parsed = urlsplit(url)
    return parsed.scheme.lower(), parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80)


class ModelEndpoint(BaseModel):
    model_config = ConfigDict(extra="forbid")
    base_url: str = Field(min_length=1, max_length=2000)
    api_key: str = Field(default="", max_length=4096, repr=False)

    @field_validator("base_url")
    @classmethod
    def valid_url(cls, value: str):
        if any(ord(char) < 33 or ord(char) == 127 for char in value):
            raise ValueError("Invalid URL")
        try:
            httpx.URL(value)
        except httpx.InvalidURL:
            raise ValueError("Invalid URL") from None
        parsed = urlsplit(value)
        if not parsed.hostname or parsed.username is not None or parsed.password is not None or "?" in value or "#" in value or "\\" in value:
            raise ValueError("Invalid URL")
        _ = parsed.port
        loopback = parsed.hostname == "localhost"
        try:
            loopback = loopback or ipaddress.ip_address(parsed.hostname).is_loopback
        except ValueError:
            pass
        if parsed.scheme != "https" and not (parsed.scheme == "http" and loopback):
            raise ValueError("HTTPS required")
        return value.rstrip("/")

    @field_validator("api_key")
    @classmethod
    def valid_text(cls, value: str):
        value = value.strip()
        if any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError("Invalid control character")
        return value

    def resolve_endpoint(self, current: Settings) -> Settings:
        if not (self.api_key or current.model_api_key):
            raise HTTPException(422, "请填写此服务的 API Key。")
        if not self.api_key and (not current.model_base_url or origin(self.base_url) != origin(current.model_base_url)):
            raise HTTPException(422, "更换模型服务地址后，请重新输入该服务的 API Key。")
        return current.model_copy(update={
            "model_base_url": self.base_url,
            "model_api_key": self.api_key or current.model_api_key,
        })


class ModelInput(ModelEndpoint):
    model_id: str = Field(min_length=1, max_length=200)
    supports_reasoning: bool = False

    @field_validator("model_id")
    @classmethod
    def valid_model_id(cls, value: str):
        return cls.valid_text(value)

    def resolve(self, current: Settings) -> Settings:
        if not self.model_id:
            raise HTTPException(422, "请填写模型名称。")
        return self.resolve_endpoint(current).model_copy(update={
            "model_id": self.model_id, "model_supports_reasoning": self.supports_reasoning,
        })


def settings_path(settings: Settings) -> Path:
    return settings.data_dir / "model-settings.json"


def load_settings(settings: Settings) -> Settings:
    path = settings_path(settings)
    if not path.exists() and not path.is_symlink():
        return settings
    try:
        if path.is_symlink() or not path.is_file() or path.stat().st_size > CONFIG_LIMIT:
            raise ValueError("Invalid settings file")
        data = ModelInput.model_validate_json(path.read_bytes())
        if not data.api_key:
            raise ValueError("Missing persisted key")
        return data.resolve(settings)
    except (OSError, ValueError, HTTPException):
        raise ValueError("无法读取已保存的模型配置，请检查本机配置文件。") from None


def save_settings(settings: Settings):
    payload = {"base_url": settings.model_base_url, "model_id": settings.model_id, "api_key": settings.model_api_key,
               "supports_reasoning": settings.model_supports_reasoning}
    write_settings(settings_path(settings), payload, CONFIG_LIMIT)


def write_settings(path: Path, payload: dict, limit: int):
    serialized = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if len(serialized) > limit:
        raise HTTPException(422, "配置内容过长，请缩短地址、模型名称或密钥。")
    descriptor, filename = tempfile.mkstemp(prefix=".model-settings-", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as output:
            output.write(serialized)
            output.flush()
            os.fsync(output.fileno())
        os.replace(filename, path)
    finally:
        Path(filename).unlink(missing_ok=True)


def chat_models_path(settings: Settings) -> Path:
    return settings.data_dir / "chat-models.json"


def load_chat_models(settings: Settings) -> dict[str, ModelInput]:
    path = chat_models_path(settings)
    if not path.exists() and not path.is_symlink():
        return {}
    try:
        if path.is_symlink() or not path.is_file() or path.stat().st_size > CHAT_MODELS_LIMIT:
            raise ValueError("Invalid chat models file")
        models = TypeAdapter(dict[str, ModelInput]).validate_json(path.read_bytes())
        if len(models) > MAX_CHAT_MODELS or any(
            not key or key in ("default", "new") or len(key) > 64 or not model.api_key or not model.model_id
            for key, model in models.items()
        ):
            raise ValueError("Invalid chat models")
        return models
    except (OSError, ValueError):
        raise ValueError("无法读取已保存的聊天模型配置，请检查本机配置文件。") from None


class ModelRouting(BaseModel):
    model_config = ConfigDict(extra="forbid")
    global_profile: str = Field(default="default", max_length=64)
    assistant_profile: str = Field(default="global", max_length=64)


def load_model_routing(settings: Settings) -> ModelRouting:
    path = settings.data_dir / "model-routing.json"
    if not path.exists() and not path.is_symlink():
        return ModelRouting()
    if path.is_symlink() or path.stat().st_size > CONFIG_LIMIT:
        raise ValueError("无法读取模型路由配置")
    return ModelRouting.model_validate_json(path.read_bytes())


def resolve_profile(state, profile_id: str) -> Settings:
    if profile_id == "default":
        return state.settings
    model = state.chat_models.get(profile_id)
    if model is None:
        raise HTTPException(422, "所选模型不可用，请重新选择。")
    return model.resolve(state.settings)


def resolve_global_model(request: Request) -> Settings:
    return resolve_profile(request.app.state, request.app.state.model_routing.global_profile)


def resolve_chat_model(request: Request, profile_id: str | None) -> Settings:
    state = request.app.state
    if profile_id is None:
        profile_id = state.model_routing.assistant_profile
        if profile_id == "global":
            profile_id = state.model_routing.global_profile
    return resolve_profile(state, profile_id)


@router.put("/routing")
async def update_routing(data: ModelRouting, request: Request):
    state = request.app.state
    resolve_profile(state, data.global_profile)
    if data.assistant_profile != "global":
        resolve_profile(state, data.assistant_profile)
    try:
        write_settings(state.settings.data_dir / "model-routing.json", data.model_dump(), CONFIG_LIMIT)
    except OSError:
        raise HTTPException(503, "模型分配保存失败，请检查目录权限。") from None
    state.model_routing = data
    return data


@router.delete("/models/{profile_id}")
async def delete_model(profile_id: str, request: Request):
    from contextlib import closing
    from server.storage.db import connect

    state = request.app.state
    if profile_id == "default":
        raise HTTPException(409, "基础默认模型无法删除")
    resolve_profile(state, profile_id)
    if profile_id in (state.model_routing.global_profile, state.model_routing.assistant_profile):
        raise HTTPException(409, "请先修改场景默认分配，再删除此模型")
    with closing(connect(state.db_path)) as connection:
        referenced = connection.execute(
            "SELECT 1 FROM tasks WHERE model_profile_id=? AND status IN ('planning','awaiting_confirmation','running')",
            (profile_id,),
        ).fetchone()
    if referenced:
        raise HTTPException(409, "此模型仍被未完成任务引用，请先完成相关任务")
    persist_chat_models(state, {key: value for key, value in state.chat_models.items() if key != profile_id})
    return {"status": "ok"}


def public_model(model: ModelInput, profile_id: str) -> dict:
    return {"id": profile_id, "base_url": model.base_url, "model_id": model.model_id,
            "key_configured": bool(model.api_key), "supports_reasoning": model.supports_reasoning}


def save_chat_model(data: ModelInput, request: Request, profile_id: str | None):
    state = request.app.state
    if profile_id is None:
        profile_id = uuid4().hex
        current = state.settings.model_copy(update={"model_api_key": None})
    else:
        current = resolve_chat_model(request, profile_id)
    candidate = data.resolve(current)
    models = {**state.chat_models, profile_id: data.model_copy(update={"api_key": candidate.model_api_key})}
    persist_chat_models(state, models)
    return public_model(models[profile_id], profile_id)


def persist_chat_models(state, models: dict[str, ModelInput]):
    if len(models) > MAX_CHAT_MODELS:
        raise HTTPException(422, f"最多可额外保存 {MAX_CHAT_MODELS} 个聊天模型。")
    try:
        write_settings(chat_models_path(state.settings),
                       {key: model.model_dump() for key, model in models.items()}, CHAT_MODELS_LIMIT)
    except OSError:
        raise HTTPException(503, "配置保存失败，请检查应用数据目录的写入权限后重试。") from None
    state.chat_models = models


@router.post("/models")
async def add_chat_model(data: ModelInput, request: Request):
    return save_chat_model(data, request, None)


@router.put("/models/{profile_id}")
async def edit_chat_model(profile_id: str, data: ModelInput, request: Request):
    return save_chat_model(data, request, profile_id)


def public_settings(settings: Settings):
    return {
        "model": {"base_url": settings.model_base_url or "", "model_id": settings.model_id or "",
                  "key_configured": bool(settings.model_api_key),
                  "supports_reasoning": settings.model_supports_reasoning},
        "workspace": {"source_dir": str(settings.source_dir), "data_dir": str(settings.data_dir)},
    }


@router.get("")
async def get_settings(request: Request):
    state = request.app.state
    return {**public_settings(state.settings),
            "models": [public_model(model, key) for key, model in state.chat_models.items()],
            "routing": state.model_routing.model_dump()}


@router.put("/model")
async def update_model(data: ModelInput, request: Request):
    # No await between resolving, atomic persistence and publishing the new snapshot.
    candidate = data.resolve(request.app.state.settings)
    try:
        save_settings(candidate)
    except OSError:
        raise HTTPException(503, "配置保存失败，请检查应用数据目录的写入权限后重试。") from None
    request.app.state.settings = candidate
    return public_settings(candidate)


def model_client(settings: Settings) -> AsyncOpenAI:
    return AsyncOpenAI(
        base_url=settings.model_base_url, api_key=settings.model_api_key,
        max_retries=0, timeout=PROBE_TIMEOUT,
        http_client=DefaultAsyncHttpxClient(follow_redirects=False, timeout=PROBE_TIMEOUT),
    )


def editing_model(request: Request, profile_id: str | None) -> Settings:
    if profile_id == "new":
        return request.app.state.settings.model_copy(update={"model_api_key": None})
    return resolve_profile(request.app.state, profile_id or "default")


class ModelImport(ModelEndpoint):
    model_ids: list[str] = Field(min_length=1, max_length=MAX_CHAT_MODELS)


@router.post("/model/import")
async def import_models(data: ModelImport, request: Request, profile_id: str | None = None):
    state = request.app.state
    endpoint = data.resolve_endpoint(editing_model(request, profile_id))
    existing = {model.model_id for model in state.chat_models.values() if model.base_url == data.base_url}
    if state.settings.model_base_url and state.settings.model_base_url.rstrip("/") == data.base_url:
        existing.add(state.settings.model_id)
    additions = {}
    for value in data.model_ids:
        model = ModelInput(base_url=data.base_url, model_id=value, api_key=endpoint.model_api_key)
        if not model.model_id:
            raise HTTPException(422, "模型名称不能为空。")
        if model.model_id not in existing:
            additions[uuid4().hex] = model
            existing.add(model.model_id)
    if additions:
        persist_chat_models(state, {**state.chat_models, **additions})
    return {"items": [public_model(model, key) for key, model in additions.items()]}


@router.post("/model/list")
async def discover_models(data: ModelEndpoint, request: Request, profile_id: str | None = None):
    candidate = data.resolve_endpoint(editing_model(request, profile_id))
    try:
        async with asyncio.timeout(PROBE_TIMEOUT), model_client(candidate) as client:
            page = await client.models.list()
            if not isinstance(page.data, list):
                raise ValueError("Invalid models response")
            ids = {model.id for model in page.data
                   if isinstance(model.id, str) and 0 < len(model.id) <= 200}
    except (APITimeoutError, TimeoutError):
        raise HTTPException(504, "获取模型列表超时，请重试。") from None
    except APIStatusError as failure:
        if failure.status_code in (401, 403):
            raise HTTPException(401, "获取模型列表认证失败，请检查 API Key 和访问权限。") from None
        if failure.status_code == 404 or failure.status_code == 405:
            raise HTTPException(404, "此地址未提供模型列表，请手动填写模型名称。") from None
        if failure.status_code == 429:
            raise HTTPException(429, "模型服务限流，请稍后重试。") from None
        raise HTTPException(502, "获取模型列表失败，请检查 API 地址或手动填写模型名称。") from None
    except (APIError, ValueError, TypeError, AttributeError):
        raise HTTPException(502, "无法读取模型列表，请检查 API 地址或手动填写模型名称。") from None
    return {"items": sorted(ids, key=str.casefold)}


async def probe_model(settings: Settings):
    async with model_client(settings) as client:
        result = await client.chat.completions.create(
            model=settings.model_id, max_tokens=32,
            messages=[{"role": "user", "content": "Reply with OK."}],
        )
        if not result.choices or not result.choices[0].message.content:
            raise ValueError("Empty model response")


@router.post("/model/test")
async def test_model(data: ModelInput, request: Request, profile_id: str | None = None):
    candidate = data.resolve(editing_model(request, profile_id))
    try:
        async with asyncio.timeout(PROBE_TIMEOUT):
            await probe_model(candidate)
    except (APITimeoutError, TimeoutError):
        status, code, message = 504, "model_timeout", "连接超时，请检查地址或稍后重试。"
    except APIConnectionError:
        status, code, message = 502, "model_connection_failed", "无法连接模型服务，请检查地址和网络。"
    except APIStatusError as failure:
        if failure.status_code in (401, 403):
            status, code, message = 401, "model_auth_failed", "认证失败，请检查此服务的 API Key 和访问权限。"
        elif failure.status_code == 404:
            status, code, message = 404, "model_not_found", "未找到模型或接口，请检查模型名称和 API 地址。"
        elif failure.status_code == 429:
            status, code, message = 429, "model_rate_limited", "模型服务限流或额度不足，请稍后重试。"
        else:
            status, code, message = 502, "model_test_failed", "模型服务返回异常，请检查地址和模型配置。"
    except (APIError, ValueError, TypeError, AttributeError):
        status, code, message = 502, "model_response_invalid", "模型未返回有效文本，请检查模型兼容性。"
    else:
        return {"status": "ok", "message": "连接成功，模型已返回测试文本。配置尚未因此保存。"}
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status)


class WorkspaceAction(BaseModel):
    directory: str


@router.post("/workspace/open")
async def open_workspace(data: WorkspaceAction, request: Request):
    import subprocess
    if data.directory not in ("source", "data"):
        raise HTTPException(422, "请选择材料目录或应用数据目录")
    settings = request.app.state.settings
    directory = settings.source_dir if data.directory == "source" else settings.data_dir
    try:
        subprocess.run(["open", str(directory)], check=True, timeout=5,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError):
        raise HTTPException(503, "无法打开目录，请复制路径后在访达中打开") from None
    return {"status": "ok"}


@router.post("/workspace/backup")
async def backup_workspace(request: Request):
    import sqlite3
    import shutil
    import zipfile
    from datetime import datetime
    from starlette.background import BackgroundTask
    from fastapi.responses import FileResponse

    state = request.app.state
    if state.generation_busy:
        raise HTTPException(409, "请等待当前生成结束后再导出备份")
    temporary = Path(tempfile.mkdtemp(prefix="mini-paw-backup-"))
    try:
        with sqlite3.connect(state.db_path) as source, sqlite3.connect(temporary / "mini-paw.sqlite3") as target:
            source.backup(target)
        archive = temporary / "snapshot.zip"
        with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as output:
            output.write(temporary / "mini-paw.sqlite3", "mini-paw.sqlite3")
            root = state.settings.data_dir
            for name in ("model-settings.json", "chat-models.json", "model-routing.json"):
                path = root / name
                if path.is_file() and not path.is_symlink():
                    output.write(path, name)
            resumes = root / "resumes"
            if resumes.is_dir() and not resumes.is_symlink():
                for path in resumes.rglob("*"):
                    if path.is_file() and not any(part.is_symlink() for part in (path, *path.parents)):
                        output.write(path, str(path.relative_to(root)))
        return FileResponse(archive, media_type="application/zip",
                            filename=f"mini-paw-{datetime.now():%Y%m%d-%H%M%S}.zip",
                            background=BackgroundTask(shutil.rmtree, temporary))
    except BaseException:
        shutil.rmtree(temporary)
        raise
