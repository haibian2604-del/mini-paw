"""GitHub 单账号连接：候选测试、钥匙串保存顺序、解绑与残留清理。"""

import asyncio
import gzip
import logging
import sqlite3
import threading
import uuid
from contextlib import closing
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.github import connection as github_connection
from server.github.client import GitHubClient, GitHubError
from server.storage.db import connect, migrate

ORIGIN = "http://127.0.0.1:8000"
BASE = "/api/github"
TOKEN = "ghp_candidate_secret_9f2b"
PREVIOUS = "ghp_previous_secret_77aa"
ACCOUNT = {"id": 4242, "login": "octocat", "avatar_url": "https://avatars.githubusercontent.com/u/4242"}
OTHER_ACCOUNT = {"id": 7, "login": "old-user", "avatar_url": "https://avatars.githubusercontent.com/u/7"}
SCOPES = "repo, notifications"
NOT_CONNECTED = {"code": "github_not_connected", "message": "尚未连接 GitHub 账号。"}
WARN_NOTIFICATIONS = "无法读取 GitHub 通知，请检查令牌的通知权限或组织 SSO 设置。"


class FakeKeychain:
    """内存钥匙串：记录每次调用，可注入写入/删除失败。"""

    def __init__(self):
        self.items: dict[str, str] = {}
        self.writes: list[tuple[str, str]] = []
        self.deletions: list[str] = []
        self.reads: list[str] = []
        self.threads: list[threading.Thread] = []
        self.fail_write = False
        self.fail_read = False
        self.fail_delete = False

    def set_password(self, service, username, password):
        self.threads.append(threading.current_thread())
        if self.fail_write:
            raise RuntimeError("keychain locked")
        self.writes.append((service, username))
        self.items[username] = password

    def get_password(self, service, username):
        self.reads.append(username)
        if self.fail_read:
            raise RuntimeError("keychain locked")
        return self.items.get(username)

    def delete_password(self, service, username):
        if self.fail_delete:
            raise RuntimeError("keychain locked")
        if username not in self.items:
            raise RuntimeError("no such item")
        self.deletions.append(username)
        del self.items[username]


class Upstream:
    """api.github.com 替身：默认返回账号与空通知，override 按路径注入其他响应。"""

    def __init__(self):
        self.account = dict(ACCOUNT)
        self.scopes = SCOPES
        self.requests: list[httpx.Request] = []
        self.override: dict[str, object] = {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        assert request.url.scheme == "https"
        self.requests.append(request)
        handler = self.override.get(request.url.path)
        if handler is not None:
            return handler(request)
        if request.url.path == "/user":
            return httpx.Response(200, json=self.account, headers={"X-OAuth-Scopes": self.scopes})
        if request.url.path == "/notifications":
            return httpx.Response(200, json=[], headers={"X-OAuth-Scopes": self.scopes})
        raise AssertionError(f"unexpected upstream path {request.url.path}")

    @property
    def paths(self) -> list[str]:
        return [request.url.path for request in self.requests]


@pytest.fixture
def settings(tmp_path):
    root = tmp_path / "source"
    root.mkdir()
    (tmp_path / "data").mkdir()
    return Settings(source_dir=root, data_dir=tmp_path / "data")


@pytest.fixture
def fake():
    return FakeKeychain()


@pytest.fixture
def serve(settings, fake):
    """启动应用并注入假钥匙串与可编程上游；api.github.com 永远不会真的被访问。"""
    upstream = Upstream()
    app = create_app(settings, keychain=fake)
    with TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
        app.state.github_transport = httpx.MockTransport(upstream)
        yield client, app, fake, upstream


def rows(app, sql, params=()):
    with closing(connect(app.state.db_path)) as db:
        return [tuple(row) for row in db.execute(sql, params)]


def connect_account(client, token=TOKEN):
    return client.put(f"{BASE}/connection", json={"token": token})


def stored_ref(app) -> str:
    return rows(app, "SELECT keychain_ref FROM github_connection")[0][0]


def test_candidate_test_probes_upstream_without_persisting(serve):
    client, app, fake, upstream = serve
    response = client.post(f"{BASE}/connection/test", json={"token": TOKEN})
    assert response.status_code == 200
    assert response.json() == {"user": ACCOUNT, "capabilities": {"notifications": True, "private_repos": True},
                               "warnings": []}
    assert upstream.paths == ["/user", "/notifications"]
    assert upstream.requests[1].url.params["per_page"] == "1"
    request = upstream.requests[0]
    assert request.url.host == "api.github.com"
    assert request.headers["Authorization"] == f"Bearer {TOKEN}"
    assert request.headers["X-GitHub-Api-Version"] == "2026-03-10"
    # 候选测试不落库，也不碰钥匙串
    assert rows(app, "SELECT * FROM github_connection") == []
    assert rows(app, "SELECT * FROM github_credential_refs") == []
    assert (fake.writes, fake.reads, fake.items) == ([], [], {})


def test_missing_scopes_disable_capabilities_and_skip_notifications(serve):
    client, app, fake, upstream = serve
    upstream.scopes = "read:user"
    body = client.post(f"{BASE}/connection/test", json={"token": TOKEN}).json()
    assert body["capabilities"] == {"notifications": False, "private_repos": False}
    assert len(body["warnings"]) == 2
    assert all("权限" in warning for warning in body["warnings"])
    assert upstream.paths == ["/user"]


def test_notifications_403_is_a_warning_not_an_error(serve):
    client, app, fake, upstream = serve
    upstream.override["/notifications"] = lambda request: httpx.Response(
        403, json={"message": "forbidden"}, headers={"X-Accepted-GitHub-Permissions": "notifications"})
    response = client.post(f"{BASE}/connection/test", json={"token": TOKEN})
    assert response.status_code == 200
    assert response.json()["capabilities"]["notifications"] is True
    assert response.json()["warnings"] == [WARN_NOTIFICATIONS]


def test_save_switches_to_the_account_returned_by_upstream(serve):
    client, app, fake, upstream = serve
    first = connect_account(client, PREVIOUS).json()
    assert first["state"] == "active" and first["configured"] is True
    first_ref = stored_ref(app)
    assert fake.items == {first_ref: PREVIOUS}

    upstream.account = dict(OTHER_ACCOUNT)  # 同一实例换号：存储以 /user 返回的 id/login 为准
    second = connect_account(client).json()
    second_ref = stored_ref(app)

    assert second["id"] != first["id"] and second_ref != first_ref
    assert second["user"] == OTHER_ACCOUNT
    assert rows(app, "SELECT id,user_id,login,keychain_ref,state,cleanup_pending,last_sync_at "
                     "FROM github_connection") == [
        (second["id"], 7, "old-user", second_ref, "active", 0, None)]
    assert rows(app, "SELECT keychain_ref,state FROM github_credential_refs") == [(second_ref, "active")]
    # 旧凭据已尽力删除：钥匙串项与引用行都不再留存
    assert fake.items == {second_ref: TOKEN}
    assert fake.deletions == [first_ref]
    assert client.get(f"{BASE}/connection").json() == second


def test_database_failure_after_keychain_write_removes_candidate(serve):
    client, app, fake, upstream = serve
    first = connect_account(client, PREVIOUS).json()
    first_ref = stored_ref(app)
    with closing(connect(app.state.db_path)) as db, db:
        db.execute("CREATE TRIGGER fail_switch BEFORE INSERT ON github_connection "
                   "BEGIN SELECT RAISE(ABORT, 'boom'); END")

    with pytest.raises(github_connection.ConnectionSaveFailed) as raised:
        asyncio.run(github_connection.save(
            app.state.db_path, fake, TOKEN, transport=httpx.MockTransport(upstream)))
    assert TOKEN not in str(raised.value)
    response = connect_account(client)
    assert response.status_code == 503
    assert response.json() == {"error": {"code": "github_save_failed",
                                         "message": "GitHub 连接保存失败，原连接保持不变，请重试。"}}
    # 候选钥匙串项已移除，原连接与引用行完好
    assert fake.items == {first_ref: PREVIOUS}
    assert rows(app, "SELECT id,keychain_ref,state FROM github_connection") == [(first["id"], first_ref, "active")]
    assert rows(app, "SELECT keychain_ref,state FROM github_credential_refs") == [(first_ref, "active")]
    assert client.get(f"{BASE}/connection").json()["id"] == first["id"]


def test_keychain_write_failure_leaves_previous_connection_intact(serve):
    client, app, fake, upstream = serve
    first = connect_account(client, PREVIOUS).json()
    first_ref = stored_ref(app)
    fake.fail_write = True

    response = connect_account(client)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "keychain_unavailable"
    assert "钥匙串" in response.json()["error"]["message"]
    assert fake.items == {first_ref: PREVIOUS}
    assert rows(app, "SELECT id,keychain_ref,state FROM github_connection") == [(first["id"], first_ref, "active")]
    assert rows(app, "SELECT keychain_ref,state FROM github_credential_refs") == [(first_ref, "active")]
    assert client.get(f"{BASE}/connection").json()["configured"] is True


def test_disconnect_removes_connection_rows_and_keychain_item(serve):
    client, app, fake, upstream = serve
    saved = connect_account(client).json()
    ref = stored_ref(app)

    response = client.delete(f"{BASE}/connection")
    assert (response.status_code, response.content) == (204, b"")
    assert rows(app, "SELECT * FROM github_connection") == []
    assert rows(app, "SELECT * FROM github_credential_refs") == []
    assert fake.items == {} and fake.deletions == [ref]
    assert client.get(f"{BASE}/connection").json() is None
    assert client.delete(f"{BASE}/connection").json()["error"] == NOT_CONNECTED
    assert client.delete(f"{BASE}/connection").status_code == 409


def test_disconnect_keychain_failure_hides_data_and_keeps_cleanup_ref(serve):
    client, app, fake, upstream = serve
    connect_account(client)
    ref = stored_ref(app)
    fake.fail_delete = True

    response = client.delete(f"{BASE}/connection")
    assert response.status_code == 503
    assert response.json() == {"error": {"code": "cleanup_pending",
                                         "message": "钥匙串凭据尚未清理，请稍后重试。"}, "cleanup_pending": True}
    assert client.get(f"{BASE}/connection").json() is None  # 账号数据先失效
    assert rows(app, "SELECT keychain_ref,state FROM github_credential_refs") == [(ref, "cleanup")]

    assert client.post(f"{BASE}/connection/cleanup").status_code == 503  # 仍锁定
    fake.fail_delete = False
    assert client.post(f"{BASE}/connection/cleanup").status_code == 204
    assert fake.items == {} and fake.deletions == [ref]
    assert rows(app, "SELECT * FROM github_credential_refs") == []
    assert client.post(f"{BASE}/connection/cleanup").status_code == 204  # 幂等


def test_startup_sweep_removes_stale_cleanup_refs(settings, fake):
    with TestClient(create_app(settings, keychain=fake), base_url=ORIGIN) as client:
        db_path = client.app.state.db_path
    stale, interrupted = str(uuid.uuid4()), str(uuid.uuid4())
    fake.items[stale] = TOKEN
    fake.items[interrupted] = PREVIOUS
    with closing(connect(db_path)) as db, db:
        db.execute("INSERT INTO github_credential_refs VALUES(?,?,?,?)",
                   (stale, str(uuid.uuid4()), "cleanup", "2026-11-26T00:00:00+00:00"))
        # 上次进程在写入钥匙串后、切换连接前中断，只留下 pending 候选
        db.execute("INSERT INTO github_credential_refs VALUES(?,?,?,?)",
                   (interrupted, str(uuid.uuid4()), "pending", "2026-11-26T00:00:00+00:00"))

    with TestClient(create_app(settings, keychain=fake), base_url=ORIGIN):
        pass

    assert fake.items == {} and sorted(fake.deletions) == sorted([stale, interrupted])
    with closing(connect(db_path)) as db:
        assert db.execute("SELECT * FROM github_credential_refs").fetchall() == []


def test_redirect_is_rejected_without_following(serve):
    client, app, fake, upstream = serve
    upstream.override["/user"] = lambda request: httpx.Response(
        302, headers={"Location": "https://evil.example/steal"})
    response = connect_account(client)
    assert response.status_code == 502
    assert response.json() == {"error": {"code": "github_unexpected_redirect",
                                         "message": "GitHub 返回了意外的重定向。"}}
    assert {request.url.host for request in upstream.requests} == {"api.github.com"}
    assert rows(app, "SELECT * FROM github_connection") == [] and fake.items == {}


@pytest.mark.parametrize("path", [
    "https://evil.example/user", "//evil.example/user", "http://api.github.com/user",
    "/user/../admin", "/orgs/octocat", "/users/octocat", "/repositories", "", "user",
    "/user/starred?per_page=1", "/notifications/x y", "/search/issues#frag",
    "/user/%2e%2e/admin", "/repos/%2E%2E/admin", "/user%2f..%2fadmin",
])
def test_client_rejects_paths_outside_the_allow_list(path):
    def handler(request):
        pytest.fail("rejected path reached upstream")

    client = GitHubClient(TOKEN, transport=httpx.MockTransport(handler))
    with pytest.raises(ValueError) as raised:
        asyncio.run(client.request("GET", path))
    assert TOKEN not in str(raised.value)


def test_not_modified_is_a_304_reply_instead_of_a_redirect_error():
    def handler(request):
        return httpx.Response(304, headers={"ETag": '"abc"'})

    reply = asyncio.run(GitHubClient(TOKEN, transport=httpx.MockTransport(handler)).request("GET", "/user"))
    assert (reply.status, reply.data) == (304, None)
    assert reply.headers["ETag"] == '"abc"'


def test_decompressed_body_over_the_cap_is_rejected():
    payload = gzip.compress(b"x" * (2 * 1024 * 1024 + 1))

    class Gzip(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield payload

    def handler(request):
        return httpx.Response(200, headers={"Content-Encoding": "gzip"}, stream=Gzip())

    with pytest.raises(GitHubError) as raised:
        asyncio.run(GitHubClient(TOKEN, transport=httpx.MockTransport(handler)).request("GET", "/user"))
    assert (raised.value.status, raised.value.code) == (502, "github_response_too_large")


def test_upstream_status_wins_over_the_size_cap():
    def handler(request):
        return httpx.Response(500, content=b"x" * (2 * 1024 * 1024 + 1))

    with pytest.raises(GitHubError) as raised:
        asyncio.run(GitHubClient(TOKEN, transport=httpx.MockTransport(handler)).request("GET", "/user"))
    assert (raised.value.status, raised.value.code) == (503, "github_unavailable")


def test_client_rejects_write_methods():
    client = GitHubClient(TOKEN, transport=httpx.MockTransport(lambda request: pytest.fail("no request")))
    with pytest.raises(ValueError):
        asyncio.run(client.request("POST", "/user"))


@pytest.mark.parametrize("status,headers,expected_status,code,message", [
    (401, {}, 401, "github_reauth_required", "GitHub 令牌无效或已过期，请重新连接。"),
    (403, {"X-Accepted-GitHub-Permissions": "repo"}, 403, "github_forbidden",
     "GitHub 令牌缺少该操作所需的权限，请重新授权。"),
    (403, {"X-GitHub-SSO": "required; url=https://github.com/orgs/x/sso"}, 403, "github_forbidden",
     "该组织要求 SSO 授权，请先在 GitHub 完成 SSO 登录后重试。"),
    (403, {}, 403, "github_forbidden", "GitHub 拒绝访问该资源，请检查令牌权限或稍后重试。"),
    (429, {"Retry-After": "30"}, 429, "github_rate_limited", "GitHub 请求过于频繁，请稍后重试。"),
    (500, {}, 503, "github_unavailable", "GitHub 服务暂时不可用，请稍后重试。"),
    (503, {}, 503, "github_unavailable", "GitHub 服务暂时不可用，请稍后重试。"),
])
def test_upstream_status_errors_map_to_envelopes(serve, status, headers, expected_status, code, message):
    client, app, fake, upstream = serve
    upstream.override["/user"] = lambda request: httpx.Response(status, json={"message": "upstream"}, headers=headers)
    response = connect_account(client)
    assert (response.status_code, response.json()) == (expected_status, {"error": {"code": code, "message": message}})
    assert rows(app, "SELECT * FROM github_connection") == [] and fake.items == {}
    if status == 429:
        assert response.headers["Retry-After"] == "30"
    assert "upstream" not in response.text  # 上游正文不外泄


@pytest.mark.parametrize("failure,message", [
    (httpx.ReadTimeout("timed out"), "GitHub 请求超时，请稍后重试。"),
    (httpx.ConnectError("connection refused"), "无法连接 GitHub，请检查网络后重试。"),
])
def test_transport_failures_map_to_503(serve, failure, message):
    client, app, fake, upstream = serve

    def handler(request):
        raise failure

    upstream.override["/user"] = handler
    response = connect_account(client)
    assert (response.status_code, response.json()) == (503, {"error": {"code": "github_unavailable", "message": message}})


def test_token_never_appears_in_responses_logs_or_exceptions(serve, caplog):
    client, app, fake, upstream = serve
    caplog.set_level(logging.DEBUG)
    texts = [connect_account(client).text, client.get(f"{BASE}/connection").text,
             client.post(f"{BASE}/connection/test", json={"token": TOKEN}).text]

    upstream.override["/user"] = lambda request: httpx.Response(500, json={"message": "boom"})
    texts.append(connect_account(client).text)
    with pytest.raises(GitHubError) as upstream_error:
        asyncio.run(GitHubClient(TOKEN, transport=httpx.MockTransport(upstream)).request("GET", "/user"))
    assert TOKEN not in str(upstream_error.value) and TOKEN not in repr(upstream_error.value)

    upstream.override.clear()
    fake.fail_write = True
    texts.append(connect_account(client).text)

    with closing(connect(app.state.db_path)) as db, db:
        db.execute("CREATE TRIGGER fail_switch BEFORE INSERT ON github_connection "
                   "BEGIN SELECT RAISE(ABORT, 'boom'); END")
    fake.fail_write = False
    with pytest.raises(github_connection.ConnectionSaveFailed) as save_error:
        asyncio.run(github_connection.save(
            app.state.db_path, fake, TOKEN, transport=httpx.MockTransport(upstream)))
    assert TOKEN not in str(save_error.value) and TOKEN not in repr(save_error.value)

    assert all(TOKEN not in text for text in texts)
    assert TOKEN not in caplog.text


def test_every_github_response_is_no_store(serve):
    """每种结果都不缓存；正文校验的 422 与上游映射错误都由全局处理器产生，只有中间件能带上响应头。"""
    client, app, fake, upstream = serve
    seen = []

    def record(response, expected):
        seen.append((response.status_code, response.headers.get("cache-control"), expected))

    record(client.get(f"{BASE}/connection"), 200)  # 未连接 → null
    record(client.post(f"{BASE}/connection/cleanup"), 204)
    record(client.delete(f"{BASE}/connection"), 409)
    record(client.put(f"{BASE}/connection", json={"token": ""}), 422)
    record(client.put(f"{BASE}/connection", json={"token": TOKEN, "extra": 1}), 422)
    record(client.get(f"{BASE}/connection/not-a-route"), 404)  # 前缀下未知路由
    record(client.post(f"{BASE}/connection/test", json={"token": TOKEN}), 200)
    upstream.override["/user"] = lambda request: httpx.Response(401, json={})
    record(connect_account(client), 401)
    upstream.override.clear()
    fake.fail_write = True
    record(connect_account(client), 503)
    fake.fail_write = False
    record(connect_account(client), 200)
    record(client.get(f"{BASE}/connection"), 200)  # 已连接
    fake.fail_read = True
    record(client.get(f"{BASE}/connection"), 200)  # 钥匙串读失败 → configured=false
    fake.fail_read = False
    fake.fail_delete = True
    record(client.delete(f"{BASE}/connection"), 503)  # cleanup_pending
    record(client.post(f"{BASE}/connection/cleanup"), 503)
    fake.fail_delete = False
    record(client.post(f"{BASE}/connection/cleanup"), 204)
    record(client.get(f"{BASE}/connection"), 200)  # 解绑后回到 null

    assert [(status, cache) for status, cache, _ in seen] == [
        (expected, "no-store") for *_, expected in seen]


def test_put_returns_a_redacted_connection(serve):
    client, app, fake, upstream = serve
    response = connect_account(client)
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"id", "user", "state", "capabilities", "configured", "cleanup_pending", "last_sync_at"}
    assert (body["user"], body["state"], body["configured"]) == (ACCOUNT, "active", True)
    assert body["capabilities"] == {"notifications": True, "private_repos": True}
    assert TOKEN not in response.text


def test_keychain_write_runs_off_the_event_loop(serve):
    client, app, fake, upstream = serve
    asyncio.run(github_connection.save(app.state.db_path, fake, TOKEN, transport=httpx.MockTransport(upstream)))
    assert fake.threads
    assert threading.current_thread() not in fake.threads


def test_connection_is_unconfigured_when_the_keychain_read_raises(serve):
    client, app, fake, upstream = serve
    saved = connect_account(client).json()
    fake.fail_read = True
    body = client.get(f"{BASE}/connection").json()
    assert (body["id"], body["configured"], body["user"]) == (saved["id"], False, ACCOUNT)


def test_upgrade_from_v18_keeps_bookmarks_and_anonymous_tracking(tmp_path):
    root = tmp_path / "source"
    root.mkdir()
    (tmp_path / "data").mkdir()
    db_path = tmp_path / "data" / "mini-paw.sqlite3"
    migrations = sorted(Path("server/storage/migrations").glob("[0-9][0-9][0-9]_*.sql"))
    with sqlite3.connect(db_path) as connection:
        for file in migrations[:18]:  # 升级前的最新版本 001–018
            connection.executescript(file.read_text())
        connection.execute("PRAGMA user_version=18")
        connection.execute("INSERT INTO github_tracking VALUES('owner/name','2026-11-20')")
        connection.execute(
            "INSERT INTO bookmarks (key,title,summary,url,source,created_at,tags,note,origin) "
            "VALUES ('bm1','收藏','摘要','https://github.com/owner/name','GitHub','2026-11-21','[\"工具\"]','备注','github')")
        bookmarks = [tuple(row) for row in connection.execute("SELECT * FROM bookmarks ORDER BY rowid")]

    migrate(db_path)
    migrate(db_path)  # 幂等

    with closing(connect(db_path)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 21
        assert [tuple(row) for row in connection.execute("SELECT * FROM bookmarks ORDER BY rowid")] == bookmarks
        assert [tuple(row) for row in connection.execute("SELECT * FROM github_tracking")] == [("owner/name", "2026-11-20")]
        assert connection.execute("SELECT * FROM github_connection").fetchall() == []
        assert connection.execute("SELECT * FROM github_credential_refs").fetchall() == []
        assert connection.execute("SELECT count(*) FROM github_cache_pages").fetchone()[0] == 0
        assert connection.execute("SELECT count(*) FROM github_repo_preferences").fetchone()[0] == 0
        assert connection.execute("SELECT count(*) FROM github_local_read").fetchone()[0] == 0


def test_concurrent_saves_leave_no_orphaned_credential_refs(serve):
    """两次保存在线程池里交错时，落败方的钥匙串项也必须被清理，不能留下指向已删连接的 active 引用。"""
    import asyncio
    from server.github.connection import _persist

    client, app, fake, upstream = serve
    db_path = app.state.db_path
    user = {"id": 1, "login": "octocat", "avatar_url": "https://github.com/octocat.png"}
    caps = {"notifications": True, "private_repos": True}
    async def run():
        await asyncio.gather(*[
            asyncio.to_thread(_persist, db_path, fake, TOKEN, user, caps) for _ in range(2)])
    asyncio.run(run())

    with closing(connect(db_path)) as db:
        rows = db.execute("SELECT r.state, c.id IS NOT NULL FROM github_credential_refs r "
                          "LEFT JOIN github_connection c ON c.id = r.connection_id").fetchall()
    assert [tuple(r) for r in rows] == [("active", True)] and len(fake.items) == 1
