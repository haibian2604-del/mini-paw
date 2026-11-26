"""GitHub 路由：/api/github。连接、同步、缓存查询与摘要；no-store 由 server/app.py 的中间件统一提供。"""

import re
import time
from urllib.parse import parse_qsl

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from server.github import connection, credentials, repository, sync
from server.github.client import GitHubClient, GitHubError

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
    tracked = {repo["repo_id"] for repo in repository.tracked_repos(db_path, row["id"])}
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
    return {"items": items, "checked_at": checked_at, "stale": bool(error), "partial": partial,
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
    return _page(request, "repos")


@router.get("/notifications")
def list_notifications(request: Request):
    return _page(request, "notifications")


@router.get("/issues")
def list_issues(request: Request):
    return _page(request, "issues")


@router.get("/pulls")
def list_pulls(request: Request):
    return _page(request, "pulls")


@router.get("/stars")
def list_stars(request: Request):
    return _page(request, "stars")


@router.get("/activity")
def list_activity(request: Request):
    return _page(request, "activity")


@router.get("/summary")
def summary(request: Request):
    db_path = request.app.state.db_path
    row = connection.get(db_path)
    if row is None:
        return _error(409, "github_not_connected", "尚未连接 GitHub 账号。")
    if row["state"] != "active":
        return _state_error(row)
    # 本地未读按已缓存通知线程计数；Task 3 的 github_local_read 接入后再收敛到线程版本比较
    threads = {item["id"] for page in repository.pages(db_path, row["id"], "notifications") for item in page["items"]}
    issues = [page for page in repository.pages(db_path, row["id"], "issues")
              if dict(parse_qsl(page["query_key"])).get("filter") == "assigned"]
    pulls = [page for page in repository.pages(db_path, row["id"], "pulls")
             if dict(parse_qsl(page["query_key"])).get("filter") == "review_requested"]
    pages = [*repository.pages(db_path, row["id"], "notifications"), *issues, *pulls]
    checked_at = max((page["checked_at"] for page in pages if page["checked_at"]), default=None)
    return {"local_unread_count": len(threads),
            "assigned_issue_count": len({item["id"] for page in issues for item in page["items"]}),
            "review_requested_count": len({item["id"] for page in pulls for item in page["items"]}),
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
    if not result["updated"] and all(item["error"] == "github_cooling_down" for item in result["failed"]):
        return _error(429, "github_cooling_down", COOLING, **result)
    return result
