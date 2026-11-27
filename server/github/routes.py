"""GitHub 路由：/api/github。连接、同步、缓存查询与摘要；no-store 由 server/app.py 的中间件统一提供。"""

import re
import time
from urllib.parse import parse_qsl

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from server.github import connection, credentials, repository, sync
from server.github.client import GitHubClient, GitHubError
from server.trending import tracking

router = APIRouter(prefix="/api/github")

REPO_NAME = re.compile(r"[A-Za-z0-9._-]+/[A-Za-z0-9._-]+")
UNAVAILABLE = "GitHub 暂时不可用，且没有可用缓存。"
COOLING = "GitHub 请求过于频繁，请稍后重试。"


class TokenInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: SecretStr = Field(min_length=1, max_length=4096)


class SyncInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    resource: str
    filter: dict[str, str] = Field(default_factory=dict)
    page: int = Field(1, ge=1)


class LocalReadInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    updated_at: str = Field(min_length=1, max_length=64)


class PreferencesInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tracked: bool | None = None
    tags: list[str] | None = None
    note: str | None = None


def _error(status: int, code: str, message: str, **extra) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}, **extra}, status_code=status)


def _keychain(request: Request) -> credentials.Keychain:
    state = request.app.state
    if state.keychain is None:
        state.keychain = credentials.macos_keyring()
    return state.keychain


def _client(request: Request, token: str) -> GitHubClient:
    return GitHubClient(token, transport=request.app.state.github_transport)


def _github_error(exc: GitHubError) -> JSONResponse:
    headers = {"Retry-After": str(exc.retry_after)} if exc.retry_after is not None else None
    return JSONResponse({"error": {"code": exc.code, "message": exc.message}},
                        status_code=exc.status, headers=headers)


def _keychain_error() -> JSONResponse:
    return _error(503, "keychain_unavailable", credentials.LOCKED_MESSAGE)


@router.post("/connection/test")
async def test_connection(data: TokenInput, request: Request):
    try:
        user, capabilities, warnings = await connection.probe(_client(request, data.token.get_secret_value()))
    except GitHubError as exc:
        return _github_error(exc)
    return {"user": user, "capabilities": capabilities, "warnings": warnings}


@router.put("/connection")
async def save_connection(data: TokenInput, request: Request):
    db_path = request.app.state.db_path
    try:
        keychain = _keychain(request)
    except credentials.KeychainError:
        return _keychain_error()
    try:
        return await connection.save(db_path, keychain, data.token.get_secret_value(),
                                     transport=request.app.state.github_transport)
    except GitHubError as exc:
        return _github_error(exc)
    except credentials.KeychainError:
        return _keychain_error()
    except connection.ConnectionSaveFailed as exc:
        return _error(503, "github_save_failed", str(exc))


@router.get("/connection")
def get_connection(request: Request):
    row = connection.get(request.app.state.db_path)
    if row is None:
        return None
    configured = False
    try:
        configured = credentials.read(_keychain(request), row["keychain_ref"]) is not None
    except credentials.KeychainError:
        configured = False
    return connection.public(row, configured)


@router.delete("/connection")
def disconnect(request: Request):
    db_path = request.app.state.db_path
    try:
        keychain = _keychain(request)
    except credentials.KeychainError:
        return _keychain_error()
    try:
        connection.disconnect(db_path, keychain)
    except connection.NotConnected:
        return _error(409, "github_not_connected", "尚未连接 GitHub 账号。")
    except connection.CleanupPending as exc:
        return JSONResponse({"error": {"code": "cleanup_pending", "message": str(exc)}, "cleanup_pending": True},
                            status_code=503)
    return Response(status_code=204)


@router.post("/connection/cleanup")
def cleanup(request: Request):
    db_path = request.app.state.db_path
    try:
        connection.cleanup_refs(db_path, _keychain(request))
    except credentials.KeychainError:
        return _keychain_error()
    if not connection.pending_cleanup(db_path):
        return Response(status_code=204)
    return JSONResponse({"error": {"code": "cleanup_pending", "message": "钥匙串凭据尚未清理，请稍后重试。"},
                         "cleanup_pending": True}, status_code=503)


# ---------- 同步与缓存查询 ----------

def _state_error(row) -> JSONResponse:
    if row["state"] == "reauth_required":
        return _error(401, "github_reauth_required", "GitHub 令牌无效或已过期，请重新连接。")
    return _error(403, "github_forbidden", "GitHub 授权范围不足，请重新授权。")


def _repo_allowed(db_path, row, repo: str) -> bool:
    """仓库条件必须来自已授权仓库缓存或本地追踪列表。"""
    if not REPO_NAME.fullmatch(repo):
        return False
    if any(item["full_name"].lower() == repo.lower() for item in repository.tracked_repos(db_path, row["id"])):
        return True
    return any(item.get("full_name", "").lower() == repo.lower()
               for page in repository.pages(db_path, row["id"], "repos") for item in page["items"])


def _validated(db_path, row, resource: str, supplied: dict[str, str]) -> dict:
    if resource not in sync.RESOURCES:
        raise HTTPException(422, "请求参数不合法")
    allowed = sync.FILTERS[resource]
    if set(supplied) - set(allowed):
        raise HTTPException(422, "请求参数不合法")
    for key, value in supplied.items():
        choices = allowed[key]
        if choices is not None and value not in choices:
            raise HTTPException(422, "请求参数不合法")
    if supplied.get("repo"):
        names = {item["full_name"].lower(): item["full_name"] for page in repository.pages(db_path, row["id"], "repos")
                 for item in page["items"]}
        supplied["repo"] = names.get(supplied["repo"].lower(), supplied["repo"])  # 缓存键用授权列表的大小写
    if supplied.get("repo") and not _repo_allowed(db_path, row, supplied["repo"]):
        raise HTTPException(422, "仓库不在已授权范围内")
    return sync.normalise(resource, supplied)


def _cache(db_path, row, resource: str, key: str, page: int, clock):
    stored = repository.get_page(db_path, row["id"], resource, key, page)
    envelope = {"items": [], "checked_at": None, "stale": False, "partial": False, "next_page": None,
                "next_allowed_at": None, "error": None}
    if stored is None:
        return envelope
    envelope.update(items=stored["items"], checked_at=stored["checked_at"],
                    stale=bool(stored["error_code"]), partial=bool(stored["partial"]),
                    next_page=stored["next_page"], next_allowed_at=stored["next_allowed_at"],
                    error=stored["error_code"])
    if envelope["items"]:
        return envelope
    cooling = stored["error_code"] == "github_rate_limited" and stored["next_allowed_at"] is not None \
        and sync.epoch(stored["next_allowed_at"]) > clock()
    if cooling:  # 限流且无旧正文可回退：按冷却上报，而不是 503
        return _error(429, "github_cooling_down", COOLING, next_allowed_at=stored["next_allowed_at"])
    if stored["error_code"]:
        return _error(503, "github_unavailable", UNAVAILABLE, next_allowed_at=stored["next_allowed_at"])
    return envelope


def _activity(db_path, row):
    tracked = {repo["repo_id"]: repo["full_name"] for repo in repository.tracked_repos(db_path, row["id"])}
    items, seen = [], set()
    checked_at, partial, error = None, False, None
    for page in repository.pages(db_path, row["id"], "activity"):
        try:
            repo_id = int(page["query_key"].split("/")[0].split(":")[1])
        except (IndexError, ValueError):
            continue
        if repo_id not in tracked:  # 已取消追踪的仓库不再出现
            continue
        for item in page["items"]:
            key = (item.get("repo_id"), item.get("kind"), item.get("remote_id"))
            if key not in seen:  # 去重键 (repo_id, kind, remote_id)
                seen.add(key)
                items.append(item)
        partial = partial or bool(page["partial"])
        error = error or page["error_code"]
        if page["checked_at"] and (checked_at is None or page["checked_at"] > checked_at):
            checked_at = page["checked_at"]
    items.sort(key=lambda item: item.get("at") or "", reverse=True)
    return {"items": items, "tracked_repos": list(tracked.values()), "checked_at": checked_at, "stale": bool(error), "partial": partial,
            "next_page": None, "next_allowed_at": None, "error": error}


def _guard(request: Request, resource: str):
    """连接、授权状态与筛选校验的公共前置；返回上下文元组或错误响应。"""
    db_path = request.app.state.db_path
    row = connection.get(db_path)
    if row is None:
        return _error(409, "github_not_connected", "尚未连接 GitHub 账号。")
    if row["state"] != "active":
        return _state_error(row)
    supplied = dict(request.query_params)
    raw_page = supplied.pop("page", "1")
    if not (raw_page.isascii() and raw_page.isdigit()) or int(raw_page) < 1:
        return _error(422, "invalid_request", "请求参数不合法")
    try:
        flt = _validated(db_path, row, resource, supplied)
    except HTTPException as exc:
        return _error(422, "invalid_request", str(exc.detail))
    return db_path, row, flt, int(raw_page)


def _page(request: Request, resource: str):
    context = _guard(request, resource)
    if not isinstance(context, tuple):
        return context
    db_path, row, flt, page = context
    clock = getattr(request.app.state, "github_clock", None) or time.time
    if resource == "activity":
        return _activity(db_path, row)
    return _cache(db_path, row, resource, sync.query_key(resource, flt), page, clock)


@router.get("/repos")
def list_repos(request: Request):
    body = _page(request, "repos")
    if not isinstance(body, dict):
        return body
    # 视图层合并：匿名公开追踪并入账号仓库缓存，按 owner/name 去重；不改缓存行
    db_path = request.app.state.db_path
    row = connection.get(db_path)
    names = tracking.subscriptions(request)
    anonymous = {name.lower() for name in names}
    tracked = {pref["full_name"].lower() for pref in repository.tracked_repos(db_path, row["id"])}
    items = [{**item, "tracked_local": item["full_name"].lower() in anonymous or item["full_name"].lower() in tracked}
             for item in body["items"]]
    known = {item["full_name"].lower() for item in items}
    items.extend({"full_name": name, "tracked_local": True, "html_url": "https://github.com/" + name}
                 for name in names if name.lower() not in known)
    body["items"] = items
    return body


@router.get("/notifications")
def list_notifications(request: Request):
    body = _page(request, "notifications")
    if not isinstance(body, dict):
        return body
    db_path = request.app.state.db_path
    row = connection.get(db_path)
    reads = repository.local_reads(db_path, row["id"])
    want, repo = request.query_params.get("local_read", "all"), request.query_params.get("repo")
    items = []
    for item in body["items"]:
        if repo is not None and item.get("repo", "").lower() != repo.lower():
            continue
        item = {**item, "local_read": repository.is_locally_read(reads, item)}
        if (want == "unread" and item["local_read"]) or (want == "read" and not item["local_read"]):
            continue
        items.append(item)
    body["items"] = items
    return body


@router.get("/issues")
def list_issues(request: Request):
    return _page(request, "issues")


@router.get("/pulls")
def list_pulls(request: Request):
    return _page(request, "pulls")


@router.get("/stars")
def list_stars(request: Request):
    body = _page(request, "stars")
    if not isinstance(body, dict):
        return body
    # 视图层合并：本地标签、备注与追踪并入缓存条目，刷新后仍可回显；不改缓存行
    db_path = request.app.state.db_path
    row = connection.get(db_path)
    prefs = {pref["repo_id"]: pref for pref in repository.preferences(db_path, row["id"])}
    items = []
    for item in body["items"]:
        pref = prefs.get(item.get("id"))
        items.append({**item, "tags": pref["tags"], "note": pref["note"], "tracked_local": pref["tracked"]}
                     if pref else item)
    body["items"] = items
    return body


@router.get("/activity")
def list_activity(request: Request):
    return _page(request, "activity")


@router.put("/notifications/{thread_id}/local-read")
def mark_notification_read(thread_id: str, data: LocalReadInput, request: Request):
    context = _guard(request, "notifications")
    if not isinstance(context, tuple):
        return context
    db_path, row = context[0], context[1]
    thread = next((item for page in repository.pages(db_path, row["id"], "notifications")
                   for item in page["items"] if item["id"] == thread_id), None)
    if thread is None:
        return _error(404, "github_notification_not_found", "缓存中没有该通知。")
    if thread["updated_at"] != data.updated_at:
        return _error(409, "github_notification_stale", "通知已更新，请刷新后重试。")
    clock = getattr(request.app.state, "github_clock", None) or time.time
    repository.mark_local_read(db_path, row["id"], thread_id, data.updated_at, sync.iso(clock()))
    return Response(status_code=204)


@router.put("/repos/{repo_id}/preferences")
def save_preferences(repo_id: int, data: PreferencesInput, request: Request):
    context = _guard(request, "repos")
    if not isinstance(context, tuple):
        return context
    db_path, row = context[0], context[1]
    cached = next((item for page in repository.pages(db_path, row["id"], "repos")
                   for item in page["items"] if item["id"] == repo_id), None)
    if cached is None:
        return _error(404, "github_repo_not_found", "授权缓存中没有该仓库，请先同步仓库列表。")
    current = repository.preference(db_path, row["id"], repo_id)
    tags = None
    if data.tags is not None:
        tags = list(dict.fromkeys(tag.strip() for tag in data.tags if tag.strip()))
        if len(tags) > 10:
            return _error(422, "invalid_request", "标签最多 10 个。")
        if any(len(tag) > 40 for tag in tags):
            return _error(422, "invalid_request", "单个标签不超过 40 字符。")
    if data.note is not None and len(data.note) > 2000:
        return _error(422, "invalid_request", "备注不超过 2000 字符。")
    tracked = data.tracked if data.tracked is not None else bool(current and current["tracked"])
    result = repository.put_preference(db_path, row["id"], repo_id, cached["full_name"], bool(cached["private"]),
                                       tracked=tracked, tags=tags, note=data.note,
                                       anonymous_count=len(tracking.subscriptions(request)))
    if result is None:
        return _error(409, "github_tracking_limit", "重点仓库最多 12 个，请先取消一个。")
    return result


@router.get("/summary")
def summary(request: Request):
    db_path = request.app.state.db_path
    row = connection.get(db_path)
    if row is None:
        return _error(409, "github_not_connected", "尚未连接 GitHub 账号。")
    if row["state"] != "active":
        return _state_error(row)
    reads = repository.local_reads(db_path, row["id"])
    threads = [item for page in repository.pages(db_path, row["id"], "notifications") for item in page["items"]]
    issues = [page for page in repository.pages(db_path, row["id"], "issues")
              if dict(parse_qsl(page["query_key"])).get("filter") == "assigned"]
    pulls = [page for page in repository.pages(db_path, row["id"], "pulls")
             if dict(parse_qsl(page["query_key"])).get("filter") == "review_requested"]
    pages = [*repository.pages(db_path, row["id"], "notifications"), *issues, *pulls]
    checked_at = max((page["checked_at"] for page in pages if page["checked_at"]), default=None)
    return {"local_unread_count": len({item["id"] for item in threads
                                       if not repository.is_locally_read(reads, item)}),
            "assigned_issue_count": len({item["id"] for page in issues for item in page["items"]
                                         if item.get("state") == "open"}),
            "review_requested_count": len({item["id"] for page in pulls for item in page["items"]
                                           if item.get("state") == "open"}),
            "partial": any(bool(page["partial"]) for page in pages),
            "checked_at": checked_at,
            "stale": any(bool(page["error_code"]) for page in pages)}


@router.post("/sync")
async def run_sync(data: SyncInput, request: Request):
    db_path = request.app.state.db_path
    row = connection.get(db_path)
    if row is None:
        return _error(409, "github_not_connected", "尚未连接 GitHub 账号。")
    if row["state"] != "active":
        return _state_error(row)
    try:
        flt = _validated(db_path, row, data.resource, data.filter)
    except HTTPException as exc:
        return _error(422, "invalid_request", str(exc.detail))
    try:
        keychain = _keychain(request)
    except credentials.KeychainError:
        return _keychain_error()
    try:
        result = await sync.sync(db_path, keychain, data.resource, flt, data.page,
                                 transport=request.app.state.github_transport,
                                 clock=getattr(request.app.state, "github_clock", None))
    except connection.NotConnected:
        return _error(409, "github_not_connected", "尚未连接 GitHub 账号。")
    except credentials.KeychainError:
        return _keychain_error()
    if not result["updated"] and result["failed"] and all(item["error"] == "github_cooling_down" for item in result["failed"]):
        return _error(429, "github_cooling_down", COOLING, **result)
    return result
