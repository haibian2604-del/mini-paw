import asyncio
import json
import sqlite3
from contextlib import AsyncExitStack, closing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.chat import repository as chat_repo
from server.config import Settings
from server.storage.db import connect, migrate
from server.tasks import repository as repo
from server.tasks.repository import list_tasks
from server.tasks.role_presets import create_preset, delete_preset

ORIGIN = "http://127.0.0.1:8000"
PLAN_PATH = "/api/tasks/plan/stream"
PLAN_JSON = json.dumps([{"title": "提炼要点", "description": "从材料中归纳核心事实。"},
                        {"title": "整理行动清单", "description": "给出可执行的下一步。"}], ensure_ascii=False)
PLAN_BODY = {"request_id": "req-1", "goal": "把周报整理成行动清单"}
STEP = {"index": 1, "title": "标题", "description": "描述"}


def prepare(tmp_path):
    root = tmp_path / "source"; root.mkdir()
    (tmp_path / "data").mkdir()
    settings = Settings(source_dir=root, data_dir=tmp_path / "data",
                        model_base_url="https://model.example/v1", model_id="test-model", model_api_key="secret")
    db = settings.data_dir / "mini-paw.sqlite3"
    migrate(db)
    return settings, db


class StreamConnection:
    def __init__(self, app, body, path):
        self.app = app
        self.path = path
        self.body = body
        self.incoming = asyncio.Queue()
        self.outgoing = asyncio.Queue()
        self.pending = ""

    async def __aenter__(self):
        data = json.dumps(self.body).encode()
        await self.incoming.put({"type": "http.request", "body": data})
        scope = {
            "type": "http", "asgi": {"version": "3.0", "spec_version": "2.0"},
            "http_version": "1.1", "method": "POST", "scheme": "http", "path": self.path,
            "raw_path": self.path.encode(), "query_string": b"",
            "headers": [(b"host", b"127.0.0.1:8000"), (b"origin", ORIGIN.encode()),
                        (b"content-type", b"application/json")],
            "server": ("127.0.0.1", 8000), "client": ("127.0.0.1", 12345),
        }
        self.task = asyncio.create_task(self.app(scope, self.incoming.get, self.outgoing.put))
        response = await asyncio.wait_for(self.outgoing.get(), 2)
        assert response["type"] == "http.response.start"
        self.status = response["status"]
        return self

    async def event(self):
        while "\n\n" not in self.pending:
            message = await asyncio.wait_for(self.outgoing.get(), 2)
            self.pending += message.get("body", b"").decode()
        frame, self.pending = self.pending.split("\n\n", 1)
        lines = frame.splitlines()
        return lines[0].removeprefix("event: "), json.loads(lines[1].removeprefix("data: "))

    async def json(self):
        """读取被拒绝请求的 JSON 响应体。"""
        while True:
            message = await asyncio.wait_for(self.outgoing.get(), 2)
            self.pending += message.get("body", b"").decode()
            if not message.get("more_body", False):
                return json.loads(self.pending)

    async def disconnect(self):
        await self.incoming.put({"type": "http.disconnect"})
        await asyncio.wait_for(self.task, 2)

    async def __aexit__(self, *args):
        if not self.task.done():
            await self.disconnect()
        await self.task


async def drain(stream):
    event, data = await stream.event()
    while event != "completed":
        event, data = await stream.event()
    return data


def test_upgrade_from_v4_preserves_existing_data(tmp_path):
    path = tmp_path / "mini-paw.sqlite3"
    old = ("old", "topic", "completed", "[]", "test", "historic body", None, "2026-11-22", "2026-11-23")
    with sqlite3.connect(path) as connection:
        for name in ("001_briefs", "002_careers", "003_chat", "004_prompts"):
            connection.executescript(Path(f"server/storage/migrations/{name}.sql").read_text())
        connection.execute("PRAGMA user_version=4")
        connection.execute(
            "INSERT INTO brief_runs (id,topic,status,sources,model_id,result_markdown,error_code,created_at,finished_at) "
            "VALUES (?,?,?,?,?,?,?,?,?)", old,
        )
    migrate(path)
    migrate(path)  # 幂等
    with closing(connect(path)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 14
        assert tuple(connection.execute("SELECT * FROM brief_runs").fetchone()) == old
        tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert {"tasks", "task_steps"} <= tables


def test_plan_stream_persists_awaiting_task(tmp_path):
    settings, db = prepare(tmp_path)
    half = len(PLAN_JSON) // 2

    async def scenario():
        seen = []
        async def fake(config, messages):
            seen.append(list(messages))
            yield PLAN_JSON[:half]
            yield PLAN_JSON[half:]
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, PLAN_BODY, PLAN_PATH) as stream:
                assert stream.status == 200
                started, data = await stream.event()
                assert started == "started"
                assert await stream.event() == ("delta", {"text": PLAN_JSON[:half]})
                assert await stream.event() == ("delta", {"text": PLAN_JSON[half:]})
                assert await stream.event() == ("completed", {"id": data["id"]})
            task = repo.get_task(db, data["id"])
        assert len(seen) == 1
        assert [message["role"] for message in seen[0]] == ["system", "user"]
        assert seen[0][1] == {"role": "user", "content": PLAN_BODY["goal"]}
        assert "source" not in json.dumps(seen[0], ensure_ascii=False)
        assert "role_instructions" not in json.dumps(seen[0], ensure_ascii=False)
        assert task["status"] == "awaiting_confirmation"
        assert task["model_id"] == "test-model"
        assert [(step["step_index"], step["title"]) for step in task["steps"]] == [(1, "提炼要点"), (2, "整理行动清单")]
        assert task["steps"][1]["description"] == "给出可执行的下一步。"
        assert all(step["status"] == "pending" for step in task["steps"])
    asyncio.run(scenario())


def test_plan_ignores_fenced_json(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        async def fake(config, messages):
            yield f"```json\n{PLAN_JSON}\n```"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, PLAN_BODY, PLAN_PATH) as stream:
                assert stream.status == 200
                data = await drain(stream)
            task = repo.get_task(db, data["id"])
        assert task["status"] == "awaiting_confirmation"
        assert [step["title"] for step in task["steps"]] == ["提炼要点", "整理行动清单"]
    asyncio.run(scenario())


@pytest.mark.parametrize("output", [
    "[]",
    json.dumps([{"title": f"步骤{i}", "description": "描述"} for i in range(4)]),
    json.dumps([{"description": "缺标题"}]),
    json.dumps([{"title": "  ", "description": "描述"}]),
    json.dumps([{"title": "标题", "description": "描" * 2001}]),
    "not json",
    json.dumps({"steps": []}),
])
def test_plan_invalid_rejected(tmp_path, output):
    settings, db = prepare(tmp_path)

    async def scenario():
        async def fake(config, messages):
            yield output
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, PLAN_BODY, PLAN_PATH) as stream:
                assert stream.status == 200
                _, data = await stream.event()
                event, payload = await stream.event()
                while event != "error":
                    event, payload = await stream.event()
                assert payload["id"] == data["id"] and payload["code"] == "plan_invalid"
                task = repo.get_task(db, data["id"])
            assert task["status"] == "failed" and task["error_code"] == "plan_invalid"
            assert task["steps"] == []
            async with StreamConnection(app, PLAN_BODY | {"request_id": "req-2"}, PLAN_PATH) as retry:
                assert retry.status == 200
    asyncio.run(scenario())


def test_duplicate_request_id_returns_existing_task(tmp_path):
    settings, db = prepare(tmp_path)
    calls = []
    async def fake(config, messages):
        calls.append(messages)
        yield PLAN_JSON
    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.model_stream = fake
        first = client.post(PLAN_PATH, json=PLAN_BODY, headers={"Origin": ORIGIN})
        assert first.status_code == 200 and "event: completed" in first.text
        existing = repo.get_task_by_request(db, "req-1")
        assert existing["status"] == "awaiting_confirmation"
        second = client.post(PLAN_PATH, json=PLAN_BODY, headers={"Origin": ORIGIN})
        assert second.status_code == 409
        assert second.json()["error"]["code"] == "request_exists"
        assert second.json()["task_id"] == existing["id"]
        assert len(calls) == 1


@pytest.mark.parametrize("change, unconfigured, chat_busy, status, code", [
    ({"goal": " "}, False, False, 422, "invalid_request"),
    ({"goal": "x" * 4001}, False, False, 422, "invalid_request"),
    ({"model_profile_id": "missing"}, False, False, 422, "http_422"),
    ({"role_preset_id": ""}, False, False, 422, "invalid_request"),
    ({"role_preset_id": "r" * 65}, False, False, 422, "invalid_request"),
    ({}, True, False, 503, "model_not_configured"),
    ({}, False, True, 409, "generation_busy"),
])
def test_plan_preconditions(tmp_path, change, unconfigured, chat_busy, status, code):
    settings, db = prepare(tmp_path)
    if unconfigured:
        settings = settings.model_copy(update={"model_api_key": None})

    async def scenario():
        async def forbidden(*args):
            pytest.fail("Rejected request reached model")
            yield ""
        async def chatting(config, messages):
            yield "回答中"
            await asyncio.Event().wait()
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = chatting if chat_busy else forbidden
            async with AsyncExitStack() as stack:
                if chat_busy:
                    chat_path = f"/api/chat/sessions/{chat_repo.create_session(db)['id']}/stream"
                    chat = await stack.enter_async_context(
                        StreamConnection(app, {"request_id": "chat-1", "text": "你好"}, chat_path))
                    assert chat.status == 200
                    await chat.event()
                    assert await chat.event() == ("delta", {"text": "回答中"})
                stream = await stack.enter_async_context(StreamConnection(app, PLAN_BODY | change, PLAN_PATH))
                assert stream.status == status
                assert (await stream.json())["error"]["code"] == code
        assert list_tasks(db) == []
    asyncio.run(scenario())


def test_plan_stream_disconnect_marks_cancelled_and_releases_slot(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        closed = asyncio.Event()
        async def fake(config, messages):
            try:
                yield PLAN_JSON[:10]
                await asyncio.Event().wait()
            finally:
                closed.set()
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, PLAN_BODY, PLAN_PATH) as stream:
                assert stream.status == 200
                _, data = await stream.event()
                await stream.event()
                await stream.disconnect()
                assert closed.is_set()
                task = repo.get_task(db, data["id"])
            assert task["status"] == "cancelled" and task["steps"] == []
            async with StreamConnection(app, PLAN_BODY | {"request_id": "req-2"}, PLAN_PATH) as retry:
                assert retry.status == 200
                await retry.event()
    asyncio.run(scenario())


def test_unknown_task_is_404_and_list_excludes_steps(tmp_path):
    settings, db = prepare(tmp_path)
    created = {"task0": "2026-01-01", "task1": "2026-01-03", "task2": "2026-01-02"}
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        for task_id, timestamp in created.items():
            repo.create_task(db, task_id, f"req-{task_id}", "目标", "test-model")
            with closing(connect(db)) as connection, connection:
                connection.execute("UPDATE tasks SET created_at=? WHERE id=?", (timestamp, task_id))
        repo.save_plan(db, "task1", [STEP])
        assert client.get("/api/tasks/nope").status_code == 404
        items = client.get("/api/tasks").json()["items"]
        detail = client.get("/api/tasks/task1").json()
        assert detail["steps"][0]["title"] == STEP["title"]
    assert [item["id"] for item in items] == ["task1", "task2", "task0"]
    assert all("steps" not in item and item["role_name"] is None for item in items)
    assert detail["role_name"] is None and "role_instructions" not in detail


def test_startup_marks_interrupted(tmp_path):
    settings, db = prepare(tmp_path)
    for task_id in ("planning", "running", "review"):
        repo.create_task(db, task_id, f"req-{task_id}", "目标", "test-model")
    for task_id in ("running", "review"):
        repo.save_plan(db, task_id, [STEP])
    assert repo.start_run(db, "running", ["note.md"], "test-model") == "started"
    with TestClient(create_app(settings), base_url=ORIGIN):
        pass
    assert {task["id"]: (task["status"], task["error_code"]) for task in repo.list_tasks(db)} == {
        "planning": ("failed", "interrupted"), "running": ("failed", "interrupted"),
        "review": ("awaiting_confirmation", None),
    }
    running = repo.get_task(db, "running")
    assert [step["title"] for step in running["steps"]] == ["标题"] and running["source_names"] == ["note.md"]


RUN_SOURCE = {"source_id": "S1", "name": "private.md", "text": "CONFIRMED-SECRET 本周完成周报初稿。"}
RUN_BODY = {"sources": [RUN_SOURCE]}


def run_path(task_id):
    return f"/api/tasks/{task_id}/run/stream"


async def plan_model(config, messages):
    yield PLAN_JSON


async def planned(app, db, request_id, **extra):
    """走一次 plan 流（模型固定返回 PLAN_JSON），返回 awaiting_confirmation 任务 ID。"""
    app.state.model_stream = plan_model
    async with StreamConnection(app, PLAN_BODY | {"request_id": request_id} | extra, PLAN_PATH) as stream:
        assert stream.status == 200
        task_id = (await drain(stream))["id"]
    assert repo.get_task(db, task_id)["status"] == "awaiting_confirmation"
    return task_id


async def events(stream, last="completed"):
    """读取到（含）终止事件为止的全部 (event, data)。"""
    seen = []
    while (item := await stream.event())[0] != last:
        seen.append(item)
    return seen + [item]


def test_run_executes_steps_in_order_with_previous_outputs(tmp_path):
    settings, db = prepare(tmp_path)
    second = {"source_id": "S2", "name": "notes.md", "text": "会议纪要：下周一提交。"}

    async def scenario():
        seen = []
        async def running(config, messages):
            seen.append(messages)
            yield f"输出{len(seen)}"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1")
            app.state.model_stream = running
            async with StreamConnection(app, RUN_BODY | {"sources": [*RUN_BODY["sources"], second]}, run_path(task_id)) as run:
                assert run.status == 200
                stream = await events(run)
            task = repo.get_task(db, task_id)
        steps = task["steps"]
        assert [name for name, _ in stream] == [
            "started", "step_started", "delta", "step_completed", "step_started", "delta", "step_completed", "completed"]
        assert stream[0] == ("started", {"id": task_id})
        assert stream[1:4] == [("step_started", {"id": steps[0]["id"], "step_index": 1}), ("delta", {"text": "输出1"}),
                               ("step_completed", {"id": steps[0]["id"], "step_index": 1})]
        assert stream[4:7] == [("step_started", {"id": steps[1]["id"], "step_index": 2}), ("delta", {"text": "输出2"}),
                               ("step_completed", {"id": steps[1]["id"], "step_index": 2})]
        assert stream[7] == ("completed", {"id": task_id})
        assert (task["status"], task["result"]) == ("completed", "输出2")
        assert [(step["status"], step["output"]) for step in steps] == [("completed", "输出1"), ("completed", "输出2")]
        assert len(seen) == 2
        assert [[message["role"] for message in call] for call in seen] == [["system", "user"]] * 2
        assert all("不执行" in call[0]["content"] for call in seen)
        assert "完整交付" not in seen[0][0]["content"] and "完整交付" in seen[1][0]["content"]
        first, second_call = (json.loads(call[1]["content"]) for call in seen)
        assert first["goal"] == second_call["goal"] == PLAN_BODY["goal"]
        assert first["plan"] == second_call["plan"] == [{"index": 1, "title": "提炼要点"}, {"index": 2, "title": "整理行动清单"}]
        assert first["sources"] == second_call["sources"] == [*RUN_BODY["sources"], second]
        assert first["previous_outputs"] == []
        assert second_call["previous_outputs"] == [{"index": 1, "title": "提炼要点", "output": "输出1"}]
        assert first["step"] == {"index": 1, "title": "提炼要点", "description": "从材料中归纳核心事实。"}
        assert second_call["step"] == {"index": 2, "title": "整理行动清单", "description": "给出可执行的下一步。"}
        assert "role_instructions" not in json.dumps(seen, ensure_ascii=False)
    asyncio.run(scenario())


def test_sources_never_persisted(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        seen = []
        async def running(config, messages):
            seen.append(messages)
            yield "输出"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1")
            app.state.model_stream = running
            async with StreamConnection(app, RUN_BODY, run_path(task_id)) as run:
                assert run.status == 200
                await drain(run)
        assert len(seen) == 2 and all("CONFIRMED-SECRET" in call[1]["content"] for call in seen)
        with closing(connect(db)) as connection:
            for table in ("tasks", "task_steps"):
                rows = [tuple(row) for row in connection.execute(f"SELECT * FROM {table}")]
                assert "CONFIRMED-SECRET" not in json.dumps(rows)
            names = connection.execute("SELECT source_names_json FROM tasks").fetchone()[0]
        assert names == json.dumps(["private.md"], ensure_ascii=False)
    asyncio.run(scenario())


def test_step_failure_stops_remaining_steps(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        calls = []
        async def failing(config, messages):
            calls.append(messages)
            yield "半段"
            raise RuntimeError("model broke")
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1")
            app.state.model_stream = failing
            async with StreamConnection(app, RUN_BODY, run_path(task_id)) as run:
                assert run.status == 200
                stream = await events(run, "error")
            task = repo.get_task(db, task_id)
        assert [name for name, _ in stream] == ["started", "step_started", "delta", "error"]
        assert stream[3][1]["id"] == task_id and stream[3][1]["code"] == "model_failed"
        assert (task["status"], task["error_code"]) == ("failed", "model_failed")
        assert [(step["status"], step["output"]) for step in task["steps"]] == [("failed", None), ("pending", None)]
        assert len(calls) == 1
        async with StreamConnection(app, PLAN_BODY | {"request_id": "req-2"}, PLAN_PATH) as retry:
            assert retry.status == 200
    asyncio.run(scenario())


def test_run_starts_only_once_from_awaiting_confirmation(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        release, calls = asyncio.Event(), []
        async def running(config, messages):
            calls.append(messages)
            yield "输出"
            await release.wait()
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1")
            app.state.model_stream = running
            async with AsyncExitStack() as stack:
                run = await stack.enter_async_context(StreamConnection(app, RUN_BODY, run_path(task_id)))
                assert run.status == 200
                assert (await run.event())[0] == "started"
                assert (await run.event())[0] == "step_started"
                assert await run.event() == ("delta", {"text": "输出"})
                again = await stack.enter_async_context(StreamConnection(app, RUN_BODY, run_path(task_id)))
                assert again.status == 409
                assert (await again.json())["error"]["code"] == "task_not_awaiting_confirmation"
                assert len(calls) == 1
                release.set()
                await drain(run)
            assert repo.get_task(db, task_id)["status"] == "completed"
            async with StreamConnection(app, RUN_BODY, run_path(task_id)) as third:
                assert third.status == 409
                assert (await third.json())["error"]["code"] == "task_not_awaiting_confirmation"
        assert len(calls) == 2
    asyncio.run(scenario())


@pytest.mark.parametrize("change, unconfigured, task, before, status, code", [
    ({"sources": []}, False, "task", "awaiting_confirmation", 422, "invalid_request"),
    ({"sources": [RUN_SOURCE | {"source_id": f"S{n}", "name": f"{n}.md"} for n in range(1, 6)]},
     False, "task", "awaiting_confirmation", 422, "invalid_request"),
    ({"sources": [RUN_SOURCE | {"text": "  "}]}, False, "task", "awaiting_confirmation", 422, "invalid_request"),
    ({"sources": [RUN_SOURCE, RUN_SOURCE | {"name": "other.md"}]}, False, "task", "awaiting_confirmation", 422, "invalid_request"),
    ({}, True, "task", "awaiting_confirmation", 503, "model_not_configured"),
    ({}, False, "nope", None, 404, "http_404"),
    ({}, False, "planning", "planning", 409, "task_not_awaiting_confirmation"),
])
def test_run_preconditions(tmp_path, change, unconfigured, task, before, status, code):
    settings, db = prepare(tmp_path)

    async def scenario():
        async def forbidden(*args):
            pytest.fail("Rejected request reached model")
            yield ""
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1") if task == "task" else task
            if task == "planning":
                repo.create_task(db, task_id, "req-0", "目标", "test-model")  # 预置于启动之后，避免被 interrupt_running 标记
            if unconfigured:
                app.state.settings = app.state.settings.model_copy(update={"model_api_key": None})
            app.state.model_stream = forbidden
            async with StreamConnection(app, RUN_BODY | change, run_path(task_id)) as run:
                assert run.status == status
                assert (await run.json())["error"]["code"] == code
        if before:
            assert repo.get_task(db, task_id)["status"] == before
    asyncio.run(scenario())


def test_run_rejected_while_chat_generating(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        async def chatting(config, messages):
            yield "回答中"
            await asyncio.Event().wait()
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1")
            app.state.model_stream = chatting
            chat_path = f"/api/chat/sessions/{chat_repo.create_session(db)['id']}/stream"
            async with StreamConnection(app, {"request_id": "chat-1", "text": "你好"}, chat_path) as chat:
                assert chat.status == 200
                await chat.event()
                assert await chat.event() == ("delta", {"text": "回答中"})
                async with StreamConnection(app, RUN_BODY, run_path(task_id)) as run:
                    assert run.status == 409
                    assert (await run.json())["error"]["code"] == "generation_busy"
                assert repo.get_task(db, task_id)["status"] == "awaiting_confirmation"
    asyncio.run(scenario())


def test_disconnect_cancels_run_and_releases_slot(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        closed, calls = asyncio.Event(), []
        async def running(config, messages):
            calls.append(messages)
            if len(calls) == 1:
                yield "输出1"
                return
            try:
                yield "输出2的前半"
                await asyncio.Event().wait()
            finally:
                closed.set()
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1")
            app.state.model_stream = running
            async with StreamConnection(app, RUN_BODY, run_path(task_id)) as run:
                assert run.status == 200
                for name in ("started", "step_started", "delta", "step_completed", "step_started", "delta"):
                    assert (await run.event())[0] == name
                await run.disconnect()
                assert closed.is_set()
                task = repo.get_task(db, task_id)
            assert task["status"] == "cancelled"
            assert [(step["status"], step["output"]) for step in task["steps"]] == [("completed", "输出1"), ("failed", None)]
            async with StreamConnection(app, PLAN_BODY | {"request_id": "req-2"}, PLAN_PATH) as retry:
                assert retry.status == 200
    asyncio.run(scenario())


def test_startup_interrupts_running_task(tmp_path):
    settings, db = prepare(tmp_path)
    output = "保留的输出\n\n- 逐字"
    repo.create_task(db, "running", "req-1", "目标", "test-model")
    repo.save_plan(db, "running", [STEP, STEP | {"index": 2, "title": "第二步"}])
    assert repo.start_run(db, "running", ["note.md"], "test-model") == "started"
    repo.finish_step(db, repo.get_task(db, "running")["steps"][0]["id"], "completed", output=output)
    with TestClient(create_app(settings), base_url=ORIGIN):
        pass
    task = repo.get_task(db, "running")
    assert (task["status"], task["error_code"]) == ("failed", "interrupted")
    # 进行中的步骤与断开路径一致标为 failed，已完成步骤的输出逐字保留。
    assert [(step["status"], step["output"]) for step in task["steps"]] == [("completed", output), ("failed", None)]


def test_run_records_executing_model(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        seen = []
        async def running(config, messages):
            seen.append(config.model_id)
            yield "输出"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1")
            assert repo.get_task(db, task_id)["model_id"] == "test-model"
            app.state.settings = app.state.settings.model_copy(update={"model_id": "other-model"})  # 计划后默认模型被更换
            app.state.model_stream = running
            async with StreamConnection(app, RUN_BODY, run_path(task_id)) as run:
                assert run.status == 200
                await drain(run)
            assert repo.get_task(db, task_id)["model_id"] == "other-model"
        assert seen == ["other-model"] * 2
    asyncio.run(scenario())


def test_run_with_unknown_profile_is_422_and_task_untouched(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        async def forbidden(*args):
            pytest.fail("Rejected request reached model")
            yield ""
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1")
            before = repo.get_task(db, task_id)
            app.state.model_stream = forbidden
            async with StreamConnection(app, RUN_BODY | {"model_profile_id": "missing"}, run_path(task_id)) as run:
                assert run.status == 422
                assert (await run.json())["error"]["code"] == "http_422"
            assert repo.get_task(db, task_id) == before
        assert not app.state.generation_busy
    asyncio.run(scenario())


def test_saved_profile_plans_and_executes_with_its_model(tmp_path):
    settings, db = prepare(tmp_path)
    profile = {"base_url": "https://alternate.example/v1", "model_id": "alternate", "api_key": "alternate-key"}
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        assert client.post("/api/settings/models", json=profile, headers={"Origin": ORIGIN}).status_code == 200
        profile_id = client.get("/api/settings").json()["models"][0]["id"]

    async def scenario():
        seen = []
        async def running(config, messages):
            seen.append((config.model_id, config.model_base_url, config.model_api_key))
            yield "输出"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1", model_profile_id=profile_id)
            assert repo.get_task(db, task_id)["model_id"] == "alternate"
            app.state.model_stream = running
            async with StreamConnection(app, RUN_BODY | {"model_profile_id": profile_id}, run_path(task_id)) as run:
                assert run.status == 200
                await drain(run)
            task = repo.get_task(db, task_id)
        assert (task["status"], task["model_id"]) == ("completed", "alternate")
        assert seen == [("alternate", profile["base_url"], "alternate-key")] * 2
    asyncio.run(scenario())


def test_history_run_falls_back_to_the_recorded_profile(tmp_path):
    """历史打开的待确认任务不带档案也要按规划时选的档案执行。"""
    settings, db = prepare(tmp_path)
    profile = {"base_url": "https://alternate.example/v1", "model_id": "alternate", "api_key": "alternate-key"}
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        assert client.post("/api/settings/models", json=profile, headers={"Origin": ORIGIN}).status_code == 200
        profile_id = client.get("/api/settings").json()["models"][0]["id"]

    async def scenario():
        seen = []
        async def running(config, messages):
            seen.append(config.model_id)
            yield "输出"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1", model_profile_id=profile_id)
            assert repo.get_task(db, task_id)["model_profile_id"] == profile_id
            app.state.model_stream = running
            async with StreamConnection(app, RUN_BODY, run_path(task_id)) as run:
                assert run.status == 200
                await drain(run)
            assert repo.get_task(db, task_id)["model_id"] == "alternate"
        assert seen == ["alternate"] * 2
    asyncio.run(scenario())


ROLE = {"name": "求职顾问", "instructions": "比对岗位与简历，指出证据缺口并给出修改建议。"}
EDITED = ROLE | {"name": "简历教练", "instructions": "EDITED 先列出岗位要求，再比对简历。"}


def test_role_snapshot_reaches_plan_and_every_step_and_outlives_the_preset(tmp_path):
    """规划与每个执行步骤都收到任务行上同一份角色快照；预设被编辑、删除并重启后依然如此。"""
    settings, db = prepare(tmp_path)
    preset_id = create_preset(db, ROLE["name"], ROLE["instructions"])["id"]
    seen = []

    async def planning(config, messages):
        seen.append(messages)
        yield PLAN_JSON

    async def running(config, messages):
        seen.append(messages)
        yield f"输出{len(seen)}"

    async def plan(app):
        async with app.router.lifespan_context(app):
            app.state.model_stream = planning
            async with StreamConnection(app, PLAN_BODY | {"role_preset_id": preset_id}, PLAN_PATH) as stream:
                assert stream.status == 200
                return await events(stream)

    async def run(app, task_id):
        async with app.router.lifespan_context(app):
            app.state.model_stream = running
            async with StreamConnection(app, RUN_BODY, run_path(task_id)) as stream:
                assert stream.status == 200
                return await events(stream)

    planned_events = asyncio.run(plan(create_app(settings)))
    task_id = planned_events[-1][1]["id"]
    task = repo.get_task(db, task_id)
    assert (task["status"], task["role_name"], task["role_instructions"]) == (
        "awaiting_confirmation", ROLE["name"], ROLE["instructions"])
    with TestClient(create_app(settings), base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:  # 重启：编辑并删除预设
        item, detail = client.get("/api/tasks").json()["items"][0], client.get(f"/api/tasks/{task_id}").json()
        assert item["role_name"] == detail["role_name"] == ROLE["name"]
        assert "role_instructions" not in json.dumps([item, detail])
        assert client.put(f"/api/tasks/role-presets/{preset_id}", json=EDITED).status_code == 200
        assert client.delete(f"/api/tasks/role-presets/{preset_id}").status_code == 204
    run_events = asyncio.run(run(create_app(settings), task_id))  # 再次重启后执行待确认任务
    task = repo.get_task(db, task_id)
    assert (task["status"], task["role_name"]) == ("completed", ROLE["name"])
    assert [name for name, _ in run_events] == [
        "started", "step_started", "delta", "step_completed", "step_started", "delta", "step_completed", "completed"]
    assert "role" not in json.dumps(planned_events + run_events, ensure_ascii=False)
    plan_call, *step_calls = seen
    assert json.loads(plan_call[1]["content"]) == {"goal": PLAN_BODY["goal"], "role_instructions": ROLE["instructions"]}
    assert "CONFIRMED-SECRET" not in json.dumps(plan_call, ensure_ascii=False)
    payloads = [json.loads(call[1]["content"]) for call in step_calls]
    assert [payload["role_instructions"] for payload in payloads] == [ROLE["instructions"]] * 2
    assert [payload["step"]["index"] for payload in payloads] == [1, 2]
    assert all(payload["sources"] == [RUN_SOURCE] for payload in payloads)
    assert all("role_instructions" in call[0]["content"] for call in seen)
    assert "EDITED" not in json.dumps(seen, ensure_ascii=False)


def test_plan_with_deleted_role_is_404_before_slot_or_task(tmp_path):
    settings, db = prepare(tmp_path)
    preset_id = create_preset(db, ROLE["name"], ROLE["instructions"])["id"]
    delete_preset(db, preset_id)

    async def scenario():
        async def forbidden(*args):
            pytest.fail("Rejected request reached model")
            yield ""
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = forbidden
            async with StreamConnection(app, PLAN_BODY | {"role_preset_id": preset_id}, PLAN_PATH) as stream:
                assert stream.status == 404
                assert (await stream.json()) == {"error": {
                    "code": "role_preset_not_found", "message": "所选角色预设已不存在，请重新选择。"}}
            assert app.state.generation_busy is False
        assert list_tasks(db) == []
    asyncio.run(scenario())


def test_duplicate_request_is_found_before_the_role_lookup(tmp_path):
    """重复请求仍按 request_id 返回原任务：即使它用的角色已删除，也不该是 404。"""
    settings, db = prepare(tmp_path)
    preset_id = create_preset(db, ROLE["name"], ROLE["instructions"])["id"]

    async def scenario():
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            task_id = await planned(app, db, "req-1", role_preset_id=preset_id)
            delete_preset(db, preset_id)
            async with StreamConnection(app, PLAN_BODY | {"role_preset_id": preset_id}, PLAN_PATH) as again:
                assert again.status == 409
                return task_id, await again.json()
    task_id, body = asyncio.run(scenario())
    assert body["error"]["code"] == "request_exists" and body["task_id"] == task_id
    assert repo.get_task(db, task_id)["role_name"] == ROLE["name"]


def test_run_executes_only_reviewed_steps_and_can_save_deliverable(tmp_path):
    settings, db = prepare(tmp_path)
    received = []

    async def model(config, messages):
        received.append(json.loads(messages[1]["content"]))
        yield "# 交付物"

    with TestClient(create_app(settings), base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
        client.app.state.model_stream = plan_model
        assert client.post(PLAN_PATH, json=PLAN_BODY).status_code == 200
        task = repo.get_task_by_request(db, PLAN_BODY["request_id"])
        path = run_path(task["id"])
        choose = task["steps"][1]["id"]
        for invalid in ([], ["other-task"], [choose, choose]):
            assert client.post(path, json=RUN_BODY | {"step_ids": invalid}).status_code == 422
            assert repo.get_task(db, task["id"])["status"] == "awaiting_confirmation"
        client.app.state.model_stream = model
        edit = {"id": choose, "title": "核对验收结论", "description": "列出已核对的证据"}
        assert client.post(path, json=RUN_BODY | {"step_ids": [choose], "step_edits": [edit]}).status_code == 200
        assert received[0]["step"]["title"] == edit["title"]
        assert received[0]["step"]["description"] == edit["description"]
        assert [call["step"]["index"] for call in received] == [2]
        assert [step["id"] for step in repo.get_task(db, task["id"])["steps"]] == [choose]

        payload = {"kind": "task", "id": task["id"]}
        saved = client.post("/api/briefs/from-assistant", json=payload)
        assert saved.status_code == 200
        assert client.post("/api/briefs/from-assistant", json=payload).json() == saved.json()
        brief = client.get(f"/api/briefs/{saved.json()['id']}").json()
        assert brief["result_markdown"] == "# 交付物"
        assert brief["sources"] == [{"source_id": "S1", "name": RUN_BODY["sources"][0]["name"]}]
