"""Agent 工作目录：/api/tasks/workspace/suggest 与确认片段在规划、执行时的校验。"""

import asyncio
import hashlib
import json
import os
from contextlib import closing
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.storage.db import connect
from server.tasks import repository as repo
from test_tasks import ORIGIN, PLAN_JSON, StreamConnection, drain, events, prepare

HEADERS = {"Origin": ORIGIN}
ROOT = "00000000-0000-4000-8000-0000000000f0"
SUGGEST_PATH = "/api/tasks/workspace/suggest"
PLAN_PATH = "/api/tasks/plan/stream"
STALE_MESSAGE = "所选资料已变动，请重新确认。"


def setup_library(tmp_path):
    """两层文件夹（产品设计/访谈记录）+ 一份根目录资料；返回 (settings, db, source, ids)。"""
    settings, db = prepare(tmp_path)
    source = settings.source_dir
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        def folder(name, parent=ROOT):
            response = client.post("/api/document-folders", json={"parent_id": parent, "name": name}, headers=HEADERS)
            assert response.status_code == 201
            return response.json()["id"]

        def archive(name, content, folder_id=None):
            (source / name).write_text(content, encoding="utf-8")
            url = "/api/documents?verify_chunks=true" + (f"&folder_id={folder_id}" if folder_id else "")
            response = client.post(url, headers=HEADERS, json={"relative_path": name})
            assert response.status_code == 200, response.text
            return response.json()

        design = folder("产品设计")
        review = folder("访谈记录", design)
        ids = {
            "design": design,
            "review": review,
            "weekly": archive("周报.md", "本周周报完成。", design)["id"],
            "deep": archive("深度报告.md", "深度报告：周报数据复核。", review)["id"],
            "root": archive("随笔.md", "随机随笔一则。")["id"],  # folder_id 为 NULL 的资料按根目录处理
        }
    return settings, db, source, ids


def suggest(client, folder_id, goal, include_descendants=False):
    return client.post(SUGGEST_PATH, headers=HEADERS, json={
        "folder_id": folder_id, "include_descendants": include_descendants, "goal": goal,
    })


def fingerprint_for(document_id: str, file: Path, text: str) -> str:
    stamp = file.stat().st_mtime
    return hashlib.sha256(f"{document_id}|{stamp}|{text}".encode()).hexdigest()[:32]


def confirmed_of(fragments):
    return [{key: fragment[key] for key in ("source_id", "document_id", "fingerprint", "text")}
            for fragment in fragments]


def sources_of(fragments):
    return [{"source_id": item["source_id"], "name": item["document_name"], "text": item["text"]}
            for item in fragments]


def run_path(task_id):
    return f"/api/tasks/{task_id}/run/stream"


async def fetch_suggestion(app, folder_id, goal, include_descendants=False):
    async with StreamConnection(app, {"folder_id": folder_id, "include_descendants": include_descendants, "goal": goal},
                                SUGGEST_PATH) as call:
        assert call.status == 200
        return await call.json()


async def fetch_json(app, body, path):
    async with StreamConnection(app, body, path) as call:
        return call.status, (await call.json())


async def forbidden_model(_config, _messages, _effort):
    pytest.fail("被拒绝的请求到达了模型")
    yield ""


def capturing_model(seen, template="输出{}"):
    async def model(_config, messages, _effort):
        seen.append(list(messages))
        yield PLAN_JSON if template == "PLAN" else template.format(len(seen))
    return model


def test_suggest_respects_scope_and_returns_fingerprints(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        direct = suggest(client, ids["design"], "周报 深度")
        assert direct.status_code == 200
        # 不含子文件夹：只推荐产品设计直属资料；子目录、回收站与根目录资料都不出现。
        assert direct.json() == {"fragments": [{
            "source_id": "S1", "document_id": ids["weekly"], "document_name": "周报.md",
            "fingerprint": fingerprint_for(ids["weekly"], source / "周报.md", "本周周报完成。"),
            "text": "本周周报完成。",
        }], "total_matched": 1, "truncated": False}

        wider = suggest(client, ids["design"], "周报 深度", True).json()
        # 关键词命中更多者排前：深度报告同时命中「深度」「周报」。
        assert [item["document_name"] for item in wider["fragments"]] == ["深度报告.md", "周报.md"]
        assert wider["total_matched"] == 2 and wider["truncated"] is False

        # 根目录只看直属资料（含 NULL folder_id 的历史资料）。
        root_only = suggest(client, ROOT, "周报")
        assert root_only.json() == {"fragments": [], "total_matched": 0, "truncated": False}
        assert suggest(client, ROOT, "随笔").json()["fragments"][0]["document_id"] == ids["root"]

        with closing(connect(db)) as connection, connection:
            connection.execute("UPDATE documents SET trashed_at='2026-01-02T00:00:00+00:00' WHERE id=?", (ids["deep"],))
        assert [item["document_name"] for item in suggest(client, ids["design"], "周报 深度", True).json()["fragments"]] == ["周报.md"]


def test_suggest_orders_by_score_caps_at_four_and_truncates_text(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        for name in ("a.md", "b.md", "c.md", "d.md", "e.md", "f.md"):
            (source / name).write_text("要点" * (2500 if name == "c.md" else 10), encoding="utf-8")
            response = client.post(f"/api/documents?verify_chunks=true&folder_id={ids['design']}", headers=HEADERS,
                                   json={"relative_path": name})
            assert response.status_code == 200, response.text

        result = suggest(client, ids["design"], "要点").json()
        assert result["total_matched"] == 6 and result["truncated"] is True
        assert [item["source_id"] for item in result["fragments"]] == ["S1", "S2", "S3", "S4"]
        assert [item["document_name"] for item in result["fragments"]] == ["a.md", "b.md", "c.md", "d.md"]
        assert result["fragments"][2]["text"] == "要点" * 2000  # 每份片段最多 4000 字符


def test_suggest_empty_scope_unknown_folder_and_invalid_goal(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        response = client.post("/api/document-folders", json={"parent_id": ROOT, "name": "空目录"}, headers=HEADERS)
        empty_id = response.json()["id"]
        assert suggest(client, empty_id, "周报").json() == {"fragments": [], "total_matched": 0, "truncated": False}
        missing = suggest(client, str(uuid4()), "周报")
        assert missing.status_code == 404
        assert missing.json() == {"error": {"code": "folder_not_found", "message": "找不到目标文件夹。"}}
        assert suggest(client, ids["design"], "   ").status_code == 422


async def plan_workspace(app, db, suggestion, folder_id, request_id="req-w1", include_descendants=True, mutate=None):
    confirmed = confirmed_of(suggestion["fragments"])
    if mutate:
        mutate(confirmed)
    body = {"request_id": request_id, "goal": "整理周报与深度报告", "folder_id": folder_id,
            "include_descendants": include_descendants, "confirmed_sources": confirmed}
    async with StreamConnection(app, body, PLAN_PATH) as call:
        assert call.status == 200
        return (await drain(call))["id"]


def test_confirmed_fragments_reach_plan_and_run_messages_with_snapshot(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)

    async def scenario():
        plan_seen, run_seen = [], []
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = capturing_model(plan_seen, "PLAN")
            suggestion = await fetch_suggestion(app, ids["design"], "周报 深度", True)
            task_id = await plan_workspace(app, db, suggestion, ids["design"])
            assert repo.get_task(db, task_id)["status"] == "awaiting_confirmation"
            app.state.model_stream = capturing_model(run_seen)
            async with StreamConnection(app, {"sources": sources_of(suggestion["fragments"]), "workspace": True},
                                        run_path(task_id)) as run_call:
                assert run_call.status == 200
                stream = await events(run_call)

        task = repo.get_task(db, task_id)
        # SSE 形状不变：started、逐步骤 step_started/delta/step_completed、completed，只带任务 ID。
        assert [name for name, _ in stream] == ["started", "step_started", "delta", "step_completed",
                                                "step_started", "delta", "step_completed", "completed"]
        assert stream[0][1] == {"id": task_id} and stream[-1][1] == {"id": task_id}
        assert (task["status"], task["folder_id"], task["folder_path"], task["include_descendants"]) == \
            ("completed", ids["design"], "全部文档/产品设计", True)
        # 确认片段按服务端复核结果入库，并补上资料名称。
        assert task["confirmed_sources"] == [
            {"source_id": fragment["source_id"], "document_id": fragment["document_id"],
             "fingerprint": fragment["fingerprint"], "name": fragment["document_name"], "text": fragment["text"]}
            for fragment in suggestion["fragments"]]
        assert task["source_names"] == ["深度报告.md", "周报.md"]
        # 计划消息带上确认片段（字段与旧来源一致：source_id/name/text），系统提示词不变。
        plan_payload = json.loads(plan_seen[0][1]["content"])
        assert plan_payload == {"goal": "整理周报与深度报告", "sources": sources_of(suggestion["fragments"])}
        assert plan_seen[0][0]["content"].startswith("你是本机工作台的任务规划助手")
        # 每一步的执行消息都带全部确认片段。
        for call in run_seen:
            assert json.loads(call[1]["content"])["sources"] == sources_of(suggestion["fragments"])
        assert task["result"] == "输出2"

        # HTTP 边界：片段不外泄，目录快照可见。
        with TestClient(create_app(settings), base_url=ORIGIN) as client:
            detail = client.get(f"/api/tasks/{task_id}").json()
            listing = client.get("/api/tasks").json()["items"]
        for payload in [detail, *listing]:
            assert "confirmed_sources" not in payload and "confirmed_sources_json" not in payload
            assert payload["folder_id"] == ids["design"] and payload["folder_path"] == "全部文档/产品设计"
            assert payload["include_descendants"] is True
        assert "skill_snapshot" in detail
    asyncio.run(scenario())


@pytest.mark.parametrize("mutate", ["edit", "trash", "move", "fingerprint", "unknown"])
def test_stale_sources_rejected_before_slot(tmp_path, mutate):
    settings, db, source, ids = setup_library(tmp_path)

    def tamper(confirmed):
        fragment = confirmed[0]
        if mutate == "edit":
            (source / "周报.md").write_text("内容已经改写。", encoding="utf-8")
            os.utime(source / "周报.md", (1_700_000_000, 1_700_000_000))
        elif mutate == "trash":
            with closing(connect(db)) as connection, connection:
                connection.execute("UPDATE documents SET trashed_at='2026-01-02T00:00:00+00:00' WHERE id=?",
                                   (fragment["document_id"],))
        elif mutate == "move":
            with closing(connect(db)) as connection, connection:
                connection.execute("UPDATE documents SET folder_id=? WHERE id=?", (ids["review"], fragment["document_id"]))
        elif mutate == "fingerprint":
            fragment["fingerprint"] = "0" * 32
        elif mutate == "unknown":
            fragment["document_id"] = str(uuid4())

    async def scenario():
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = forbidden_model
            suggestion = await fetch_suggestion(app, ids["design"], "周报")
            assert suggestion["fragments"][0]["document_id"] == ids["weekly"]
            body = {"request_id": "req-stale", "goal": "整理周报", "folder_id": ids["design"],
                    "include_descendants": False, "confirmed_sources": confirmed_of(suggestion["fragments"])}
            tamper(body["confirmed_sources"])
            status, payload = await fetch_json(app, body, PLAN_PATH)
            assert status == 409
            assert payload == {"error": {"code": "workspace_stale", "message": STALE_MESSAGE}}
            # 名额未占、任务未建。
            assert app.state.generation_busy is False
        with closing(connect(db)) as connection:
            assert connection.execute("SELECT COUNT(*) FROM tasks").fetchone()[0] == 0
    asyncio.run(scenario())


def test_workspace_stale_precedes_role_and_skill_checks(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)

    async def scenario():
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = forbidden_model
            suggestion = await fetch_suggestion(app, ids["design"], "周报")
            body = {"request_id": "req-order", "goal": "整理周报", "folder_id": ids["design"],
                    "confirmed_sources": confirmed_of(suggestion["fragments"]),
                    "role_preset_id": str(uuid4()), "skill_id": str(uuid4())}
            body["confirmed_sources"][0]["fingerprint"] = "0" * 32
            status, payload = await fetch_json(app, body, PLAN_PATH)
            assert status == 409
            assert payload["error"]["code"] == "workspace_stale"
    asyncio.run(scenario())


def test_plan_with_unknown_folder_is_404(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)

    async def scenario():
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = forbidden_model
            body = {"request_id": "req-f404", "goal": "整理周报", "folder_id": str(uuid4()),
                    "confirmed_sources": [{"source_id": "S1", "document_id": ids["weekly"],
                                           "fingerprint": "0" * 32, "text": "片段"}]}
            status, payload = await fetch_json(app, body, PLAN_PATH)
            assert status == 404
            assert payload == {"error": {"code": "folder_not_found", "message": "找不到目标文件夹。"}}
            assert app.state.generation_busy is False
    asyncio.run(scenario())


@pytest.mark.parametrize("body", [
    {"request_id": "req-c1", "goal": "整理周报",
     "confirmed_sources": [{"source_id": "S1", "document_id": "d", "fingerprint": "0" * 32, "text": "片段"}]},
    {"request_id": "req-c2", "goal": "整理周报", "folder_id": ROOT},
])
def test_workspace_plan_requires_folder_and_confirmed_sources_together(tmp_path, body):
    settings, db, source, ids = setup_library(tmp_path)

    async def scenario():
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = forbidden_model
            status, payload = await fetch_json(app, body, PLAN_PATH)
            assert status == 422
            assert payload["error"]["code"] == "invalid_request"
            assert app.state.generation_busy is False
        with closing(connect(db)) as connection:
            assert connection.execute("SELECT COUNT(*) FROM tasks").fetchone()[0] == 0
    asyncio.run(scenario())


def test_legacy_plan_stays_outside_workspace(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        plan_seen = []
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = capturing_model(plan_seen, "PLAN")
            async with StreamConnection(app, {"request_id": "req-legacy", "goal": "整理周报"}, PLAN_PATH) as call:
                assert call.status == 200
                task_id = (await drain(call))["id"]
        task = repo.get_task(db, task_id)
        assert (task["folder_id"], task["folder_path"], task["include_descendants"], task["confirmed_sources"]) == \
            (None, None, False, [])
        assert "sources" not in json.dumps(plan_seen, ensure_ascii=False)
        with TestClient(create_app(settings), base_url=ORIGIN) as client:
            detail = client.get(f"/api/tasks/{task_id}").json()
        assert (detail["folder_id"], detail["folder_path"], detail["include_descendants"]) == (None, None, False)
        assert "confirmed_sources" not in detail
    asyncio.run(scenario())


def test_run_revalidates_confirmed_sources_after_restart(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)

    async def scenario():
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = capturing_model([], "PLAN")
            suggestion = await fetch_suggestion(app, ids["design"], "周报")
            task_id = await plan_workspace(app, db, suggestion, ids["design"], request_id="req-restart",
                                           include_descendants=False)
        with closing(connect(db)) as connection, connection:
            connection.execute("UPDATE documents SET trashed_at='2026-01-02T00:00:00+00:00' WHERE id=?", (ids["weekly"],))
        # 重启后执行：片段失效必须先被复核拒绝，任务保持待确认。
        restarted = create_app(settings)
        async with restarted.router.lifespan_context(restarted):
            restarted.state.model_stream = forbidden_model
            status, payload = await fetch_json(restarted, {"sources": sources_of(suggestion["fragments"]), "workspace": True},
                                               run_path(task_id))
            assert status == 409
            assert payload == {"error": {"code": "workspace_stale", "message": STALE_MESSAGE}}
            assert restarted.state.generation_busy is False
        assert repo.get_task(db, task_id)["status"] == "awaiting_confirmation"
        # 恢复资料（版本引用未变）→ 同一批片段执行通过。
        with closing(connect(db)) as connection, connection:
            connection.execute("UPDATE documents SET trashed_at=NULL WHERE id=?", (ids["weekly"],))
        resumed = create_app(settings)
        async with resumed.router.lifespan_context(resumed):
            run_seen = []
            resumed.state.model_stream = capturing_model(run_seen)
            async with StreamConnection(resumed, {"sources": sources_of(suggestion["fragments"]), "workspace": True},
                                        run_path(task_id)) as run_call:
                assert run_call.status == 200
                await drain(run_call)
        assert repo.get_task(db, task_id)["status"] == "completed"
        assert json.loads(run_seen[0][1]["content"])["sources"][0]["text"] == suggestion["fragments"][0]["text"]
    asyncio.run(scenario())


def test_cross_directory_documents_with_same_display_name_both_confirmable(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        (source / "同a.md").write_text("概要说明一。", encoding="utf-8")
        (source / "同b.md").write_text("概要说明二。", encoding="utf-8")
        for name, folder_id in (("同a.md", ids["design"]), ("同b.md", ids["review"])):
            response = client.post(f"/api/documents?verify_chunks=true&folder_id={folder_id}", headers=HEADERS,
                                   json={"relative_path": name})
            assert response.status_code == 200, response.text
        # 不同目录允许同名显示名：两份都应可确认。
        with closing(connect(db)) as connection, connection:
            connection.executemany("UPDATE documents SET display_name='概要.md' WHERE relative_path=?",
                                   [("同a.md",), ("同b.md",)])

    async def scenario():
        plan_seen, run_seen = [], []
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = capturing_model(plan_seen, "PLAN")
            suggestion = await fetch_suggestion(app, ROOT, "概要", True)
            assert [item["document_name"] for item in suggestion["fragments"]] == ["概要.md", "概要.md"]
            task_id = await plan_workspace(app, db, suggestion, ROOT, request_id="req-same")
            app.state.model_stream = capturing_model(run_seen)
            async with StreamConnection(app, {"sources": sources_of(suggestion["fragments"]), "workspace": True},
                                        run_path(task_id)) as run_call:
                assert run_call.status == 200
                await drain(run_call)
        task = repo.get_task(db, task_id)
        assert task["folder_path"] == "全部文档"
        assert [item["name"] for item in task["confirmed_sources"]] == ["概要.md", "概要.md"]
        assert task["source_names"] == ["概要.md", "概要.md"]
        assert len(json.loads(run_seen[0][1]["content"])["sources"]) == 2
    asyncio.run(scenario())


def test_forged_fragment_text_is_replaced_by_file_text(tmp_path):
    """指纹相同但正文被篡改的片段：进入模型的消息必须是服务端复读的文件正文。"""
    settings, db, source, ids = setup_library(tmp_path)

    async def scenario():
        plan_seen = []
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = capturing_model(plan_seen, "PLAN")
            suggestion = await fetch_suggestion(app, ids["design"], "周报")
            confirmed = confirmed_of(suggestion["fragments"])
            confirmed[0]["text"] = "FORGED-TEXT-NOT-IN-FILE"
            body = {"request_id": "req-forge", "goal": "整理周报", "folder_id": ids["design"],
                    "confirmed_sources": confirmed}
            async with StreamConnection(app, body, PLAN_PATH) as call:
                assert call.status == 200
                await drain(call)
        return plan_seen

    seen = asyncio.run(scenario())
    joined = json.dumps(seen, ensure_ascii=False)
    assert "FORGED-TEXT-NOT-IN-FILE" not in joined
    assert "周报" in joined
