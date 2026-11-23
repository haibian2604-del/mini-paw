import asyncio
import ipaddress
import json
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from openai import AsyncOpenAI, DefaultAsyncHttpxClient, APIConnectionError, APIError, APIStatusError, APITimeoutError

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator

from server.config import Settings

router = APIRouter(prefix="/api/settings")
PROBE_TIMEOUT = 15
CONFIG_LIMIT = 16384


def origin(url: str):
    parsed = urlsplit(url)
    return parsed.scheme.lower(), parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80)


class ModelInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    base_url: str = Field(min_length=1, max_length=2000)
    model_id: str = Field(min_length=1, max_length=200)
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

    @field_validator("model_id", "api_key")
    @classmethod
    def valid_text(cls, value: str):
        value = value.strip()
        if any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError("Invalid control character")
        return value

    def resolve(self, current: Settings) -> Settings:
        if not self.model_id or not (self.api_key or current.model_api_key):
            raise HTTPException(422, "请填写模型名称和 API Key。")
        if not self.api_key and current.model_base_url and origin(self.base_url) != origin(current.model_base_url):
            raise HTTPException(422, "更换模型服务地址后，请重新输入该服务的 API Key。")
        return current.model_copy(update={
            "model_base_url": self.base_url, "model_id": self.model_id,
            "model_api_key": self.api_key or current.model_api_key,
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
    payload = {"base_url": settings.model_base_url, "model_id": settings.model_id, "api_key": settings.model_api_key}
    serialized = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if len(serialized) > CONFIG_LIMIT:
        raise HTTPException(422, "配置内容过长，请缩短地址、模型名称或密钥。")
    descriptor, filename = tempfile.mkstemp(prefix=".model-settings-", dir=settings.data_dir)
    try:
        with os.fdopen(descriptor, "wb") as output:
            output.write(serialized)
            output.flush()
            os.fsync(output.fileno())
        os.replace(filename, settings_path(settings))
    finally:
        Path(filename).unlink(missing_ok=True)


def public_settings(settings: Settings):
    return {
        "model": {"base_url": settings.model_base_url or "", "model_id": settings.model_id or "",
                  "key_configured": bool(settings.model_api_key)},
        "workspace": {"source_dir": str(settings.source_dir), "data_dir": str(settings.data_dir)},
    }


@router.get("")
async def get_settings(request: Request):
    return public_settings(request.app.state.settings)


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


async def probe_model(settings: Settings):
    async with AsyncOpenAI(
        base_url=settings.model_base_url, api_key=settings.model_api_key,
        max_retries=0, timeout=15,
        http_client=DefaultAsyncHttpxClient(follow_redirects=False, timeout=15),
    ) as client:
        result = await client.chat.completions.create(
            model=settings.model_id, max_tokens=32,
            messages=[{"role": "user", "content": "Reply with OK."}],
        )
        if not result.choices or not result.choices[0].message.content:
            raise ValueError("Empty model response")


@router.post("/model/test")
async def test_model(data: ModelInput, request: Request):
    candidate = data.resolve(request.app.state.settings)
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
