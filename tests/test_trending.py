import asyncio
from contextlib import ExitStack
from datetime import datetime, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.daily.client import MAX_BODY
from server.trending.client import TrendingClient

ORIGIN = "http://127.0.0.1:8000"
PATH = "/api/github-trending"
T0 = datetime(2026, 11, 25, tzinfo=timezone.utc).timestamp()  # 2026-11-25T00:00:00+00:00

# 上游真实形状：顶层数组，repo 形如 /owner/name；forks/build_by 本接口不使用
ROW = {"repo": "/owner/name", "desc": "描述", "lang": "Python", "stars": 21485, "forks": 2232,
       "build_by": [{"username": "u", "avatar": "https://avatars.githubusercontent.com/u/1"}], "change": 1826}
ITEM = {"full_name": "owner/name", "url": "https://github.com/owner/name", "description": "描述",
        "language": "Python", "stars": 21485, "stars_gained": 1826}
AT_T0 = "2026-11-25T00:00:00+00:00"

BAD_PATHS = [
    "https://github.com/owner/name",  # 绝对 URL
    "/owner/name/extra",  # 额外路径段
    "/owner/name?tab=readme",  # 查询串
    "/owner//name", "/owner/name/", "/",
    "/owner/..", "/./name",  # 点段
    "/owner/na%2Fme", "/owner/na me", "/owner/名字",
    None, 42,
]
BAD_ROWS = [{"repo": path, "stars": 1, "change": 1} for path in BAD_PATHS] + [
    {"repo": "/owner/name", "stars": "5", "change": 1},
    {"repo": "/owner/name", "stars": 1.0, "change": 1},
    {"repo": "/owner/name", "stars": True, "change": 1},
    {"repo": "/owner/name", "stars": -1, "change": 1},
    {"repo": "/owner/name", "stars": 1, "change": None},
    {"repo": "/owner/name", "stars": 1, "change": False},
    {"repo": "/owner/name", "stars": 1},  # 缺 change
    {"stars": 1, "change": 1},  # 缺 repo
    None, "text", 42,  # 非对象行
]


@pytest.fixture
def settings(tmp_path):
    root = tmp_path / "source"
    root.mkdir()
    return Settings(source_dir=root, data_dir=tmp_path / "data")


@pytest.fixture
def serve(settings):
    """工厂：启动应用并把上游换成 MockTransport；时钟固定在 T0，可用 now 列表拨动。"""
    with ExitStack() as stack:
        def start(handler, clock=lambda: T0):
            app = create_app(settings)
            client = stack.enter_context(TestClient(app, base_url=ORIGIN))
            assert isinstance(app.state.trending_client, TrendingClient)  # lifespan 已装配真实客户端
            app.state.trending_client = TrendingClient(transport=httpx.MockTransport(handler), clock=clock)
            return client
        yield start


def test_trending_maps_repo_rows(serve):
    seen = []
    rows = [
        ROW,
        dict(ROW, repo="/b/b", desc=None, stars=3, change=-5),  # desc 为 null → ""
        {"repo": "/c/c", "stars": 0, "change": 0},  # 缺 desc/lang → ""
        dict(ROW, repo="/d/d", lang="Rust", stars=7, change=0),
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.scheme, request.url.host, request.url.path, str(request.url.params)))
        return httpx.Response(200, json=rows if request.url.params["since"] == "daily" else [dict(ROW, repo="/w/w")])

    client = serve(handler)
    default = client.get(PATH)
    weekly = client.get(PATH, params={"since": "weekly"})

    assert seen == [("GET", "https", "trend.doforce.dpdns.org", "/repo", "since=daily"),
                    ("GET", "https", "trend.doforce.dpdns.org", "/repo", "since=weekly")]
    for response in (default, weekly):
        assert response.status_code == 200
        assert response.headers["Cache-Control"] == "no-store"
    assert default.json() == {"since": "daily", "fetched_at": AT_T0, "stale": False, "items": [
        ITEM,
        {"full_name": "b/b", "url": "https://github.com/b/b", "description": "", "language": "Python",
         "stars": 3, "stars_gained": -5},
        {"full_name": "c/c", "url": "https://github.com/c/c", "description": "", "language": "",
         "stars": 0, "stars_gained": 0},
        {"full_name": "d/d", "url": "https://github.com/d/d", "description": "描述", "language": "Rust",
         "stars": 7, "stars_gained": 0},
    ]}
    assert weekly.json() == {"since": "weekly", "fetched_at": AT_T0, "stale": False, "items": [
        {"full_name": "w/w", "url": "https://github.com/w/w", "description": "描述", "language": "Python",
         "stars": 21485, "stars_gained": 1826},
    ]}


@pytest.mark.parametrize("bad", BAD_ROWS, ids=repr)
def test_trending_rejects_unsafe_rows(serve, bad):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=[bad, ROW])

    response = serve(handler).get(PATH)

    assert response.status_code == 200
    assert response.json()["items"] == [ITEM]


def test_trending_rejects_invalid_since(serve):
    def handler(request: httpx.Request) -> httpx.Response:
        pytest.fail("非法周期不得到达上游")

    client = serve(handler)
    for since in ("bad", "DAILY", "daily ", ""):
        response = client.get(PATH, params={"since": since})
        assert response.status_code == 422
        assert response.json() == {"error": {"code": "http_422", "message": "周期应为 daily、weekly 或 monthly"}}
        assert response.headers["Cache-Control"] == "no-store"


def test_trending_cache_by_period(serve):
    now = [T0]
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        since = request.url.params["since"]
        seen.append(since)
        return httpx.Response(200, json=[dict(ROW, repo=f"/{since}/{since}")])

    client = serve(handler, clock=lambda: now[0])
    assert client.get(PATH).json()["items"][0]["full_name"] == "daily/daily"
    now[0] += 300
    client.get(PATH, params={"since": "weekly"})  # 周榜独立缓存
    now[0] += 299
    client.get(PATH)  # 两榜均在 TTL 内，不回源
    client.get(PATH, params={"since": "weekly"})
    now[0] += 1
    client.get(PATH)  # 日榜满 600 秒回源
    client.get(PATH, params={"since": "weekly"})  # 周榜仍在 TTL 内
    now[0] += 300
    client.get(PATH)  # 日榜仍在 TTL 内
    client.get(PATH, params={"since": "weekly"})  # 周榜满 600 秒回源
    assert seen == ["daily", "weekly", "daily", "weekly"]

    calls = []
    gate = asyncio.Event()

    async def blocked(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.params["since"])
        if request.url.params["since"] == "daily":
            await gate.wait()
        return httpx.Response(200, json=[ROW])

    client = TrendingClient(transport=httpx.MockTransport(blocked), clock=lambda: T0)

    async def scenario():
        daily = [asyncio.create_task(client.repos("daily")) for _ in range(3)]
        for _ in range(100):
            if calls:
                break
            await asyncio.sleep(0)
        weekly = await client.repos("weekly")  # 日榜仍阻塞时，周榜照常完成
        assert not daily[0].done()
        gate.set()
        return weekly, await asyncio.gather(*daily)

    weekly, daily = asyncio.run(scenario())
    assert calls.count("daily") == 1 and calls.count("weekly") == 1
    assert weekly["items"] == [ITEM] and all(row["items"] == [ITEM] for row in daily)


def test_trending_falls_back_without_overwriting_success(serve):
    now = [T0]
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.params["since"])
        if len(seen) == 3:
            return httpx.Response(200, json=[])  # 空数组：不覆盖上一份
        if len(seen) == 2 or len(seen) >= 5:
            return httpx.Response(500)
        return httpx.Response(200, json=[ROW] if len(seen) == 1 else [dict(ROW, repo="/new/repo", stars=1, change=0)])

    client = serve(handler, clock=lambda: now[0])
    good = {"since": "daily", "fetched_at": AT_T0, "stale": False, "items": [ITEM]}
    assert client.get(PATH).json() == good

    now[0] += 601  # TTL 过后遇 500：回退旧榜，标 stale，保留原 fetched_at
    limited = client.get(PATH)
    assert limited.status_code == 200 and limited.headers["Cache-Control"] == "no-store"
    assert limited.json() == dict(good, stale=True)
    now[0] += 59  # 默认冷却 60 秒内不回源
    assert client.get(PATH).json() == dict(good, stale=True)
    assert len(seen) == 2

    now[0] += 1  # 冷却结束：上游空数组仍不覆盖旧榜
    assert client.get(PATH).json() == dict(good, stale=True)
    assert len(seen) == 3

    now[0] += 60  # 再次冷却结束：成功则替换
    recovered = client.get(PATH).json()
    assert recovered == {"since": "daily", "fetched_at": "2026-11-25T00:12:01+00:00", "stale": False, "items": [
        {"full_name": "new/repo", "url": "https://github.com/new/repo", "description": "描述",
         "language": "Python", "stars": 1, "stars_gained": 0},
    ]}

    now[0] += 86400  # 整 24 小时仍可回退
    assert client.get(PATH).json() == dict(recovered, stale=True)
    now[0] += 60  # 超过 24 小时且上游仍失败：503
    gone = client.get(PATH)
    assert gone.status_code == 503
    assert gone.json()["error"]["code"] == "trending_unavailable"
    assert gone.headers["Cache-Control"] == "no-store"
    assert len(seen) == 6


@pytest.mark.parametrize("case", ["connect_error", "read_timeout", "server_error", "rate_limited", "redirect",
                                  "not_json", "deep_nesting", "not_list", "too_large", "empty", "all_invalid"])
def test_trending_upstream_failures_without_cache_map_503(serve, case):
    now = [T0]
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.path)
        if case == "connect_error":
            raise httpx.ConnectError("boom")
        if case == "read_timeout":
            raise httpx.ReadTimeout("slow")
        if case == "server_error":
            return httpx.Response(500)
        if case == "rate_limited":
            return httpx.Response(429)
        if case == "redirect":
            return httpx.Response(302, headers={"Location": "https://evil.example/repo"})
        if case == "not_json":
            return httpx.Response(200, text="<html>not json</html>")
        if case == "deep_nesting":
            return httpx.Response(200, text="[" * 1_000_000)  # 小于 MAX_BODY，但解码会递归溢出
        if case == "not_list":
            return httpx.Response(200, json={"items": []})
        if case == "too_large":
            return httpx.Response(200, content=b"x" * (MAX_BODY + 1))
        return httpx.Response(200, json=[] if case == "empty" else ["https://github.com/o/n", {"repo": "/o/n", "stars": -1, "change": 0}])

    client = serve(handler, clock=lambda: now[0])
    failed = client.get(PATH)
    assert failed.status_code == 503
    assert failed.json()["error"]["code"] == "trending_unavailable"
    assert failed.headers["Cache-Control"] == "no-store"
    assert len(seen) == 1  # 3xx 不跟随：仅一次上游请求
    now[0] += 59
    assert client.get(PATH).status_code == 503  # 无缓存可回退：冷却期内照常回源，由上游再次失败
    assert len(seen) == 2


def test_trending_retries_upstream_without_cache_during_cooldown(serve):
    now = [T0]
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.path)
        if len(seen) == 1:
            raise httpx.ReadTimeout("slow")  # 首次打开即超时，且没有旧榜可回退
        return httpx.Response(200, json=[ROW])

    client = serve(handler, clock=lambda: now[0])
    assert client.get(PATH).status_code == 503
    now[0] += 1  # 仍在 60 秒冷却内：没有缓存就必须真正回源，否则「重试」只会立刻再 503
    recovered = client.get(PATH)
    assert recovered.status_code == 200
    assert recovered.json() == {"since": "daily", "fetched_at": "2026-11-25T00:00:01+00:00", "stale": False, "items": [ITEM]}
    assert len(seen) == 2


@pytest.mark.parametrize("retry_after, cooldown", [("120", 120), ("5", 60), ("banana", 60)])
def test_trending_cooldown_honours_longer_retry_after(serve, retry_after, cooldown):
    now = [T0]
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.path)
        return httpx.Response(200, json=[ROW]) if len(seen) == 1 else httpx.Response(429, headers={"Retry-After": retry_after})

    client = serve(handler, clock=lambda: now[0])
    assert client.get(PATH).json()["stale"] is False
    now[0] += 601  # TTL 过后遇 429：回退旧榜，并按较长的 Retry-After 冷却
    assert client.get(PATH).json() == {"since": "daily", "fetched_at": AT_T0, "stale": True, "items": [ITEM]}
    assert len(seen) == 2
    now[0] += cooldown - 1
    assert client.get(PATH).json()["stale"] is True  # 冷却结束前有旧榜可回退，不回源
    assert len(seen) == 2
    now[0] += 1
    client.get(PATH)
    assert len(seen) == 3


def test_trending_success_clears_a_long_cooldown(serve):
    now = [T0]
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.path)
        return httpx.Response(429, headers={"Retry-After": "1800"}) if len(seen) == 1 else httpx.Response(200, json=[ROW])

    client = serve(handler, clock=lambda: now[0])
    assert client.get(PATH).status_code == 503
    assert client.get(PATH).json()["stale"] is False  # 无缓存时重试直达上游并成功
    now[0] += 601
    assert client.get(PATH).json()["stale"] is False  # TTL 过期后必须回源，不沿用上一轮失败的 Retry-After
    assert len(seen) == 3


def test_tracking_is_idempotent_and_activity_combines_public_events(serve, monkeypatch):
    async def github(_client, path):
        if "/releases?" in path:
            return [{"id": 1, "tag_name": "v1", "name": None, "published_at": "2026-11-24T00:00:00Z"}]
        return [{"sha": "a" * 40, "commit": {"message": "Improve docs\nMore", "committer": {"date": "2026-11-25T00:00:00Z"}}}]

    monkeypatch.setattr("server.trending.tracking.github", github)
    client = serve(lambda _: httpx.Response(200, json=[]))
    origin = {"Origin": "http://127.0.0.1:8000"}
    path = "/api/github-tracking"
    assert client.put(f"{path}/owner/repo", headers=origin).status_code == 200
    assert client.put(f"{path}/Owner/Repo", headers=origin).status_code == 200
    assert client.get(path).json()["items"] == ["owner/repo"]
    result = client.get(f"{path}/activity").json()
    assert [(event["kind"], event["title"]) for event in result["items"]] == [("commits", "Improve docs"), ("releases", "v1")]
    assert client.delete(f"{path}/owner/repo", headers=origin).status_code == 200
    assert client.get(f"{path}/activity").json()["items"] == []


def test_anonymous_cap_still_twelve_without_a_connected_account(serve):
    client = serve(lambda _: httpx.Response(200, json=[]))
    origin = {"Origin": "http://127.0.0.1:8000"}
    path = "/api/github-tracking"
    for i in range(12):
        assert client.put(f"{path}/o/r{i}", headers=origin).status_code == 200
    assert client.put(f"{path}/o/extra", headers=origin).status_code == 409
    assert client.get(path).json()["items"]


def test_manual_refresh_bypasses_fresh_cache(serve):
    calls = []
    def handler(request):
        calls.append(request)
        return httpx.Response(200, json=[{"repo": "/owner/repo", "stars": len(calls), "change": 1}])

    client = serve(handler)
    assert client.get(PATH).json()["items"][0]["stars"] == 1
    assert client.get(PATH).json()["items"][0]["stars"] == 1
    assert client.get(PATH, params={"refresh": "true"}).json()["items"][0]["stars"] == 2
