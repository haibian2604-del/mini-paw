"""AIHOT 日报上游客户端：请求、校验、清洗。"""

import time
from collections.abc import Callable
from typing import Literal
from urllib.parse import urlparse

import httpx

UPSTREAM_BASE = "https://aihot.news"
TIMEOUT = 10.0
MAX_BODY = 1_048_576

Code = Literal["daily_unavailable", "daily_invalid", "daily_not_found", "daily_rate_limited"]


class DailyUnavailable(Exception):
    def __init__(self, code: Code, message: str, retry_after: int | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.retry_after = retry_after


def sanitize_url(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    parsed = urlparse(value)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return None
    return value


def _require(value: object, keys: tuple[str, ...]) -> None:
    if not isinstance(value, dict):
        raise DailyUnavailable("daily_invalid", "上游响应结构不符")
    missing = [key for key in keys if key not in value]
    if missing:
        raise DailyUnavailable("daily_invalid", "上游响应缺少字段: " + ", ".join(missing))


def _sanitize(value: object) -> object:
    if isinstance(value, dict):
        links = value.get("links")
        if isinstance(links, dict):
            for key in ("aihot", "original"):
                if key in links:
                    links[key] = sanitize_url(links[key])
        attribution = value.get("attribution")
        if isinstance(attribution, dict) and "url" in attribution:
            attribution["url"] = sanitize_url(attribution["url"])
        for child in value.values():
            _sanitize(child)
    elif isinstance(value, list):
        for child in value:
            _sanitize(child)
    return value


def _validate_daily(payload: dict) -> dict:
    report = payload.get("report")
    _require(report, ("date", "generatedAt", "windowStart", "windowEnd", "lead", "sections", "flashes", "links"))
    if not isinstance(report["links"], dict) or "aihot" not in report["links"]:
        raise DailyUnavailable("daily_invalid", "上游日报 report.links 缺少 aihot")
    if not isinstance(report["sections"], list) or not isinstance(report["flashes"], list):
        raise DailyUnavailable("daily_invalid", "上游日报 sections/flashes 应为数组")
    for section in report["sections"]:
        items = section.get("items") if isinstance(section, dict) else None
        if not isinstance(items, list):
            raise DailyUnavailable("daily_invalid", "上游日报 section.items 应为数组")
        for item in items:
            _require(item, ("title", "summary", "source", "links"))
            if not isinstance(item["source"], dict) or "name" not in item["source"]:
                raise DailyUnavailable("daily_invalid", "上游日报条目缺少 source.name")
            if not isinstance(item["links"], dict) or "original" not in item["links"]:
                raise DailyUnavailable("daily_invalid", "上游日报条目缺少 links.original")
    return _sanitize(payload)


def _validate_archive(payload: dict) -> dict:
    _require(payload, ("count", "items"))
    if not isinstance(payload["items"], list):
        raise DailyUnavailable("daily_invalid", "上游归档 items 应为数组")
    return _sanitize(payload)


class DailyClient:
    def __init__(self, transport: httpx.AsyncBaseTransport | None = None,
                 clock: Callable[[], float] = time.time):
        self._transport = transport
        self._clock = clock

    async def latest(self) -> dict:
        return _validate_daily(await self._fetch(f"{UPSTREAM_BASE}/api/v1/dailies/latest"))

    async def archive(self) -> dict:
        return _validate_archive(await self._fetch(f"{UPSTREAM_BASE}/api/v1/dailies", {"limit": 30}))

    async def issue(self, date: str) -> dict:
        return _validate_daily(await self._fetch(f"{UPSTREAM_BASE}/api/v1/dailies/{date}"))

    async def _fetch(self, url: str, params: dict[str, object] | None = None) -> dict:
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=False,
                                         transport=self._transport) as client:
                response = await client.get(url, params=params, headers={
                    "Accept": "application/json",
                    "Accept-Encoding": "gzip",
                })
        except httpx.HTTPError as exc:
            raise DailyUnavailable("daily_unavailable", f"上游连接失败: {exc}") from exc
        if response.status_code == 404:
            raise DailyUnavailable("daily_not_found", "上游没有该日报")
        if response.status_code in (429, 503):
            retry_after = response.headers.get("Retry-After", "")
            retry = int(retry_after) if retry_after.isdigit() else None
            raise DailyUnavailable("daily_rate_limited", "上游限流", retry)
        if response.status_code != 200:
            raise DailyUnavailable("daily_invalid", f"上游状态码异常: {response.status_code}")
        if len(response.content) > MAX_BODY:
            raise DailyUnavailable("daily_invalid", "上游响应体过大")
        try:
            payload = response.json()
        except ValueError as exc:
            raise DailyUnavailable("daily_invalid", "上游响应不是合法 JSON") from exc
        if not isinstance(payload, dict) or payload.get("schemaVersion") != 1:
            raise DailyUnavailable("daily_invalid", "上游 schemaVersion 不受支持")
        return payload
