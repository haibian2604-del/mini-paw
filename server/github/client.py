"""GitHub REST 客户端：固定主机、路径白名单、总超时与响应体积上限、错误映射。

令牌只作为 Authorization 头发往 https://api.github.com；错误消息一律不含令牌或上游正文。
"""

import asyncio
import json
import re
import time
from collections import namedtuple
from urllib.parse import parse_qsl, urlsplit

import httpx

BASE_URL = "https://api.github.com"
API_VERSION = "2026-03-10"
TIMEOUT = 10.0
MAX_BODY = 2 * 1024 * 1024
ALLOWED_PREFIXES = ("/user", "/notifications", "/repos/", "/search/")
REDIRECTS = frozenset({301, 302, 303, 307, 308})

Reply = namedtuple("Reply", "status headers data")
Link = namedtuple("Link", "next rejected")  # next=(path, params)；rejected 表示有 rel=next 但未通过校验

_NEXT = re.compile(r'<(?P<url>[^>]*)>\s*;\s*(?P<params>[^,]*rel="?next"?[^,]*)')


class GitHubError(Exception):
    def __init__(self, status: int, code: str, message: str, retry_after: int | None = None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.retry_after = retry_after


def _allowed(path) -> bool:
    if not isinstance(path, str) or not path.startswith("/") or " " in path or "#" in path or "?" in path:
        return False
    if "//" in path or "\\" in path or "%" in path:  # 拒绝百分号编码，%2e%2e 之类不做过期解码
        return False
    segments = path.split("/")[1:]
    if any(segment in (".", "..") for segment in segments):
        return False
    return any(path == prefix.rstrip("/") or path.startswith(prefix if prefix.endswith("/") else prefix + "/")
               for prefix in ALLOWED_PREFIXES)


def _forbidden(headers: httpx.Headers) -> str:
    if headers.get("X-Accepted-GitHub-Permissions"):
        return "GitHub 令牌缺少该操作所需的权限，请重新授权。"
    if headers.get("X-GitHub-SSO"):
        return "该组织要求 SSO 授权，请先在 GitHub 完成 SSO 登录后重试。"
    return "GitHub 拒绝访问该资源，请检查令牌权限或稍后重试。"


def _retry_after(headers: httpx.Headers, clock) -> int | None:
    """Retry-After 秒数，其次 X-RateLimit-Reset 与当前时间之差；都没有则 None。"""
    value = headers.get("Retry-After", "").strip()
    if value.isdigit():
        return int(value)
    reset = headers.get("X-RateLimit-Reset", "").strip()
    if reset.isdigit():
        return max(0, int(reset) - int(clock()))
    return None


def _rate_limited(headers: httpx.Headers) -> bool:
    """限流 403：额度耗尽，或带 Retry-After 的次限流（权限/SSO 只在确实声明时才当授权失败）。"""
    if headers.get("X-RateLimit-Remaining", "").strip() == "0":
        return True
    return ("Retry-After" in headers and not headers.get("X-Accepted-GitHub-Permissions")
            and not headers.get("X-GitHub-SSO"))


# GitHub 的 Link 头只放行固定主机 + 同一份路径白名单，避免被上游引到别处
def parse_link(headers: httpx.Headers) -> Link:
    value = headers.get("Link", "")
    match = _NEXT.search(value)
    if match is None:
        return Link(None, False)
    parts = urlsplit(match["url"])
    if parts.scheme != "https" or parts.hostname != "api.github.com" or parts.fragment:
        return Link(None, True)
    if not _allowed(parts.path):
        return Link(None, True)
    return Link((parts.path, dict(parse_qsl(parts.query))), False)


class GitHubClient:
    def __init__(self, token: str, transport: httpx.AsyncBaseTransport | None = None,
                 clock=time.time):
        self._token = token
        self._transport = transport
        self._clock = clock

    async def request(self, method: str, path: str, headers: dict | None = None, **params) -> Reply:
        if method.upper() != "GET":
            raise ValueError("GitHub 客户端只支持查询")
        if not _allowed(path):
            raise ValueError(f"GitHub 路径不在允许范围内: {path}")
        headers = {
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": API_VERSION,
            **(headers or {}),  # 仅条件请求头（If-None-Match/If-Modified-Since）
            "Authorization": f"Bearer {self._token}",  # 认证头永远以后为准，不接受调用方覆盖
        }
        try:
            async with asyncio.timeout(TIMEOUT):
                async with httpx.AsyncClient(base_url=BASE_URL, timeout=TIMEOUT, follow_redirects=False,
                                             transport=self._transport) as client:
                    async with client.stream("GET", path, params=params, headers=headers) as response:
                        status, response_headers = response.status_code, response.headers
                        body = bytearray()
                        async for chunk in response.aiter_bytes():
                            body.extend(chunk)
                            if len(body) > MAX_BODY:
                                break  # 先停读，状态映射优先于体积判定
        except GitHubError:
            raise
        except (httpx.TimeoutException, TimeoutError):
            raise GitHubError(503, "github_unavailable", "GitHub 请求超时，请稍后重试。") from None
        except httpx.HTTPError:
            raise GitHubError(503, "github_unavailable", "无法连接 GitHub，请检查网络后重试。") from None

        if status in REDIRECTS:
            raise GitHubError(502, "github_unexpected_redirect", "GitHub 返回了意外的重定向。")
        if status == 401:
            raise GitHubError(401, "github_reauth_required", "GitHub 令牌无效或已过期，请重新连接。")
        if status == 403 and _rate_limited(response_headers):
            raise GitHubError(429, "github_rate_limited", "GitHub 请求过于频繁，请稍后重试。",
                              _retry_after(response_headers, self._clock))
        if status == 403:
            raise GitHubError(403, "github_forbidden", _forbidden(response_headers))
        if status == 429:
            raise GitHubError(429, "github_rate_limited", "GitHub 请求过于频繁，请稍后重试。",
                              _retry_after(response_headers, self._clock))
        if status == 404:
            raise GitHubError(404, "github_not_found", "GitHub 未找到该资源。")
        if status >= 500:
            raise GitHubError(503, "github_unavailable", "GitHub 服务暂时不可用，请稍后重试。")
        if status >= 400:
            raise GitHubError(502, "github_request_failed", "GitHub 未完成该请求，请稍后重试。")
        if status == 304:  # 条件请求未变更：交给调用方按空正文处理
            return Reply(status, response_headers, None)
        if len(body) > MAX_BODY:
            raise GitHubError(502, "github_response_too_large", "GitHub 返回的数据过大。")
        try:
            data = json.loads(body)
        except ValueError:
            raise GitHubError(502, "github_invalid_response", "GitHub 返回了无法解析的数据。") from None
        return Reply(status, response_headers, data)
