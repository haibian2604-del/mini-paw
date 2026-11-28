import asyncio
import json

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from test_brief_stream import StreamConnection

ORIGIN = "http://127.0.0.1:8000"


@pytest.fixture
def suggestion_workspace(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    (source / "resume.md").write_text("ORIGINAL RESUME PRIVATE", encoding="utf-8")
    settings = Settings(source_dir=source, data_dir=tmp_path / "data", model_base_url="https://model.example/v1", model_id="test", model_api_key="secret")
    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
        document = client.post("/api/documents", json={"relative_path": "resume.md"}).json()
        version = client.post("/api/resume-versions", json={"label": "A", "document_id": document["id"]}).json()
        job = client.post("/api/jobs", json={"company": "Example", "title": "Developer", "description": "ORIGINAL JOB PRIVATE"}).json()
        yield app, client, {
            "resume_version_id": version["id"], "job_id": job["id"],
            "resume_excerpt": "APPROVED RESUME", "job_excerpt": "APPROVED JOB",
        }


def test_confirmed_suggestion_only_creates_version_after_save(suggestion_workspace):
    app, client, body = suggestion_workspace
    seen = []
    async def fake(settings, messages, effort):
        seen.extend(messages)
        yield "# Suggested resume"
    app.state.model_stream = fake
    response = client.post("/api/resume-suggestions/stream", json=body)
    assert response.status_code == 200 and "event: delta" in response.text
    events = [json.loads(line[6:]) for line in response.text.splitlines() if line.startswith("data: ")]
    result = events[-1]["result_markdown"]
    assert result == "# Suggested resume"
    content = json.dumps(seen)
    assert "APPROVED RESUME" in content and "APPROVED JOB" in content
    for forbidden in ("ORIGINAL RESUME PRIVATE", "ORIGINAL JOB PRIVATE", "resume.md", "secret"):
        assert forbidden not in content
    assert len(client.get("/api/resume-versions").json()["items"]) == 1
    assert client.get("/api/briefs").json()["items"] == []
    saved = client.post("/api/resume-versions", json={"label": "B", "parent_version_id": body["resume_version_id"], "markdown": result}).json()
    assert saved["parent_version_id"] == body["resume_version_id"]
    assert client.get(saved["file_url"]).text == result


def test_suggestion_cancel_and_shared_generation_slot(suggestion_workspace):
    app, _, body = suggestion_workspace
    async def scenario():
        closed = asyncio.Event()
        async def fake(*args):
            try:
                yield "Partial"
                await asyncio.Event().wait()
            finally:
                closed.set()
        app.state.model_stream = fake
        async with StreamConnection(app, body, "/api/resume-suggestions/stream") as suggestion:
            assert suggestion.status == 200
            assert (await suggestion.event())[0] == "started"
            assert await suggestion.event() == ("delta", {"text": "Partial"})
            async with StreamConnection(app, {"topic": "Topic", "sources": [{"source_id": "S1", "name": "resume.md", "text": "confirmed"}]}) as brief:
                assert brief.status == 409
            await suggestion.disconnect()
            assert closed.is_set()
        async with StreamConnection(app, body, "/api/resume-suggestions/stream") as retry:
            assert retry.status == 200
            await retry.event()
    asyncio.run(scenario())
    with TestClient(app, base_url=ORIGIN) as client:
        assert len(client.get("/api/resume-versions").json()["items"]) == 1


@pytest.mark.parametrize("mode,code", [("failed", "model_failed"), ("oversize", "output_too_large")])
def test_suggestion_failure_leaves_no_new_version(suggestion_workspace, mode, code):
    app, client, body = suggestion_workspace
    async def fake(*args):
        if mode == "failed":
            raise RuntimeError("hidden diagnostic")
        yield "x" * 32001
    app.state.model_stream = fake
    response = client.post("/api/resume-suggestions/stream", json=body)
    assert f'"code": "{code}"' in response.text
    assert len(client.get("/api/resume-versions").json()["items"]) == 1


def test_suggestion_validates_resources_and_inputs(suggestion_workspace):
    app, client, body = suggestion_workspace
    for change in ({"resume_excerpt": " "}, {"job_excerpt": "x" * 4001}):
        assert client.post("/api/resume-suggestions/stream", json=body | change).status_code == 422
    assert client.post("/api/resume-suggestions/stream", json=body | {"job_id": "missing"}).status_code == 404
    app.state.settings = app.state.settings.model_copy(update={"model_api_key": None})
    response = client.post("/api/resume-suggestions/stream", json=body)
    assert response.status_code == 503 and response.json()["error"]["code"] == "model_not_configured"
