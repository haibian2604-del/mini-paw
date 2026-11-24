import json
from collections.abc import AsyncIterator
from contextlib import aclosing
from pathlib import Path

from server.briefs.service import GenerationError, event, model_deltas
from server.config import Settings
from server.tasks.repository import finish_task, save_plan

PLAN_PROMPT = (
    "你是本机工作台的任务规划助手。把用户给出的目标拆解为 1 到 3 个可依次执行的步骤。"
    '只输出一个 JSON 数组（或 {"steps": [...]}），每个元素形如 {"title": "步骤标题", "description": "具体做法"}，'
    "不要输出 JSON 之外的任何文字。"
)


class PlanInvalid(Exception):
    code = "plan_invalid"
    message = "模型返回的计划格式不正确，请重试。"


def build_plan_messages(goal: str) -> list[dict[str, str]]:
    return [{"role": "system", "content": PLAN_PROMPT}, {"role": "user", "content": goal}]


def parse_plan(text: str) -> list[dict]:
    text = text.strip()
    if text.startswith("```"):
        _, _, text = text.partition("\n")  # 去掉开头的围栏行（如 ```json）
        text = text.strip().removesuffix("```").strip()
    try:
        data = json.loads(text)
    except ValueError:
        raise PlanInvalid from None
    steps = data.get("steps") if isinstance(data, dict) else data
    if not isinstance(steps, list) or not 1 <= len(steps) <= 3:
        raise PlanInvalid
    plan = []
    for index, step in enumerate(steps, start=1):
        if not isinstance(step, dict):
            raise PlanInvalid
        title, description = step.get("title"), step.get("description")
        if not (isinstance(title, str) and isinstance(description, str)):
            raise PlanInvalid
        title, description = title.strip(), description.strip()
        if not (1 <= len(title) <= 120 and 1 <= len(description) <= 2000):
            raise PlanInvalid
        plan.append({"index": index, "title": title, "description": description})
    return plan


async def plan_stream(
    task_id: str, db_path: Path, settings: Settings, goal: str, model_stream,
) -> AsyncIterator[str]:
    yield event("started", {"id": task_id})
    text = ""
    try:
        async with aclosing(model_deltas(settings, build_plan_messages(goal), model_stream)) as output:
            async for delta in output:
                text += delta
                yield event("delta", {"text": delta})
        steps = parse_plan(text)
    except (PlanInvalid, GenerationError) as failure:
        finish_task(db_path, task_id, "failed", error_code=failure.code)
        yield event("error", {"id": task_id, "code": failure.code, "message": failure.message})
        return
    save_plan(db_path, task_id, steps)
    yield event("completed", {"id": task_id})
