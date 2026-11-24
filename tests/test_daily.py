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


def ok_handler(payload_by_path):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=payload_by_path(request.url.path),
                              headers={"ETag": 'W/"a"', "Cache-Control": "max-age=60, must-revalidate"})
    return handler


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
    "schema_version", "no_report", "no_links", "bad_json", "too_large", "redirect", "server_error",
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
