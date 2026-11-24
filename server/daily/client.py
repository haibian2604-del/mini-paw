"""AIHOT 日报上游客户端：请求、校验、清洗、缓存与按需同步。"""

import asyncio
import datetime
import time
from collections import namedtuple
from collections.abc import Callable
from email.utils import parsedate_to_datetime
from typing import Literal
from urllib.parse import urlparse

import httpx

UPSTREAM_BASE = "https://aihot.news"
TIMEOUT = 10.0
MAX_BODY = 1_048_576
CACHE_CAPACITY = 32
DEFAULT_COOLDOWN = 60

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
    for flash in report["flashes"]:
        _require(flash, ("title", "source", "links", "publishedAt"))
        if not isinstance(flash["source"], dict) or "name" not in flash["source"]:
            raise DailyUnavailable("daily_invalid", "上游日报快讯缺少 source.name")
        if not isinstance(flash["links"], dict) or "original" not in flash["links"]:
            raise DailyUnavailable("daily_invalid", "上游日报快讯缺少 links.original")
    return _sanitize(payload)


def _validate_archive(payload: dict) -> dict:
    _require(payload, ("count", "items"))
    if not isinstance(payload["items"], list):
        raise DailyUnavailable("daily_invalid", "上游归档 items 应为数组")
    return _sanitize(payload)


_Entry = namedtuple("_Entry", "etag payload fetched_at fresh_until")


def _cache_control(header: str) -> tuple[bool, float]:
    """解析为 (no_store, max_age)；max-age 优先于 s-maxage，均缺省 0。

    must-revalidate 无需单独解析：本实现过期条目一律重检，绝不回陈旧正文。
    """
    no_store = False
    max_age = None
    s_maxage = None
    for part in header.lower().split(","):
        name, _, value = part.strip().partition("=")
        if name == "no-store":
            no_store = True
        elif name == "max-age" and value.strip().isdigit():
            max_age = int(value)
        elif name == "s-maxage" and value.strip().isdigit():
            s_maxage = int(value)
    return no_store, float(max_age if max_age is not None else (s_maxage or 0))


def _retry_deadline(value: str, now: float) -> float:
    """Retry-After：秒数或 GMT HTTP 日期，无效值按 DEFAULT_COOLDOWN。"""
    if value.isdigit():
        return now + int(value)
    try:
        return parsedate_to_datetime(value).timestamp()
    except (TypeError, ValueError):
        return now + DEFAULT_COOLDOWN


def _next_publish(date: str) -> float:
    """该期次日出刊时刻：上海 08:05 = UTC 00:05（固定偏移 +8，无夏令时）。"""
    try:
        day = datetime.date.fromisoformat(date) + datetime.timedelta(days=1)
    except ValueError:
        return 0.0  # 记账日期损坏：视为已到点，让 latest 走上游自愈
    return datetime.datetime(day.year, day.month, day.day, 0, 5,
                             tzinfo=datetime.timezone.utc).timestamp()


class DailyClient:
    def __init__(self, transport: httpx.AsyncBaseTransport | None = None,
                 clock: Callable[[], float] = time.time):
        self._transport = transport
        self._clock = clock
        self._cache: dict[str, _Entry] = {}
        self._cooldown: dict[str, float] = {}
        self._inflight: dict[str, asyncio.Task] = {}
        self._last_issue_date: str | None = None

    async def latest(self) -> dict:
        if self._last_issue_date is not None and self._clock() < _next_publish(self._last_issue_date):
            return await self.issue(self._last_issue_date)  # 未到下期出刊：复查已知这一期
        payload = _validate_daily(await self._resource(f"{UPSTREAM_BASE}/api/v1/dailies/latest"))
        self._remember(payload)
        return payload

    async def archive(self) -> dict:
        return _validate_archive(await self._resource(f"{UPSTREAM_BASE}/api/v1/dailies", {"limit": 30}))

    async def issue(self, date: str) -> dict:
        payload = _validate_daily(await self._resource(f"{UPSTREAM_BASE}/api/v1/dailies/{date}"))
        self._remember(payload)
        return payload

    def _remember(self, payload: dict) -> None:
        date = payload.get("report", {}).get("date")
        if isinstance(date, str):
            self._last_issue_date = max(self._last_issue_date or "", date)  # ISO 日期可按字典序取 max

    def _store(self, key: str, entry: _Entry) -> None:
        self._cache[key] = entry
        while len(self._cache) > CACHE_CAPACITY:
            del self._cache[min(self._cache, key=lambda k: self._cache[k].fetched_at)]

    async def _resource(self, url: str, params: dict[str, object] | None = None) -> dict:
        key = str(httpx.URL(url, params=params))
        now = self._clock()
        remaining = self._cooldown.get(key, 0.0) - now
        if remaining > 0:
            raise DailyUnavailable("daily_rate_limited", "上游限流", max(1, int(remaining)))
        entry = self._cache.get(key)
        if entry is not None and now < entry.fresh_until:
            return entry.payload
        task = self._inflight.get(key)
        if task is None:
            task = asyncio.create_task(self._revalidate(key, url, params, entry))
            self._inflight[key] = task
            try:
                return await task
            finally:
                self._inflight.pop(key, None)
        return await task

    async def _revalidate(self, key: str, url: str, params: dict[str, object] | None,
                          entry: _Entry | None) -> dict:
        headers = {"Accept": "application/json", "Accept-Encoding": "gzip"}
        if entry is not None and entry.etag:
            headers["If-None-Match"] = entry.etag
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=False,
                                         transport=self._transport) as client:
                response = await client.get(url, params=params, headers=headers)
        except httpx.HTTPError as exc:
            raise DailyUnavailable("daily_unavailable", f"上游连接失败: {exc}") from exc
        if response.status_code == 304:
            if entry is None:
                raise DailyUnavailable("daily_invalid", "上游 304 无对应缓存")
            now = self._clock()
            _, max_age = _cache_control(response.headers.get("Cache-Control", ""))
            self._store(key, _Entry(entry.etag, entry.payload, now, now + max_age))
            return entry.payload
        payload = self._process(key, response)
        no_store, max_age = _cache_control(response.headers.get("Cache-Control", ""))
        if not no_store:
            now = self._clock()
            self._store(key, _Entry(response.headers.get("ETag") or None, payload, now, now + max_age))
        return payload

    def _process(self, key: str, response: httpx.Response) -> dict:
        if response.status_code == 404:
            raise DailyUnavailable("daily_not_found", "上游没有该日报")
        if response.status_code in (429, 503):
            now = self._clock()
            deadline = _retry_deadline(response.headers.get("Retry-After", ""), now)
            self._cooldown[key] = deadline
            raise DailyUnavailable("daily_rate_limited", "上游限流", max(1, int(deadline - now)))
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
