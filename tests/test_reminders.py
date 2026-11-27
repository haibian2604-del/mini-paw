from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings

ORIGIN = "http://127.0.0.1:8000"


@pytest.fixture
def reminder_workspace(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    settings = Settings(source_dir=source, data_dir=tmp_path / "data")
    with TestClient(create_app(settings), base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
        job = client.post("/api/jobs", json={"company": "Example", "title": "Developer"}).json()
        yield settings, client, job["id"]


def test_reminders_due_boundaries_and_offsets(reminder_workspace, monkeypatch):
    from server.careers import reminders
    _, client, job_id = reminder_workspace
    now = datetime(2026, 11, 23, 2, tzinfo=timezone.utc)
    monkeypatch.setattr(reminders, "utc_now", lambda: now)
    created = []
    for kind, date in (("interview", "2026-11-23T10:00:00+08:00"),
                       ("follow_up", "2026-11-23T01:59:59Z"),
                       ("interview", "2026-11-23T02:00:01Z")):
        response = client.post(f"/api/jobs/{job_id}/reminders", json={"kind": kind, "due_at": date})
        assert response.status_code == 200
        created.append(response.json())
    items = client.get("/api/reminders").json()["items"]
    assert [item["id"] for item in items] == [created[1]["id"], created[0]["id"], created[2]["id"]]
    assert [item["is_due"] for item in items] == [True, True, False]
    assert items[1]["due_at"].startswith("2026-11-23T02:00:00")
    assert all(item["company"] == "Example" and item["title"] == "Developer" for item in items)


def test_reminder_reschedule_repeat_complete_and_restart(reminder_workspace, monkeypatch):
    from server.careers import reminders
    settings, client, job_id = reminder_workspace
    clock = {"now": datetime(2026, 11, 23, 2, tzinfo=timezone.utc)}
    monkeypatch.setattr(reminders, "utc_now", lambda: clock["now"])
    reminder = client.post(f"/api/jobs/{job_id}/reminders", json={"kind": "follow_up", "due_at": "2026-11-23T02:00:00Z"}).json()
    path = "/api/reminders/" + reminder["id"]
    assert client.patch(path, json={"due_at": "2026-11-24T02:00:00Z"}).status_code == 200
    assert not client.get("/api/reminders").json()["items"][0]["is_due"]
    clock["now"] += timedelta(days=2)
    with TestClient(create_app(settings), base_url=ORIGIN, headers={"Origin": ORIGIN}) as reopened:
        assert reopened.get("/api/reminders").json()["items"][0]["is_due"]
        first = reopened.patch(path, json={"completed": True}).json()
        clock["now"] += timedelta(hours=1)
        second = reopened.patch(path, json={"completed": True}).json()
        assert second["completed_at"] == first["completed_at"]
        assert reopened.get("/api/reminders").json()["items"] == []
        assert reopened.patch(path, json={"due_at": "2026-11-28T02:00:00Z"}).status_code == 409


@pytest.mark.parametrize("body", [
    {"kind": "periodic", "due_at": "2026-11-23T10:00:00Z"},
    {"kind": "interview", "due_at": "2026-11-23T10:00:00"},
    {"kind": "interview", "due_at": "not-date"},
])
def test_invalid_reminder_input(reminder_workspace, body):
    _, client, job_id = reminder_workspace
    assert client.post(f"/api/jobs/{job_id}/reminders", json=body).status_code == 422
    assert client.get("/api/reminders").json()["items"] == []


def test_reminder_missing_resources(reminder_workspace):
    _, client, _ = reminder_workspace
    assert client.post("/api/jobs/missing/reminders", json={"kind": "interview", "due_at": "2026-11-23T10:00:00Z"}).status_code == 404
    assert client.patch("/api/reminders/missing", json={"completed": True}).status_code == 404


@pytest.mark.parametrize("time", [1795408800, "0001-01-01T00:00:00+14:00", "9999-12-31T23:59:59-14:00"])
def test_reminder_rejects_non_iso_or_utc_overflow(reminder_workspace, time):
    _, client, job_id = reminder_workspace
    assert client.post(f"/api/jobs/{job_id}/reminders", json={"kind": "interview", "due_at": time}).status_code == 422


def test_workspace_reminder_create_complete_and_delete(reminder_workspace):
    _, client, _ = reminder_workspace
    path = "/api/reminders"
    assert client.post(path, json={"title": " ", "due_at": "2026-11-27T15:00:00+08:00"}).status_code == 422
    response = client.post(path, json={"title": "  Research follow-up  ", "due_at": "2026-11-27T15:00:00+08:00"})
    assert response.status_code == 200
    reminder = response.json()
    assert reminder["title"] == "Research follow-up"
    assert client.get(path).json()["items"][0]["id"] == reminder["id"]
    item_path = f"{path}/{reminder['id']}"
    assert client.patch(item_path, json={"completed": True}).status_code == 200
    assert client.get(path).json()["items"] == []
    assert client.get(path, params={"include_completed": True}).json()["items"][0]["completed_at"]
    assert client.delete(item_path).status_code == 200
    assert client.get(path, params={"include_completed": True}).json()["items"] == []
