import asyncio
from datetime import date, datetime, timedelta, timezone
from email.utils import formatdate

import httpx
import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.daily.client import MAX_BODY, DailyClient, sanitize_url

ORIGIN = "http://127.0.0.1:8000"


@pytest.fixture
def settings(tmp_path):
    root = tmp_path / "source"
    root.mkdir()
    return Settings(source_dir=root, data_dir=tmp_path / "data")


def report_payload(date="2026-11-24", **overrides):
    payload = {
        "schemaVersion": 1,
        "report": {
            "date": date, "generatedAt": f"{date}T00:30:00+08:00",
            "windowStart": f"{date}T08:00:00+08:00", "windowEnd": f"{date}T08:00:00+08:00",
            "links": {"aihot": f"https://aihot.news/daily/{date}"},
            "attribution": {"name": "AIHOT", "url": f"https://aihot.news/daily/{date}"},
            "lead": {"title": "头条标题", "leadParagraph": "导语正文。"},
            "sections": [{"label": "模型发布/更新", "items": [{
                "id": "it1", "title": "条目标题", "summary": "条目摘要。",
                "source": {"id": "s1", "name": "公众号：示例"},
                "links": {"aihot": "https://aihot.news/items/it1", "original": "https://example.com/post"},
                "attribution": {"name": "AIHOT", "url": "https://aihot.news/items/it1"},
            }]}],
            "flashes": [{"title": "快讯标题", "source": {"name": "快讯来源"},
                         "links": {"aihot": None, "original": "https://example.com/flash"},
                         "publishedAt": f"{date}T01:00:00+08:00"}],
            "highlights": [{"title": "看点标题", "summary": "看点摘要。"}],
        },
    }
    payload["report"].update(overrides)
    return payload


def archive_payload():
    return {"schemaVersion": 1, "count": 1, "items": [{
        "date": "2026-11-24", "generatedAt": "2026-11-24T00:30:00+08:00",
        "leadTitle": "头条标题", "leadParagraph": "导语正文。",
        "links": {"aihot": "https://aihot.news/daily/2026-11-24"},
    }]}


def test_three_routes_pass_through_validated_payload(settings):
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((request.method, request.url.host, request.url.path, str(request.url.params)))
        body = archive_payload() if request.url.path == "/api/v1/dailies" else report_payload()
        return httpx.Response(200, json=body, headers={"ETag": 'W/"a"',
                                                       "Cache-Control": "max-age=60, must-revalidate"})

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler))
        latest = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})
        archive = client.get("/api/ai-daily/archive", headers={"Origin": ORIGIN})
        issue = client.get("/api/ai-daily/issues/2026-11-24", headers={"Origin": ORIGIN})

    assert [response.status_code for response in (latest, archive, issue)] == [200, 200, 200]
    assert seen == [
        ("GET", "aihot.news", "/api/v1/dailies/latest", ""),
        ("GET", "aihot.news", "/api/v1/dailies", "limit=30"),
        ("GET", "aihot.news", "/api/v1/dailies/2026-11-24", ""),
    ]
    for response in (latest, archive, issue):
        assert response.headers["Cache-Control"] == "no-store"
    assert latest.json() == report_payload()
    assert archive.json() == archive_payload()
    assert issue.json() == report_payload()


def test_only_aihot_host_is_requested(settings):
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "aihot.news"
        assert request.url.scheme == "https"
        return httpx.Response(200, json=report_payload())

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler))
        response = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})

    assert response.status_code == 200


def test_invalid_dates_are_rejected_locally(settings):
    def handler(request: httpx.Request) -> httpx.Response:
        pytest.fail("Invalid date reached upstream")

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler))
        for path in ("/api/ai-daily/issues/2026-13-40", "/api/ai-daily/issues/not-a-date",
                     "/api/ai-daily/issues/20261124", "/api/ai-daily/issues/2026-W47-1"):
            response = client.get(path, headers={"Origin": ORIGIN})
            assert response.status_code == 422
            assert response.json()["error"]["message"] == "日期格式应为 YYYY-MM-DD"


def test_missing_issue_maps_404(settings):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(404, json={"error": "not found"})

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler))
        response = client.get("/api/ai-daily/issues/2026-11-23", headers={"Origin": ORIGIN})

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "daily_not_found"
    assert response.headers["Cache-Control"] == "no-store"


def test_empty_day_report_is_valid(settings):
    payload = report_payload(lead=None, sections=[], flashes=[], highlights=[])

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=payload, headers={"ETag": 'W/"a"',
                                                          "Cache-Control": "max-age=60, must-revalidate"})

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler))
        response = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})

    assert response.status_code == 200
    assert response.json() == payload


@pytest.mark.parametrize("case", [
    "schema_version", "no_report", "no_links", "flash_no_published_at", "flash_no_original", "bad_json", "too_large", "redirect", "server_error",
])
def test_contract_violations_map_502(settings, case):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        payload = report_payload()
        if case == "schema_version":
            payload["schemaVersion"] = 2
            return httpx.Response(200, json=payload)
        if case == "no_report":
            del payload["report"]
            return httpx.Response(200, json=payload)
        if case == "no_links":
            del payload["report"]["links"]
            return httpx.Response(200, json=payload)
        if case == "flash_no_published_at":
            del payload["report"]["flashes"][0]["publishedAt"]
            return httpx.Response(200, json=payload)
        if case == "flash_no_original":
            payload["report"]["flashes"][0]["links"] = {}
            return httpx.Response(200, json=payload)
        if case == "bad_json":
            return httpx.Response(200, content=b"<html>not json</html>",
                                  headers={"Content-Type": "text/html"})
        if case == "too_large":
            return httpx.Response(200, content=b"x" * (MAX_BODY + 1))
        if case == "redirect":
            return httpx.Response(301, headers={"Location": "https://evil.example/daily"})
        return httpx.Response(500)

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler))
        response = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})

    assert response.status_code == 502
    assert response.json()["error"]["code"] == "daily_invalid"
    if case == "redirect":
        assert len(calls) == 1


@pytest.mark.parametrize("error", [httpx.ConnectError("boom"), httpx.ReadTimeout("slow")])
def test_upstream_connection_failures_map_503(settings, error):
    def handler(request: httpx.Request) -> httpx.Response:
        raise error

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler))
        response = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})

    assert response.status_code == 503
    assert response.json()["error"]["code"] == "daily_unavailable"


def test_unsafe_links_are_sanitized(settings):
    payload = report_payload()
    payload["report"]["sections"][0]["items"][0]["links"]["original"] = "javascript:alert(1)"
    payload["report"]["flashes"][0]["links"]["original"] = "ftp://x"

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=payload, headers={"ETag": 'W/"a"',
                                                          "Cache-Control": "max-age=60, must-revalidate"})

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler))
        response = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})

    assert response.status_code == 200
    body = response.json()
    item = body["report"]["sections"][0]["items"][0]
    assert item["links"]["original"] is None
    assert item["links"]["aihot"] == "https://aihot.news/items/it1"
    assert item["title"] == "条目标题" and item["summary"] == "条目摘要。"
    assert body["report"]["flashes"][0]["links"]["original"] is None


def test_unknown_optional_fields_pass_through(settings):
    payload = report_payload()
    payload["report"]["extraField"] = {"k": 1}
    payload["report"]["sections"][0]["items"][0]["extraField"] = {"k": 1}

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=payload, headers={"ETag": 'W/"a"',
                                                          "Cache-Control": "max-age=60, must-revalidate"})

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler))
        response = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})

    assert response.status_code == 200
    body = response.json()
    assert body["report"]["extraField"] == {"k": 1}
    assert body["report"]["sections"][0]["items"][0]["extraField"] == {"k": 1}


def test_sanitize_url_rejects_non_http():
    assert sanitize_url("javascript:alert(1)") is None
    assert sanitize_url("ftp://x") is None
    assert sanitize_url("//no-scheme") is None
    assert sanitize_url("https://aihot.news/daily") == "https://aihot.news/daily"


# --- Task 2: 缓存、撤稿重检、冷却与按需同步 ---


def ts(*args) -> float:
    return datetime(*args, tzinfo=timezone.utc).timestamp()


def test_cache_serves_fresh_without_upstream_call():
    now = [1_000_000.0]
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        return httpx.Response(200, json=report_payload(), headers={"ETag": 'W/"a"',
                                                                   "Cache-Control": "max-age=60, must-revalidate"})

    client = DailyClient(transport=httpx.MockTransport(handler), clock=lambda: now[0])

    async def scenario():
        first = await client.issue("2026-11-24")
        now[0] += 30
        return first, await client.issue("2026-11-24")

    first, second = asyncio.run(scenario())
    assert calls == ["/api/v1/dailies/2026-11-24"]
    assert first == second == report_payload()


def test_revalidate_pairs_304_with_same_url():
    now = [1_000_000.0]
    payload = report_payload()
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.url.path, request.headers.get("If-None-Match")))
        if len(calls) == 1:
            return httpx.Response(200, json=payload, headers={"ETag": 'W/"a"',
                                                              "Cache-Control": "max-age=60, must-revalidate"})
        return httpx.Response(304, headers={"ETag": 'W/"a"',
                                            "Cache-Control": "max-age=60, must-revalidate"})

    client = DailyClient(transport=httpx.MockTransport(handler), clock=lambda: now[0])

    async def scenario():
        first = await client.issue("2026-11-24")
        now[0] += 61
        second = await client.issue("2026-11-24")
        now[0] += 30
        third = await client.issue("2026-11-24")
        return first, second, third

    first, second, third = asyncio.run(scenario())
    assert calls == [("/api/v1/dailies/2026-11-24", None),
                     ("/api/v1/dailies/2026-11-24", 'W/"a"')]
    assert first == second == third == payload


def test_200_replaces_issue_and_withdrawn_link_disappears():
    now = [1_000_000.0]
    withdrawn = report_payload(sections=[{"label": "模型发布/更新", "items": []}])
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.headers.get("If-None-Match"))
        if len(calls) == 1:
            return httpx.Response(200, json=report_payload(), headers={"ETag": 'W/"a"',
                                                                       "Cache-Control": "max-age=60, must-revalidate"})
        return httpx.Response(200, json=withdrawn, headers={"ETag": 'W/"b"',
                                                            "Cache-Control": "max-age=60, must-revalidate"})

    client = DailyClient(transport=httpx.MockTransport(handler), clock=lambda: now[0])

    async def scenario():
        first = await client.issue("2026-11-24")
        now[0] += 61
        second = await client.issue("2026-11-24")
        now[0] += 61
        third = await client.issue("2026-11-24")
        return first, second, third

    first, second, third = asyncio.run(scenario())
    assert first == report_payload()
    assert second == third == withdrawn
    assert calls == [None, 'W/"a"', 'W/"b"']


def test_304_without_cached_body_is_invalid(settings):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(304, headers={"ETag": 'W/"x"',
                                            "Cache-Control": "max-age=60, must-revalidate"})

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler))
        response = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})

    assert response.status_code == 502
    assert response.json()["error"]["code"] == "daily_invalid"


def test_retry_after_seconds_and_http_date_cooldown(settings):
    # 用例一：Retry-After 为秒数，冷却 120 秒
    now = [1_000_000.0]
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if len(calls) == 1:
            return httpx.Response(429, headers={"Retry-After": "120"})
        return httpx.Response(200, json=report_payload(), headers={"ETag": 'W/"a"',
                                                                   "Cache-Control": "max-age=60, must-revalidate"})

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler), clock=lambda: now[0])
        limited = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})
        now[0] += 61
        during = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})
        assert limited.status_code == 503
        assert limited.headers["Retry-After"] == "120"
        assert limited.json()["error"]["code"] == "daily_rate_limited"
        assert during.status_code == 503  # +61 < 120：冷却期内不上游
        assert calls == ["/api/v1/dailies/latest"]
        now[0] += 60
        recovered = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})
        assert recovered.status_code == 200
        assert len(calls) == 2

    # 用例二：Retry-After 为 GMT HTTP 日期（clock+90s），冷却 90 秒
    now = [2_000_000.0]
    calls = []

    def dated_handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if len(calls) == 1:
            return httpx.Response(429, headers={"Retry-After": formatdate(now[0] + 90, usegmt=True)})
        return httpx.Response(200, json=report_payload(), headers={"ETag": 'W/"a"',
                                                                   "Cache-Control": "max-age=60, must-revalidate"})

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(dated_handler), clock=lambda: now[0])
        limited = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})
        now[0] += 61
        within = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})
        assert limited.status_code == 503
        assert limited.headers["Retry-After"] == "90"
        assert within.status_code == 503  # +61 < 90：HTTP 日期被解析，而非按默认 60
        assert calls == ["/api/v1/dailies/latest"]
        now[0] += 30
        recovered = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})
        assert recovered.status_code == 200
        assert len(calls) == 2


def test_invalid_retry_after_uses_default_cooldown(settings):
    now = [1_000_000.0]
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        if len(calls) == 1:
            return httpx.Response(429, headers={"Retry-After": "banana"})
        return httpx.Response(200, json=report_payload(), headers={"ETag": 'W/"a"',
                                                                   "Cache-Control": "max-age=60, must-revalidate"})

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.daily_client = DailyClient(transport=httpx.MockTransport(handler), clock=lambda: now[0])
        limited = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})
        now[0] += 59
        within = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})
        assert limited.status_code == 503
        assert within.status_code == 503  # 59 < 60：默认冷却生效
        assert calls == ["/api/v1/dailies/latest"]
        now[0] += 2
        recovered = client.get("/api/ai-daily/latest", headers={"Origin": ORIGIN})
        assert recovered.status_code == 200
        assert len(calls) == 2


def test_concurrent_requests_share_one_upstream_call():
    calls = []
    gate = asyncio.Event()

    async def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        await gate.wait()
        return httpx.Response(200, json=report_payload(), headers={"ETag": 'W/"a"',
                                                                   "Cache-Control": "max-age=60, must-revalidate"})

    client = DailyClient(transport=httpx.MockTransport(handler), clock=lambda: 1_000_000.0)

    async def scenario():
        tasks = [asyncio.create_task(client.latest()) for _ in range(2)]
        for _ in range(100):
            if calls:
                break
            await asyncio.sleep(0)
        gate.set()
        return await asyncio.gather(*tasks)

    first, second = asyncio.run(scenario())
    assert calls == ["/api/v1/dailies/latest"]
    assert first == second == report_payload()


def test_capacity_evicts_oldest_entry():
    now = [1_000_000.0]
    dates = [(date(2026, 1, 1) + timedelta(days=i)).isoformat() for i in range(33)]
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        day = request.url.path.rsplit("/", 1)[-1]
        calls.append((day, request.headers.get("If-None-Match")))
        return httpx.Response(200, json=report_payload(date=day),
                              headers={"ETag": f'W/"{day}"',
                                       "Cache-Control": "max-age=60, must-revalidate"})

    client = DailyClient(transport=httpx.MockTransport(handler), clock=lambda: now[0])

    async def scenario():
        for day in dates:
            await client.issue(day)
        now[0] += 61
        await client.issue(dates[1])  # 仍在缓存：携带 If-None-Match 重检
        await client.issue(dates[0])  # 最旧条目已被驱逐：重检为普通 GET

    asyncio.run(scenario())
    assert len(calls) == 35
    assert all(inm is None for _, inm in calls[:33])
    assert calls[33] == (dates[1], f'W/"{dates[1]}"')  # 次旧条目仍在缓存
    assert calls[34] == (dates[0], None)  # 第 1 个日期被驱逐：无 If-None-Match 可配对


def test_latest_rechecks_known_issue_before_publish_time():
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        return httpx.Response(200, json=report_payload(), headers={"ETag": 'W/"a"',
                                                                   "Cache-Control": "max-age=60, must-revalidate"})

    client = DailyClient(transport=httpx.MockTransport(handler), clock=lambda: ts(2026, 11, 24, 7, 0))

    async def scenario():
        await client.latest()
        client._cache.clear()
        await client.latest()

    asyncio.run(scenario())
    assert calls == ["/api/v1/dailies/latest", "/api/v1/dailies/2026-11-24"]


def test_latest_checks_new_issue_after_shanghai_publish():
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request.url.path)
        return httpx.Response(200, json=report_payload(), headers={"ETag": 'W/"a"',
                                                                   "Cache-Control": "max-age=60, must-revalidate"})

    client = DailyClient(transport=httpx.MockTransport(handler), clock=lambda: ts(2026, 11, 25, 0, 6))

    async def scenario():
        await client.latest()
        client._cache.clear()
        await client.latest()

    asyncio.run(scenario())
    assert calls == ["/api/v1/dailies/latest", "/api/v1/dailies/latest"]


def test_no_store_responses_are_not_cached():
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append((request.url.path, request.headers.get("If-None-Match")))
        return httpx.Response(200, json=report_payload(), headers={"Cache-Control": "no-store"})

    client = DailyClient(transport=httpx.MockTransport(handler), clock=lambda: ts(2026, 11, 25, 0, 6))

    async def scenario():
        await client.latest()
        await client.latest()

    asyncio.run(scenario())
    assert calls == [("/api/v1/dailies/latest", None), ("/api/v1/dailies/latest", None)]
