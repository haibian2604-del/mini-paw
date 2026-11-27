"""GitHub 同步与缓存：条件请求、分页校验、限流/权限/404、预算、合并串行与换号隔离。"""

import asyncio
import inspect
from contextlib import closing
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.github import connection as github_connection
from server.github import repository, sync
from server.github.client import GitHubClient, GitHubError, parse_link
from server.storage.db import connect

ORIGIN = "http://127.0.0.1:8000"
BASE = "/api/github"
TOKEN = "ghp_sync_secret_1f4c"
NEW_TOKEN = "ghp_sync_secret_rotated_2b8e"
ACCOUNT = {"id": 42, "login": "octocat", "avatar_url": "https://avatars.githubusercontent.com/u/42"}
OTHER_ACCOUNT = {"id": 99, "login": "someone-else", "avatar_url": "https://avatars.githubusercontent.com/u/99"}
CAPS = {"notifications": True, "private_repos": True}
SCOPES = "repo, notifications"
NOW = 1_760_000_000.0
DAY = 86400


class Clock:
    def __init__(self, now: float = NOW):
        self.now = now

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


class FakeKeychain:
    def __init__(self):
        self.items: dict[str, str] = {}

    def set_password(self, service, username, password):
        self.items[username] = password

    def get_password(self, service, username):
        return self.items.get(username)

    def delete_password(self, service, username):
        self.items.pop(username, None)


def ok(data, **headers) -> httpx.Response:
    return httpx.Response(200, json=data, headers=headers)


def not_modified(**headers) -> httpx.Response:
    return httpx.Response(304, headers=headers)


def failure(status: int, **headers) -> httpx.Response:
    return httpx.Response(status, json={"message": "upstream"}, headers=headers)


def link(url: str) -> str:
    return f'<{url}>; rel="next"'


class Upstream:
    """api.github.com 替身：按路径排队响应，支持可编程延迟与并发峰值观测。"""

    def __init__(self):
        self.handlers: dict[str, list] = {}
        self.requests: list[httpx.Request] = []
        self.active = 0
        self.peak = 0

    def on(self, path: str, *responses) -> None:
        self.handlers[path] = list(responses)

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        assert request.url.scheme == "https" and request.url.host == "api.github.com"
        self.requests.append(request)
        self.active += 1
        self.peak = max(self.peak, self.active)
        try:
            queue = self.handlers.get(request.url.path)
            if not queue:
                raise AssertionError(f"unexpected upstream path {request.url.path}")
            response = queue.pop(0) if len(queue) > 1 else queue[0]
            if callable(response):
                response = response(request)
                if inspect.isawaitable(response):
                    response = await response
            return response
        finally:
            self.active -= 1

    @property
    def paths(self) -> list[str]:
        return [request.url.path for request in self.requests]

    def params(self, path: str) -> list[dict]:
        return [dict(request.url.params) for request in self.requests if request.url.path == path]


@pytest.fixture
def settings(tmp_path):
    root = tmp_path / "source"
    root.mkdir()
    (tmp_path / "data").mkdir()
    return Settings(source_dir=root, data_dir=tmp_path / "data")


@pytest.fixture
def ws(settings):
    fake, upstream, clock = FakeKeychain(), Upstream(), Clock()
    upstream.on("/user", ok(ACCOUNT, **{"X-OAuth-Scopes": SCOPES}))
    upstream.on("/notifications", ok([]))
    app = create_app(settings, keychain=fake)
    with TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
        app.state.github_transport = httpx.MockTransport(upstream)
        app.state.github_clock = clock
        db = app.state.db_path
        upstream.on("/user", ok(ACCOUNT, **{"X-OAuth-Scopes": SCOPES}))
        assert client.put(f"{BASE}/connection", json={"token": TOKEN}).status_code == 200
        space = SimpleNamespace(client=client, app=app, fake=fake, upstream=upstream, clock=clock, db=db,
                                connection_id=rows(db, "SELECT id FROM github_connection")[0][0])
        space.sync = lambda resource, flt=None, page=1, budget=60.0: asyncio.run(
            sync.sync(db, fake, resource, flt, page, transport=httpx.MockTransport(upstream),
                      clock=clock, budget=budget))
        space.fetch = lambda resource, flt=None, page=1, budget=60.0: sync.sync(
            db, fake, resource, flt, page, transport=httpx.MockTransport(upstream), clock=clock, budget=budget)
        yield space


def rows(db, sql, params=()):
    with closing(connect(db)) as connection:
        return [tuple(row) for row in connection.execute(sql, params)]


def track(ws, repo_id: int, full_name: str) -> None:
    with closing(connect(ws.db)) as db, db:
        db.execute("INSERT OR REPLACE INTO github_repo_preferences VALUES(?,?,?,?,?,?,?)",
                   (ws.connection_id, repo_id, full_name, 0, 1, "[]", ""))


def repo_item(repo_id: int, full_name: str, **extra) -> dict:
    return {"id": repo_id, "full_name": full_name, "private": False, "description": "d", "language": "Python",
            "stargazers_count": 12, "archived": False, "html_url": f"https://github.com/{full_name}",
            "updated_at": sync.iso(NOW - DAY), "pushed_at": sync.iso(NOW - DAY), **extra}


def issue_item(number: int, **extra) -> dict:
    return {"id": 1000 + number, "number": number, "title": f"issue {number}", "state": "open",
            "html_url": f"https://github.com/octocat/hello/issues/{number}",
            "repository_url": "https://api.github.com/repos/octocat/hello",
            "user": {"login": "octocat"}, "created_at": sync.iso(NOW - DAY),
            "updated_at": sync.iso(NOW - DAY), **extra}


def notification(thread_id: int, kind: str, url: str, **extra) -> dict:
    return {"id": str(thread_id), "unread": True, "reason": "mention",
            "updated_at": sync.iso(NOW - DAY),
            "subject": {"title": f"thread {thread_id}", "type": kind, "url": url},
            "repository": {"id": 9, "full_name": "octocat/hello",
                           "html_url": "https://github.com/octocat/hello"}, **extra}


def commit_item(sha: str, at: float) -> dict:
    return {"sha": sha, "html_url": f"https://github.com/octocat/hello/commit/{sha}",
            "commit": {"message": f"subject {sha[:4]}\n\nbody", "committer": {"date": sync.iso(at)}}}


def release_item(release_id: int, at: float) -> dict:
    return {"id": release_id, "name": f"v{release_id}", "tag_name": f"v{release_id}",
            "published_at": sync.iso(at), "html_url": f"https://github.com/octocat/hello/releases/{release_id}"}


def pull_item(number: int, merged_at: float | None) -> dict:
    return {"number": number, "title": f"pr {number}", "merged_at": sync.iso(merged_at) if merged_at else None,
            "html_url": f"https://github.com/octocat/hello/pull/{number}"}


# ---------- 仓库 / 筛选 / 查询键 ----------

def test_repos_sync_pages_filters_and_keeps_filter_rows_apart(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")], ETag='"r1"'))
    assert ws.sync("repos") == {"updated": ["repos"], "failed": [], "next_allowed_at": None}

    request = ws.upstream.requests[-1]
    assert request.url.params["affiliation"] == "owner,collaborator,organization_member"
    assert request.url.params["visibility"] == "all"
    assert (request.url.params["sort"], request.url.params["per_page"], request.url.params["page"]) == (
        "updated", "50", "1")
    assert request.headers["X-GitHub-Api-Version"] == "2026-03-10"
    assert rows(ws.db, "SELECT last_sync_at FROM github_connection") == [(sync.iso(NOW),)]

    body = ws.client.get(f"{BASE}/repos").json()
    assert [item["full_name"] for item in body["items"]] == ["octocat/hello"]
    assert (body["checked_at"], body["stale"], body["partial"], body["error"]) == (sync.iso(NOW), False, False, None)

    ws.upstream.on("/user/repos", ok([]))
    assert ws.sync("repos", {"affiliation": "owner"})["updated"] == ["repos"]
    assert ws.upstream.requests[-1].url.params["affiliation"] == "owner"
    assert ws.client.get(f"{BASE}/repos").json()["items"]          # 默认筛选行不受影响
    assert ws.client.get(f"{BASE}/repos?affiliation=owner").json()["items"] == []
    assert len(rows(ws.db, "SELECT * FROM github_cache_pages")) == 2


def test_issue_filters_build_whitelisted_queries_without_sharing_rows(ws):
    ws.upstream.on("/search/issues", ok({"total_count": 1, "incomplete_results": False, "items": [issue_item(7)]}))
    for flt in ({"filter": "created"}, {"filter": "assigned"}, {"filter": "mentioned"},
                {"filter": "assigned", "state": "all"}, {"filter": "assigned", "repo": "octocat/hello"}):
        assert ws.sync("issues", flt)["updated"] == ["issues"]

    assert [params["q"] for params in ws.upstream.params("/search/issues")] == [
        "is:issue author:octocat state:open",
        "is:issue assignee:octocat state:open",
        "is:issue mentions:octocat state:open",
        "is:issue assignee:octocat",
        "is:issue assignee:octocat state:open repo:octocat/hello",
    ]
    assert all(params["sort"] == "created" and params["order"] == "desc" for params in ws.upstream.params("/search/issues"))
    assert len(rows(ws.db, "SELECT * FROM github_cache_pages")) == 5
    body = ws.client.get(f"{BASE}/issues?filter=assigned").json()
    assert [item["number"] for item in body["items"]] == [7]
    assert ws.client.get(f"{BASE}/issues?filter=created&state=all").json()["items"] == []


def test_pull_filters_use_updated_sort(ws):
    ws.upstream.on("/search/issues", ok({"total_count": 0, "items": []}))
    ws.sync("pulls", {"filter": "review_requested"})
    ws.sync("pulls", {"filter": "created", "state": "closed"})
    assert [params["q"] for params in ws.upstream.params("/search/issues")] == [
        "is:pr review-requested:octocat state:open",
        "is:pr author:octocat state:closed",
    ]
    assert all(params["sort"] == "updated" and params["order"] == "desc" for params in ws.upstream.params("/search/issues"))


def test_stars_paging_link_and_absent_page_keeps_local_data(ws):
    ws.upstream.on("/user/starred", ok([repo_item(5, "octocat/starred")],
                                       Link=link("https://api.github.com/user/starred?page=2&per_page=50")))
    ws.sync("stars")
    assert ws.upstream.requests[-1].url.params["sort"] == "created"
    assert ws.upstream.requests[-1].url.params["direction"] == "desc"
    assert ws.upstream.requests[-1].url.params["per_page"] == "50"
    assert ws.client.get(f"{BASE}/stars").json()["next_page"] == 2

    ws.upstream.on("/user/starred", ok([]))
    ws.sync("stars", page=2)
    assert ws.client.get(f"{BASE}/stars?page=2").json()["items"] == []
    assert ws.client.get(f"{BASE}/stars").json()["items"]                # 空页只替换自己

    with closing(connect(ws.db)) as db, db:                              # 本地整理数据不受分页缺席影响
        db.execute("INSERT INTO github_repo_preferences VALUES(?,?,?,?,?,?,?)",
                   (ws.connection_id, 5, "octocat/starred", 0, 1, '["工具"]', "备注"))
    ws.sync("stars")
    assert rows(ws.db, "SELECT tracked,tags_json,note FROM github_repo_preferences") == [(1, '["工具"]', "备注")]


# ---------- 条件请求与分页校验 ----------

def test_conditional_request_reuses_body_and_refreshes_checked_at(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")], ETag='"r1"',
                                     **{"Last-Modified": "Mon, 05 Oct 2026 10:00:00 GMT"}))
    ws.sync("repos")
    ws.clock.advance(60)
    ws.upstream.on("/user/repos", not_modified(ETag='"r1"'))
    ws.sync("repos")

    assert ws.upstream.requests[-1].headers["If-None-Match"] == '"r1"'
    assert ws.upstream.requests[-1].headers["If-Modified-Since"] == "Mon, 05 Oct 2026 10:00:00 GMT"
    body = ws.client.get(f"{BASE}/repos").json()
    assert [item["id"] for item in body["items"]] == [1]
    assert body["checked_at"] == sync.iso(NOW + 60)

    ws.upstream.on("/user/starred", not_modified(ETag='"s1"'))
    ws.sync("stars")
    ws.upstream.on("/user/starred", ok([repo_item(6, "octocat/second")]))
    ws.sync("stars", page=2)  # 第一页 304 不阻止后续页各自检查
    assert ws.upstream.requests[-1].url.params["page"] == "2"
    assert ws.client.get(f"{BASE}/stars?page=2").json()["items"][0]["id"] == 6


@pytest.mark.parametrize("target", [
    "https://evil.example/user/repos?page=2",
    "http://api.github.com/user/repos?page=2",
    "https://api.github.com/orgs/octocat/repos?page=2",
    "https://api.github.com/user/repos/../admin?page=2",
    "https://api.github.com/user/repos?page=2#frag",
])
def test_link_outside_the_allow_list_stops_paging_and_marks_partial(ws, target):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")], Link=link(target)))
    assert ws.sync("repos")["updated"] == ["repos"]
    body = ws.client.get(f"{BASE}/repos").json()
    assert (body["next_page"], body["partial"], body["items"][0]["id"]) == (None, True, 1)
    assert {request.url.host for request in ws.upstream.requests} == {"api.github.com"}


def test_allow_listed_next_link_is_cached_as_the_next_page(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")],
                                     Link=link("https://api.github.com/user/repos?page=2&affiliation=all")))
    ws.sync("repos")
    assert ws.client.get(f"{BASE}/repos").json()["next_page"] == 2


def test_parse_link_accepts_only_the_fixed_host():
    def headers(value):
        return httpx.Headers({"Link": value})

    assert parse_link(headers(link("https://api.github.com/user/starred?page=2"))).next == (
        "/user/starred", {"page": "2"})
    rejected = parse_link(headers(link("https://api.github.com.evil.example/user/starred?page=2")))
    assert (rejected.next, rejected.rejected) == (None, True)
    assert parse_link(headers('<https://api.github.com/user/starred?page=1>; rel="last"')).next is None


def test_incomplete_search_and_the_1000_result_ceiling_are_partial(ws):
    ws.upstream.on("/search/issues", ok({"total_count": 5000, "incomplete_results": True,
                                         "items": [issue_item(1)]},
                                        Link=link("https://api.github.com/search/issues?q=x&page=21")))
    ws.sync("issues", {"filter": "created"})
    body = ws.client.get(f"{BASE}/issues?filter=created").json()
    assert (body["partial"], body["next_page"], len(body["items"])) == (True, None, 1)


def test_empty_first_page_replaces_only_its_own_row(ws):
    ws.upstream.on("/search/issues", ok({"incomplete_results": False, "items": [issue_item(1)]}))
    ws.sync("issues", {"filter": "created"})
    ws.sync("issues", {"filter": "assigned"})
    ws.upstream.on("/search/issues", ok({"incomplete_results": False, "items": []}))
    ws.sync("issues", {"filter": "created"})
    assert ws.client.get(f"{BASE}/issues?filter=created").json()["items"] == []
    assert len(ws.client.get(f"{BASE}/issues").json()["items"]) == 1  # assigned 行不受影响


# ---------- 限流与授权故障 ----------

def test_rate_limit_sets_cooldown_and_blocks_manual_refresh(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.sync("repos")
    ws.clock.advance(10)
    ws.upstream.on("/user/repos", failure(429, **{"Retry-After": "120"}))

    result = ws.sync("repos")
    assert result == {"updated": [], "next_allowed_at": sync.iso(NOW + 130),
                      "failed": [{"resource": "repos", "error": "github_rate_limited",
                                  "next_allowed_at": sync.iso(NOW + 130)}]}
    body = ws.client.get(f"{BASE}/repos").json()
    assert (body["stale"], body["error"], len(body["items"])) == (True, "github_rate_limited", 1)

    calls = len(ws.upstream.requests)
    response = ws.client.post(f"{BASE}/sync", json={"resource": "repos"})
    assert response.status_code == 429
    assert response.json()["next_allowed_at"] == sync.iso(NOW + 130)
    assert response.json()["error"]["code"] == "github_cooling_down"
    assert len(ws.upstream.requests) == calls                       # 冷却中不回源

    ws.clock.advance(120)
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    assert ws.sync("repos") == {"updated": ["repos"], "failed": [], "next_allowed_at": None}


def test_rate_limited_first_sync_reports_cooling_and_cached_sync_stays_stale(ws):
    ws.upstream.on("/user/repos", failure(429, **{"Retry-After": "120"}))
    assert ws.sync("repos")["failed"][0]["error"] == "github_rate_limited"

    body = ws.client.get(f"{BASE}/repos")                       # 无缓存可回退 → 429 冷却
    assert (body.status_code, body.json()["error"]["code"]) == (429, "github_cooling_down")
    assert body.json()["next_allowed_at"] == sync.iso(NOW + 120)

    ws.clock.advance(120)
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    assert ws.sync("repos")["updated"] == ["repos"]
    ws.clock.advance(10)
    ws.upstream.on("/user/repos", failure(429, **{"Retry-After": "120"}))
    assert ws.sync("repos")["failed"][0]["error"] == "github_rate_limited"
    body = ws.client.get(f"{BASE}/repos")                       # 已有缓存 → 200 陈旧条目
    assert (body.status_code, body.json()["error"], len(body.json()["items"])) == (
        200, "github_rate_limited", 1)


def test_rate_limited_403_uses_the_reset_epoch_and_no_hint_defaults_to_60(ws):
    ws.upstream.on("/user/starred", failure(403, **{"X-RateLimit-Remaining": "0",
                                                    "X-RateLimit-Reset": str(int(NOW + 400))}))
    result = ws.sync("stars")
    assert result["failed"][0]["error"] == "github_rate_limited"
    assert result["next_allowed_at"] == sync.iso(NOW + 400)
    assert rows(ws.db, "SELECT state FROM github_connection") == [("active",)]

    ws.clock.advance(500)
    ws.upstream.on("/user/repos", failure(429))
    assert ws.sync("repos")["next_allowed_at"] == sync.iso(NOW + 500 + 60)


@pytest.mark.parametrize("status,headers,state,code,http", [
    (401, {}, "reauth_required", "github_reauth_required", 401),
    (403, {"X-Accepted-GitHub-Permissions": "notifications"}, "forbidden", "github_forbidden", 403),
    (403, {"X-GitHub-SSO": "required"}, "forbidden", "github_forbidden", 403),
])
def test_permission_failures_mark_the_connection_and_hide_the_cache(ws, status, headers, state, code, http):
    ws.upstream.on("/notifications", ok([notification(1, "Issue",
                                                     "https://api.github.com/repos/octocat/hello/issues/7")]))
    ws.sync("notifications")
    ws.clock.advance(400)
    ws.upstream.on("/notifications", failure(status, **headers))

    result = ws.sync("notifications")
    assert result["failed"] == [{"resource": "notifications", "error": code}]
    assert rows(ws.db, "SELECT state FROM github_connection") == [(state,)]

    for path in ("notifications", "repos", "activity", "summary"):
        response = ws.client.get(f"{BASE}/{path}")
        assert (response.status_code, response.json()["error"]["code"]) == (http, code)
        assert "items" not in response.json() or response.json().get("items") is None
    assert ws.client.post(f"{BASE}/sync", json={"resource": "repos"}).status_code == http
    assert rows(ws.db, "SELECT count(*) FROM github_cache_pages") == [(1,)]        # 缓存保留但隐藏


def test_network_failure_keeps_cache_as_stale_and_503_without_cache(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.sync("repos")
    ws.upstream.on("/user/repos", failure(500))
    ws.clock.advance(5)
    assert ws.sync("repos")["failed"][0]["error"] == "github_unavailable"
    body = ws.client.get(f"{BASE}/repos").json()
    assert (body["stale"], body["error"], body["items"][0]["id"]) == (True, "github_unavailable", 1)
    assert body["checked_at"] == sync.iso(NOW)                    # 最近成功时间不变

    ws.upstream.on("/user/starred", failure(503))
    ws.sync("stars")
    response = ws.client.get(f"{BASE}/stars")
    assert (response.status_code, response.json()["error"]["code"]) == (503, "github_unavailable")


def test_failures_back_off_exponentially_and_cap_without_leaking_across_resources(ws):
    ws.upstream.on("/search/issues", failure(500))
    ws.upstream.on("/notifications", ok([]))
    delays = []
    for _ in range(6):
        result = ws.sync("issues", {"filter": "created"})
        next_at = sync.epoch(result["failed"][0]["next_allowed_at"])
        delays.append(int(next_at - ws.clock()))
        ws.clock.advance(delays[-1])
    assert delays == [60, 120, 240, 480, 900, 900]                # 60·2^(n-1)，封顶 15 分钟

    assert ws.sync("notifications")["updated"] == ["notifications"]  # 搜索额度独立记账
    assert ws.client.get(f"{BASE}/issues?filter=created").status_code == 503


def test_single_repo_404_clears_only_that_repo(ws):
    track(ws, 1, "octocat/one")
    track(ws, 2, "octocat/two")
    for name, sha in (("one", "a" * 40), ("two", "b" * 40)):
        ws.upstream.on(f"/repos/octocat/{name}/commits", ok([commit_item(sha, NOW - DAY)]))
        ws.upstream.on(f"/repos/octocat/{name}/releases", ok([release_item(1, NOW - DAY)]))
        ws.upstream.on(f"/repos/octocat/{name}/pulls", ok([pull_item(3, NOW - DAY)]))
    assert sorted(ws.sync("activity")["updated"]) == ["activity:octocat/one", "activity:octocat/two"]

    ws.upstream.on("/repos/octocat/one/commits", failure(404))
    result = ws.sync("activity")
    assert {"resource": "activity:octocat/one", "repo": "octocat/one", "error": "not_found"} in result["failed"]
    assert rows(ws.db, "SELECT count(*) FROM github_cache_pages WHERE query_key LIKE 'repo:1/%'") == [(0,)]
    assert rows(ws.db, "SELECT count(*) FROM github_cache_pages WHERE query_key LIKE 'repo:2/%'") == [(3,)]
    assert rows(ws.db, "SELECT state FROM github_connection") == [("active",)]
    items = ws.client.get(f"{BASE}/activity").json()["items"]
    assert {item["repo"] for item in items} == {"octocat/two"}
    assert len(items) == 3


# ---------- 窗口、动态与摘要 ----------

def test_notifications_window_subject_urls_and_poll_interval(ws):
    ws.upstream.on("/notifications", ok([
        notification(1, "Issue", "https://api.github.com/repos/octocat/hello/issues/7"),
        notification(2, "PullRequest", "https://api.github.com/repos/octocat/hello/pulls/8"),
        notification(3, "Commit", "https://api.github.com/repos/octocat/hello/commits/abc1234"),
        notification(4, "Release", "https://api.github.com/repos/octocat/hello/releases/55"),
        notification(5, "Issue", "https://evil.example/repos/octocat/hello/issues/9"),
        notification(6, "Issue", "https://api.github.com/repos/octocat/hello/issues/7",
                     updated_at=sync.iso(NOW - 40 * DAY)),
    ], **{"X-Poll-Interval": "900"}))

    result = ws.sync("notifications")
    assert result["next_allowed_at"] == sync.iso(NOW + 900)
    params = ws.upstream.requests[-1].url.params
    assert (params["all"], params["per_page"], params["page"]) == ("true", "50", "1")
    assert params["since"] == sync.iso(NOW - 30 * DAY)

    body = ws.client.get(f"{BASE}/notifications").json()
    urls = {item["id"]: item["html_url"] for item in body["items"]}
    assert urls == {
        "1": "https://github.com/octocat/hello/issues/7",
        "2": "https://github.com/octocat/hello/pull/8",
        "3": "https://github.com/octocat/hello/commit/abc1234",
        "4": "https://github.com/octocat/hello",       # Release 无对应页面 → 仓库页
        "5": "https://github.com/octocat/hello",       # 外部主机 → 仓库页，绝不外链
    }
    assert body["next_allowed_at"] == sync.iso(NOW + 900)
    assert all(item["html_url"].startswith("https://github.com/") for item in body["items"])

    calls = len(ws.upstream.requests)
    assert ws.client.post(f"{BASE}/sync", json={"resource": "notifications"}).status_code == 429
    assert len(ws.upstream.requests) == calls

    ws.clock.advance(900)
    ws.upstream.on("/notifications", ok([], **{"X-Poll-Interval": "60"}))
    assert ws.sync("notifications")["next_allowed_at"] == sync.iso(NOW + 900 + 300)  # 下限 300 秒


def test_activity_collects_recent_commits_releases_and_merged_pulls(ws):
    ws.upstream.on("/repos/octocat/hello/commits", ok([
        commit_item("c" * 40, NOW - DAY),
        commit_item("d" * 40, NOW - 400 * DAY),          # 窗口外
    ]))
    ws.upstream.on("/repos/octocat/hello/releases", ok([release_item(1, NOW - 2 * DAY), release_item(2, NOW - 500 * DAY)]))
    ws.upstream.on("/repos/octocat/hello/pulls", ok([
        pull_item(1, None),                               # 未合并
        pull_item(2, NOW - 60 * DAY),                     # 窗口外
        pull_item(3, NOW - 3 * DAY),
    ], Link=link("https://api.github.com/repos/octocat/hello/pulls?page=2")))
    track(ws, 1, "octocat/hello")
    before_sync = ws.client.get(f"{BASE}/activity").json()
    assert before_sync["tracked_repos"] == ["octocat/hello"]
    assert before_sync["items"] == []

    assert ws.sync("activity")["updated"] == ["activity:octocat/hello"]  # 按仓库聚合上报
    assert ws.upstream.params("/repos/octocat/hello/commits")[0]["per_page"] == "3"
    assert ws.upstream.params("/repos/octocat/hello/releases")[0]["per_page"] == "3"
    assert ws.upstream.params("/repos/octocat/hello/pulls")[0] == {
        "state": "closed", "sort": "updated", "direction": "desc", "per_page": "100"}

    body = ws.client.get(f"{BASE}/activity").json()
    assert [(item["kind"], item["remote_id"]) for item in body["items"]] == [
        ("commit", "c" * 40), ("release", "1"), ("merged_pr", "3")]
    assert body["partial"] is True                    # 还有后续 closed PR 页
    assert {item["repo_url"] for item in body["items"]} == {"https://github.com/octocat/hello"}


def test_activity_pulls_rejected_next_link_marks_partial(ws):
    track(ws, 1, "octocat/hello")
    ws.upstream.on("/repos/octocat/hello/commits", ok([]))
    ws.upstream.on("/repos/octocat/hello/releases", ok([]))
    ws.upstream.on("/repos/octocat/hello/pulls",
                   ok([pull_item(3, NOW - DAY)], Link=link("https://evil.example/repos/octocat/hello/pulls?page=2")))
    assert ws.sync("activity")["updated"] == ["activity:octocat/hello"]
    assert ws.client.get(f"{BASE}/activity").json()["partial"] is True


def test_summary_counts_from_cached_rows(ws):
    ws.upstream.on("/notifications", ok([
        notification(1, "Issue", "https://api.github.com/repos/octocat/hello/issues/1"),
        notification(2, "Issue", "https://api.github.com/repos/octocat/hello/issues/2")]))
    ws.upstream.on("/search/issues", ok({"incomplete_results": False, "items": [issue_item(5)]}))
    ws.sync("notifications")
    ws.sync("issues", {"filter": "assigned"})
    ws.sync("pulls", {"filter": "review_requested"})
    body = ws.client.get(f"{BASE}/summary").json()
    assert body == {"local_unread_count": 2, "assigned_issue_count": 1, "review_requested_count": 1,
                    "partial": False, "checked_at": sync.iso(NOW), "stale": False}
    assert TOKEN not in ws.client.get(f"{BASE}/summary").text


# ---------- 预算、合并与串行 ----------

def test_budget_returns_completed_partitions_and_keeps_old_cache(ws):
    track(ws, 1, "octocat/one")
    track(ws, 2, "octocat/two")

    def burn(request):
        ws.clock.advance(61)
        return ok([commit_item("e" * 40, NOW - DAY)])

    ws.upstream.on("/repos/octocat/one/commits", burn)
    ws.upstream.on("/repos/octocat/one/releases", ok([]))
    ws.upstream.on("/repos/octocat/one/pulls", ok([]))
    ws.upstream.on("/repos/octocat/two/commits", ok([]))
    ws.upstream.on("/repos/octocat/two/releases", ok([]))
    ws.upstream.on("/repos/octocat/two/pulls", ok([]))

    calls = len(ws.upstream.requests)
    result = ws.sync("activity", budget=60)
    assert result["updated"] == ["activity:octocat/one"]
    assert [item["error"] for item in result["failed"]] == ["budget_exceeded"] * 5
    assert len(ws.upstream.requests) == calls + 1      # 预算到期不再发请求
    assert ws.client.get(f"{BASE}/activity").json()["items"][0]["kind"] == "commit"


def test_identical_requests_merge_and_a_single_account_is_serialised(ws):
    async def respond(request):
        await asyncio.sleep(0.01)
        return ok([repo_item(1, "octocat/hello")])

    ws.upstream.on("/user/repos", respond)
    ws.upstream.peak = 0
    async def twin():
        return await asyncio.gather(ws.fetch("repos"), ws.fetch("repos"))

    merged = asyncio.run(twin())
    assert [result["updated"] for result in merged] == [["repos"], ["repos"]]
    assert len([path for path in ws.upstream.paths if path == "/user/repos"]) == 1

    ws.upstream.on("/user/starred", respond)
    async def mixed():
        return await asyncio.gather(ws.fetch("repos"), ws.fetch("stars"))

    ws.upstream.peak = 0
    asyncio.run(mixed())
    assert ws.upstream.peak == 1                       # 同一账号上游请求串行


def test_merged_failures_are_recorded_once(ws):
    """同一合并请求的两个等待者只记一次失败：退避从 120 继续，而不是跳到 240。"""
    ws.upstream.on("/user/repos", failure(429, **{"Retry-After": "60"}))

    async def twin():
        return await asyncio.gather(ws.fetch("repos"), ws.fetch("repos"))

    merged = asyncio.run(twin())
    assert all(result["failed"][0]["error"] in ("github_rate_limited", "github_cooling_down")
               for result in merged)
    assert all(result["next_allowed_at"] == sync.iso(NOW + 60) for result in merged)
    assert len(ws.upstream.params("/user/repos")) == 1  # 只有一次上游请求

    ws.clock.advance(60)
    ws.upstream.on("/user/repos", failure(500))
    result = ws.sync("repos")
    assert int(sync.epoch(result["failed"][0]["next_allowed_at"]) - ws.clock()) == 120


# ---------- 换号 / 解绑 / 换令牌 ----------

def _switch(ws, account, token):
    return github_connection._persist(ws.db, ws.fake, token, account, CAPS)


def test_disconnect_during_sync_writes_nothing(ws):
    def cut(request):
        github_connection.disconnect(ws.db, ws.fake)
        return ok([repo_item(1, "octocat/hello")])

    ws.upstream.on("/user/repos", cut)
    assert ws.sync("repos") == {"updated": [], "failed": [{"resource": "repos",
                                                           "error": "connection_changed"}],
                                "next_allowed_at": None}
    assert rows(ws.db, "SELECT * FROM github_cache_pages") == []
    assert ws.client.get(f"{BASE}/repos").status_code == 409


def test_new_token_for_the_same_account_cannot_receive_the_old_response(ws):
    def rotate(request):
        _switch(ws, ACCOUNT, NEW_TOKEN)
        return ok([repo_item(1, "octocat/hello")])

    ws.upstream.on("/user/repos", rotate)
    assert ws.sync("repos")["failed"] == [{"resource": "repos", "error": "connection_changed"}]

    new_id = rows(ws.db, "SELECT id FROM github_connection")[0][0]
    assert new_id != ws.connection_id
    assert rows(ws.db, "SELECT * FROM github_cache_pages") == []
    assert ws.client.get(f"{BASE}/repos").json()["items"] == []


def test_switching_account_cannot_receive_the_old_response(ws):
    def rotate(request):
        _switch(ws, OTHER_ACCOUNT, NEW_TOKEN)
        return ok([repo_item(1, "octocat/hello")])

    ws.upstream.on("/user/repos", rotate)
    assert ws.sync("repos")["failed"] == [{"resource": "repos", "error": "connection_changed"}]
    assert rows(ws.db, "SELECT login FROM github_connection") == [("someone-else",)]
    assert rows(ws.db, "SELECT * FROM github_cache_pages") == []
    assert ws.client.get(f"{BASE}/repos").json()["items"] == []


def test_cache_rows_are_purged_when_the_connection_is_replaced(ws):
    """旧连接的缓存行随切换一起删除：新连接绝不读到旧账号数据，旧行也不再留存。"""
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.sync("repos")
    _switch(ws, ACCOUNT, NEW_TOKEN)
    ws.upstream.on("/user/repos", ok([]))
    ws.sync("repos")
    new_id = rows(ws.db, "SELECT id FROM github_connection")[0][0]
    assert repository.get_page(ws.db, new_id, "repos", sync.query_key("repos", None), 1)["items"] == []
    assert repository.get_page(ws.db, ws.connection_id, "repos", sync.query_key("repos", None), 1) is None
    assert rows(ws.db, "SELECT count(*) FROM github_cache_pages") == [(1,)]
    assert ws.client.get(f"{BASE}/repos").json()["items"] == []


def test_disconnect_purges_cache_and_preference_rows(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.sync("repos")
    with closing(connect(ws.db)) as db, db:
        db.execute("INSERT INTO github_repo_preferences VALUES(?,?,?,?,?,?,?)",
                   (ws.connection_id, 1, "octocat/hello", 0, 1, "[]", ""))
    assert rows(ws.db, "SELECT count(*) FROM github_cache_pages") == [(1,)]

    assert ws.client.delete(f"{BASE}/connection").status_code == 204
    assert rows(ws.db, "SELECT count(*) FROM github_cache_pages") == [(0,)]
    assert rows(ws.db, "SELECT count(*) FROM github_repo_preferences") == [(0,)]


def test_rebind_purges_the_old_connection_rows_only(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.sync("repos")
    old_id = ws.connection_id
    with closing(connect(ws.db)) as db, db:
        db.execute("INSERT INTO github_repo_preferences VALUES(?,?,?,?,?,?,?)",
                   (old_id, 1, "octocat/hello", 0, 1, "[]", ""))

    _switch(ws, ACCOUNT, NEW_TOKEN)  # 同账号换令牌：旧行必须消失
    new_id = rows(ws.db, "SELECT id FROM github_connection")[0][0]
    assert new_id != old_id
    assert rows(ws.db, "SELECT count(*) FROM github_cache_pages WHERE connection_id=?", (old_id,)) == [(0,)]
    assert rows(ws.db, "SELECT count(*) FROM github_repo_preferences WHERE connection_id=?", (old_id,)) == [(0,)]

    # 新连接自己的行不受下一次换号影响
    repository.put_page(ws.db, new_id, "repos", "k", 1, items=[{"a": 1}])
    with closing(connect(ws.db)) as db, db:
        db.execute("INSERT INTO github_repo_preferences VALUES(?,?,?,?,?,?,?)",
                   (new_id, 2, "octocat/other", 0, 1, "[]", ""))

    _switch(ws, OTHER_ACCOUNT, NEW_TOKEN)  # 换账号：上一代连接的行消失，新账号名下无残留
    assert rows(ws.db, "SELECT count(*) FROM github_cache_pages") == [(0,)]
    assert rows(ws.db, "SELECT count(*) FROM github_repo_preferences") == [(0,)]


# ---------- 缓存、客户端与路由边界 ----------

def test_cache_rows_are_deterministic_and_repository_helpers_are_parameterised(ws):
    repository.put_page(ws.db, "c1", "repos", "k", 1, items=[{"b": 1, "a": 2}], checked_at="t1")
    repository.put_page(ws.db, "c1", "repos", "k", 2, items=[])
    repository.put_page(ws.db, "c1", "activity", "repo:9/commits", 1, items=[{"a": 1}])
    assert rows(ws.db, "SELECT items_json FROM github_cache_pages WHERE page=1 AND resource='repos'") == [
        ('[{"a": 2, "b": 1}]',)]
    assert repository.get_page(ws.db, "c1", "repos", "k'or 1=1", 1) is None
    repository.delete_pages(ws.db, "c1", "activity", "repo:9")
    assert repository.get_page(ws.db, "c1", "activity", "repo:9/commits", 1) is None


def test_client_maps_404_and_never_forwards_caller_headers_that_override_auth():
    def handler(request):
        assert request.headers["Authorization"] == f"Bearer {TOKEN}"
        return httpx.Response(404, json={})

    client = GitHubClient(TOKEN, transport=httpx.MockTransport(handler))

    async def call():
        with pytest.raises(GitHubError) as raised:
            await client.request("GET", "/repos/o/r/commits",
                                 headers={"Authorization": "Bearer forged-token", "If-None-Match": '"x"'})
        return raised.value

    error = asyncio.run(call())
    assert (error.status, error.code) == (404, "github_not_found")


def test_get_endpoints_validate_filters_and_page(ws):
    for url in ("/repos?bogus=1", "/repos?page=0", "/repos?page=abc", "/repos?page=²", "/repos?affiliation=nope",
                "/issues?filter=nope", "/issues?repo=other/repo", "/notifications?local_read=nope"):
        response = ws.client.get(f"{BASE}{url}")
        assert response.status_code == 422, url
        assert response.json()["error"]["code"] == "invalid_request"

    assert ws.client.post(f"{BASE}/sync", json={"resource": "nope"}).status_code == 422
    assert ws.client.post(f"{BASE}/sync", json={"resource": "repos", "extra": 1}).status_code == 422
    assert ws.client.post(f"{BASE}/sync", json={"resource": "repos", "page": 0}).status_code == 422


def test_authorised_repo_filter_is_accepted_from_the_tracked_list(ws):
    track(ws, 7, "octocat/hello")
    ws.upstream.on("/search/issues", ok({"incomplete_results": False, "items": []}))
    response = ws.client.post(f"{BASE}/sync", json={"resource": "issues",
                                                    "filter": {"filter": "created", "repo": "octocat/hello"}})
    assert response.status_code == 200
    assert ws.upstream.params("/search/issues")[0]["q"] == "is:issue author:octocat state:open repo:octocat/hello"


def test_not_connected_returns_409_for_sync_and_reads(ws):
    ws.client.delete(f"{BASE}/connection")
    for path in ("repos", "notifications", "issues", "pulls", "stars", "activity", "summary"):
        response = ws.client.get(f"{BASE}/{path}")
        assert (response.status_code, response.json()["error"]["code"]) == (409, "github_not_connected")
    response = ws.client.post(f"{BASE}/sync", json={"resource": "overview"})
    assert (response.status_code, response.json()["error"]["code"]) == (409, "github_not_connected")


def test_empty_activity_sync_is_a_success_not_a_cooldown(ws):
    """零追踪仓库的 activity 同步什么都不更新也不失败：必须是 200 空结果，而不是 429。"""
    assert ws.client.post(f"{BASE}/sync", json={"resource": "activity"}).json() == {
        "updated": [], "failed": [], "next_allowed_at": None}


def test_put_page_connection_guard_writes_only_for_a_live_connection(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.sync("repos")
    key = sync.query_key("repos", None)
    assert repository.put_page(ws.db, ws.connection_id, "repos", key, 1, verify_connection=True,
                               items=[{"a": 1}]) is True
    assert repository.get_page(ws.db, ws.connection_id, "repos", key, 1)["items"] == [{"a": 1}]
    # 连接已不存在的 id：不写入，也不留下孤儿缓存行
    assert repository.put_page(ws.db, "gone", "repos", key, 1, verify_connection=True,
                               items=[{"a": 2}]) is False
    assert rows(ws.db, "SELECT count(*) FROM github_cache_pages WHERE connection_id='gone'") == [(0,)]


def test_put_page_guard_rejects_a_disconnected_connection(ws):
    """解绑清库后迟到的写入不得复活旧连接的缓存行。"""
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.sync("repos")
    ws.client.delete(f"{BASE}/connection")
    assert repository.put_page(ws.db, ws.connection_id, "repos", sync.query_key("repos", None), 1,
                               verify_connection=True, items=[{"late": 1}]) is False
    assert rows(ws.db, "SELECT count(*) FROM github_cache_pages") == [(0,)]


def test_overview_reports_each_partition_independently(ws):
    track(ws, 1, "octocat/hello")
    ws.upstream.on("/notifications", ok([]))
    ws.upstream.on("/search/issues", ok({"incomplete_results": False, "items": []}))
    ws.upstream.on("/repos/octocat/hello/commits", ok([]))
    ws.upstream.on("/repos/octocat/hello/releases", failure(500))
    ws.upstream.on("/repos/octocat/hello/pulls", ok([]))

    result = ws.sync("overview")
    assert result["updated"] == ["notifications", "pulls", "issues", "activity:octocat/hello"]
    assert [item["resource"] for item in result["failed"]] == ["activity:octocat/hello"]
    assert result["next_allowed_at"] == sync.iso(NOW + 60)        # 失败分区最快可重试的时刻
    assert ws.client.get(f"{BASE}/notifications").json()["items"] == []
    assert rows(ws.db, "SELECT resource,error_code FROM github_cache_pages WHERE error_code IS NOT NULL") == [
        ("activity", "github_unavailable")]
