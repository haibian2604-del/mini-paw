from collections.abc import AsyncIterator

from anyio import CancelScope
from openai import AsyncOpenAI

from server.config import Settings
from server.models.reasoning import ReasoningEffort, reasoning_parameters


async def stream_model(settings: Settings, messages: list[dict[str, str]],
                       effort: ReasoningEffort = "default") -> AsyncIterator[str]:
    client = AsyncOpenAI(
        api_key=settings.model_api_key,
        base_url=settings.model_base_url,
        max_retries=0,
        timeout=90,
    )
    response = None
    try:
        response = await client.chat.completions.create(
            model=settings.model_id, messages=messages, stream=True, **reasoning_parameters(effort),
        )
        completed = False
        async with response:
            async for chunk in response:
                if not chunk.choices:
                    continue
                choice = chunk.choices[0]
                if choice.finish_reason is not None and choice.finish_reason != "stop":
                    raise ValueError("Model output incomplete")
                if choice.finish_reason == "stop":
                    completed = True
                if choice.delta.content:
                    yield choice.delta.content
        if not completed:
            raise ValueError("Model output incomplete")
    finally:
        with CancelScope(shield=True):
            if response is not None:
                await response.close()
            await client.close()
