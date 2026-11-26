from typing import Literal
from urllib.parse import urlparse

from fastapi import HTTPException

from server.config import Settings

ReasoningEffort = Literal["default", "off", "low", "high", "max"]


def supported_efforts(settings: Settings) -> tuple[str, ...]:
    host = urlparse(settings.model_base_url or "").hostname
    model = (settings.model_id or "").lower()
    if host == "api.deepseek.com" and model in ("deepseek-flash", "deepseek-v4-pro"):
        return ("off", "low", "high", "max")
    if host == "open.bigmodel.cn":
        if model in ("glm-5.3", "glm-5.3-flash", "glm-5.3-flashx"):
            return ("low", "high", "max")
        if model == "glm-5.2":
            return ("off", "high", "max")
    return ()


def with_reasoning(settings: Settings, effort: ReasoningEffort = "default") -> Settings:
    if effort != "default" and effort not in supported_efforts(settings):
        raise HTTPException(422, "该模型尚未支持此思考程度，请使用模型默认")
    return settings.model_copy(update={"reasoning_effort": effort})


def reasoning_parameters(settings: Settings) -> dict:
    effort = settings.reasoning_effort
    if effort == "default":
        return {}
    return {
        "extra_body": {"thinking": {"type": "disabled" if effort == "off" else "enabled"}},
        **({"reasoning_effort": effort} if effort != "off" else {}),
    }
