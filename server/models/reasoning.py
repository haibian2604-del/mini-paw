from typing import Literal

from fastapi import HTTPException

from server.config import Settings

ReasoningEffort = Literal["default", "off", "low", "high", "max"]


def with_reasoning(settings: Settings, effort: ReasoningEffort = "default") -> Settings:
    if effort != "default" and not settings.model_supports_reasoning:
        raise HTTPException(422, "该模型尚未支持思考模式，请先在设置中开启")
    return settings


def reasoning_parameters(effort: ReasoningEffort) -> dict:
    if effort == "default":
        return {}
    return {
        "extra_body": {"thinking": {"type": "disabled" if effort == "off" else "enabled"}},
        **({"reasoning_effort": effort} if effort != "off" else {}),
    }
