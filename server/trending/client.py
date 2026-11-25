"""GitHub 热榜上游客户端：请求、逐行校验、按周期缓存、并发合并与失败回退。"""

import asyncio
import datetime
import re
import time
from collections import namedtuple
from collections.abc import Callable

import httpx

from server.daily.client import DEFAULT_COOLDOWN, MAX_BODY, TIMEOUT, _retry_deadline

UPSTREAM_URL = "https://trend.doforce.dpdns.org/repo"
PERIODS = ("daily", "weekly", "monthly")
CACHE_TTL = 600
STALE_MAX_AGE = 24 * 3600

_REPO = re.compile(r"/([A-Za-z0-9._-]+)/([A-Za-z0-9._-]+)")


class TrendingUnavailable(Exception):
    def __init__(self, message: str, retry_at: float | None = None):
        super().__init__(message)
        self.retry_at = retry_at


_Entry = namedtuple("_Entry", "items fetched_at")


def _text(value: object) -> str:
    return value if isinstance(value, str) else ""


def _count(value: object) -> int | None:
    """整数才算数；bool 是 int 的子类，需排除。"""
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _item(row: object) -> dict | None:
    """单条校验，不合格返回 None（跳过而非整体失败）。"""
    if not isinstance(row, dict):
        return None
    match = _REPO.fullmatch(row["repo"]) if isinstance(row.get("repo"), str) else None
    if match is None or "." in match.groups() or ".." in match.groups():
        return None
    stars, gained = _count(row.get("stars")), _count(row.get("change"))
    if stars is None or stars < 0 or gained is None:
        return None  # stars 拒绝负数；change 可为负，周期内也可能掉星
    full_name = f"{match[1]}/{match[2]}"
    return {"full_name": full_name, "url": "https://github.com/" + full_name,  # 链接只由服务端拼接
            "description": _text(row.get("desc")), "language": _text(row.get("lang")),
            "stars": stars, "stars_gained": gained}


class TrendingClient:
    def __init__(self, transport: httpx.AsyncBaseTransport | None = None,
                 clock: Callable[[], float] = time.time):
        self._transport = transport
        self._clock = clock
        self._cache: dict[str, _Entry] = {}  # 仅存放成功榜单；失败绝不覆盖
        self._cooldown: dict[str, float] = {}
        self._inflight: dict[str, asyncio.Task] = {}

    async def repos(self, since: str, *, refresh: bool = False) -> dict:
        entry = self._cache.get(since)
        now = self._clock()
        if not refresh and entry is not None and now < entry.fetched_at + CACHE_TTL:
            return self._payload(since, entry, stale=False)
        if entry is not None and now - entry.fetched_at <= STALE_MAX_AGE and now < self._cooldown.get(since, 0.0):
            return self._stale_or_unavailable(since, now)  # 冷却只用于兜底旧榜；无榜可服时照常回源，否则「重试」形同虚设
        task = self._inflight.get(since)
        if task is None:
            task = asyncio.create_task(self._refresh(since))
            self._inflight[since] = task
            try:
                return await task
            finally:
                self._inflight.pop(since, None)
        return await task

    async def _refresh(self, since: str) -> dict:
        try:
            items = await self._upstream(since)
        except TrendingUnavailable as exc:
            now = self._clock()
            self._cooldown[since] = max(now + DEFAULT_COOLDOWN, exc.retry_at or 0.0)
            return self._stale_or_unavailable(since, now)
        entry = _Entry(items, self._clock())
        self._cache[since] = entry
        self._cooldown.pop(since, None)  # 成功即作废上一轮失败的 Retry-After，否则旧冷却会盖过本次成功
        return self._payload(since, entry, stale=False)

    def _stale_or_unavailable(self, since: str, now: float) -> dict:
        entry = self._cache.get(since)
        if entry is None or now - entry.fetched_at > STALE_MAX_AGE:
            raise TrendingUnavailable("上游榜单暂不可用")
        return self._payload(since, entry, stale=True)

    @staticmethod
    def _payload(since: str, entry: _Entry, stale: bool) -> dict:
        fetched_at = datetime.datetime.fromtimestamp(entry.fetched_at, datetime.timezone.utc)
        return {"since": since, "fetched_at": fetched_at.isoformat(), "stale": stale, "items": entry.items}

    async def _upstream(self, since: str) -> list[dict]:
        now = self._clock()
        try:
            async with httpx.AsyncClient(timeout=TIMEOUT, follow_redirects=False,
                                         transport=self._transport) as client:
                response = await client.get(UPSTREAM_URL, params={"since": since},
                                            headers={"Accept": "application/json", "Accept-Encoding": "gzip"})
        except httpx.HTTPError as exc:
            raise TrendingUnavailable(f"上游连接失败: {exc}") from exc
        if response.status_code != 200:
            retry_at = _retry_deadline(response.headers.get("Retry-After", ""), now)
            raise TrendingUnavailable(f"上游状态码异常: {response.status_code}", retry_at)
        if len(response.content) > MAX_BODY:
            raise TrendingUnavailable("上游响应体过大")
        try:
            rows = response.json()
        except (ValueError, RecursionError) as exc:
            raise TrendingUnavailable("上游响应不是合法 JSON") from exc
        if not isinstance(rows, list):
            raise TrendingUnavailable("上游榜单应为数组")
        items = [item for item in map(_item, rows) if item is not None]
        if not items:
            raise TrendingUnavailable("上游暂无可用榜单")
        return items
