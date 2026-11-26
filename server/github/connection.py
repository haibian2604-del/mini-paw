"""单账号 GitHub 连接：候选校验、保存顺序与补偿、解绑与凭据残留清理。

保存顺序（与计划一致）：登记 pending 引用 → 写入候选钥匙串项 → 单事务切换连接并改引用状态
→ 尽力删除旧钥匙串项。任一步失败都让原连接保持可用。
"""

import json
import logging
import sqlite3
import threading
from contextlib import closing
from typing import Callable
from uuid import uuid4

import httpx
from starlette.concurrency import run_in_threadpool

from server.briefs.repository import now
from server.github import credentials, repository
from server.github.client import GitHubClient, GitHubError
from server.storage.db import connect

LOGGER = logging.getLogger(__name__)
WARN_NOTIFICATIONS = "无法读取 GitHub 通知，请检查令牌的通知权限或组织 SSO 设置。"
WARN_MISSING_NOTIFICATIONS = "令牌缺少 notifications 权限，无法读取 GitHub 通知。"
WARN_MISSING_REPO = "令牌缺少 repo 权限，无法访问私有仓库。"


class NotConnected(Exception):
    """没有活动连接。"""


class CleanupPending(Exception):
    """连接已失效，但专用钥匙串项仍未清理。"""


class ConnectionSaveFailed(Exception):
    """数据库切换失败；候选钥匙串项已补偿。"""


def get(db_path) -> sqlite3.Row | None:
    with closing(connect(db_path)) as db:
        return db.execute("SELECT * FROM github_connection ORDER BY created_at DESC, id LIMIT 1").fetchone()


def public(row, configured: bool) -> dict:
    return {
        "id": row["id"],
        "user": {"id": row["user_id"], "login": row["login"], "avatar_url": row["avatar_url"]},
        "state": row["state"],
        "capabilities": json.loads(row["capabilities_json"]),
        "configured": configured,
        "cleanup_pending": bool(row["cleanup_pending"]),
        "last_sync_at": row["last_sync_at"],
    }


def _account(data) -> dict:
    if not isinstance(data, dict) or not isinstance(data.get("login"), str) or not data["login"]:
        raise GitHubError(502, "github_invalid_response", "GitHub 未返回可识别的账号。")
    user_id = data.get("id")
    if not isinstance(user_id, int) or isinstance(user_id, bool):
        raise GitHubError(502, "github_invalid_response", "GitHub 未返回可识别的账号。")
    avatar = data.get("avatar_url")
    return {"id": user_id, "login": data["login"], "avatar_url": avatar if isinstance(avatar, str) else ""}


async def probe(client: GitHubClient) -> tuple[dict, dict, list[str]]:
    """读取 /user、scope 响应头与通知第一页；只做校验，不写库、不碰钥匙串。"""
    reply = await client.request("GET", "/user")
    user = _account(reply.data)
    scopes = {scope.strip().lower() for scope in reply.headers.get("X-OAuth-Scopes", "").split(",") if scope.strip()}
    capabilities = {"notifications": "notifications" in scopes, "private_repos": "repo" in scopes}
    warnings = []
    if not capabilities["notifications"]:
        warnings.append(WARN_MISSING_NOTIFICATIONS)
    if not capabilities["private_repos"]:
        warnings.append(WARN_MISSING_REPO)
    if capabilities["notifications"]:
        try:
            await client.request("GET", "/notifications", per_page=1)
        except GitHubError as exc:
            if exc.status != 403:
                raise
            warnings.append(WARN_NOTIFICATIONS)
    return user, capabilities, warnings


def _refresh_pending(db_path) -> None:
    with closing(connect(db_path)) as db, db:
        db.execute(
            "UPDATE github_connection SET cleanup_pending = EXISTS("
            "SELECT 1 FROM github_credential_refs WHERE state='cleanup' "
            "AND connection_id=github_connection.id)")


def _drop_ref(db_path, ref: str) -> None:
    with closing(connect(db_path)) as db, db:
        db.execute("DELETE FROM github_credential_refs WHERE keychain_ref=?", (ref,))


def _discard_candidate(db_path, keychain, ref: str) -> None:
    """补偿候选钥匙串项；删不掉就把引用留在 cleanup，交给重试或重启清理。"""
    try:
        credentials.delete(keychain, ref)
    except credentials.KeychainError:
        with closing(connect(db_path)) as db, db:
            db.execute("UPDATE github_credential_refs SET state='cleanup' WHERE keychain_ref=?", (ref,))
        _refresh_pending(db_path)
        return
    _drop_ref(db_path, ref)


async def save(db_path, keychain, token: str, transport: httpx.AsyncBaseTransport | None = None) -> dict:
    """上游校验在事件循环上，钥匙串与数据库写入放到线程池（钥匙串弹窗不会卡住其它路由）。"""
    user, capabilities, _warnings = await probe(GitHubClient(token, transport))
    return await run_in_threadpool(_persist, db_path, keychain, token, user, capabilities)


# ponytail: 全局锁串行化保存；单用户单账号，够用
_PERSIST_LOCK = threading.Lock()


def _persist(db_path, keychain, token: str, user: dict, capabilities: dict) -> dict:
    with _PERSIST_LOCK:
        return _persist_locked(db_path, keychain, token, user, capabilities)


def _persist_locked(db_path, keychain, token: str, user: dict, capabilities: dict) -> dict:
    connection_id, ref = str(uuid4()), str(uuid4())
    previous = get(db_path)
    with closing(connect(db_path)) as db, db:
        db.execute("INSERT INTO github_credential_refs VALUES(?,?,?,?)", (ref, connection_id, "pending", now()))
    try:
        credentials.save(keychain, ref, token)
    except credentials.KeychainError:
        _drop_ref(db_path, ref)
        raise
    try:
        with closing(connect(db_path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("DELETE FROM github_connection")
            if previous is not None:
                repository.purge_connection(db, previous["id"])
            db.execute(
                "INSERT INTO github_connection (id,user_id,login,avatar_url,keychain_ref,state,capabilities_json,"
                "cleanup_pending,last_sync_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,0,NULL,?,?)",
                (connection_id, user["id"], user["login"], user["avatar_url"], ref, "active",
                 json.dumps(capabilities), now(), now()))
            db.execute("UPDATE github_credential_refs SET state='active' WHERE keychain_ref=?", (ref,))
            if previous is not None:
                db.execute("UPDATE github_credential_refs SET state='cleanup', connection_id=? "
                           "WHERE keychain_ref=?", (connection_id, previous["keychain_ref"]))
    except Exception as exc:
        _discard_candidate(db_path, keychain, ref)
        raise ConnectionSaveFailed("GitHub 连接保存失败，原连接保持不变，请重试。") from exc

    cleanup_refs(db_path, keychain)
    return public(get(db_path), configured=True)


def disconnect(db_path, keychain) -> None:
    """先让连接失效（页面立刻读不到账号数据），再删除钥匙串项。"""
    previous = get(db_path)
    if previous is None:
        raise NotConnected("尚未连接 GitHub 账号。")
    with closing(connect(db_path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        repository.purge_connection(db, previous["id"])
        db.execute("DELETE FROM github_connection WHERE id=?", (previous["id"],))
        db.execute("UPDATE github_credential_refs SET state='cleanup' WHERE keychain_ref=?",
                   (previous["keychain_ref"],))
    cleanup_refs(db_path, keychain)
    if pending_cleanup(db_path):
        raise CleanupPending("钥匙串凭据尚未清理，请稍后重试。")


def pending_cleanup(db_path) -> bool:
    with closing(connect(db_path)) as db:
        return db.execute("SELECT 1 FROM github_credential_refs WHERE state='cleanup' LIMIT 1").fetchone() is not None


def cleanup_refs(db_path, keychain: credentials.Keychain | Callable[[], credentials.Keychain],
                 states: tuple[str, ...] = ("cleanup",)) -> None:
    """重试删除指定状态引用的钥匙串项；删除成功后移除引用行，失败则留在 cleanup。"""
    with closing(connect(db_path)) as db:
        placeholders = ",".join("?" * len(states))
        refs = [row[0] for row in db.execute(
            f"SELECT keychain_ref FROM github_credential_refs WHERE state IN ({placeholders})", states)]
    if refs:
        backend = keychain() if callable(keychain) else keychain
        for ref in refs:
            try:
                credentials.delete(backend, ref)
            except credentials.KeychainError:
                LOGGER.warning("GitHub 专用钥匙串项清理失败，稍后可重试")
                with closing(connect(db_path)) as db, db:
                    db.execute("UPDATE github_credential_refs SET state='cleanup' WHERE keychain_ref=?", (ref,))
                continue
            _drop_ref(db_path, ref)
    _refresh_pending(db_path)


def startup_cleanup(db_path, keychain: Callable[[], credentials.Keychain]) -> None:
    """启动时清理所有未激活引用，包括上次进程中断留下的 pending 候选。"""
    cleanup_refs(db_path, keychain, ("pending", "cleanup"))
