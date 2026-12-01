"""文件变更确认与回收恢复：提议解析、待确认清单、幂等应用与恢复。"""

import asyncio
import json
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from uuid import uuid4

from fastapi.testclient import TestClient

from server.app import create_app
from server.storage.db import connect
from server.tasks import file_changes, repository as repo
from test_sources import write_pdf
from test_tasks import ORIGIN, PLAN_PATH, StreamConnection, drain, events, prepare
from test_workspace import (
    HEADERS, ROOT, capturing_model, fetch_suggestion, plan_workspace, run_path, setup_library, sources_of,
)


def changes_model(seen, payload):
    """执行模型：普通文本结尾可选携带文件变更块（JSON 里的大括号不能走 str.format）。"""
    async def model(_config, messages, _effort):
        seen.append(list(messages))
        text = "最终交付结果"
        if payload is not None:
            text = f"{text}\n```mini-paw-file-changes\n{json.dumps(payload, ensure_ascii=False)}\n```"
        yield text
    return model


def gather(db, ids, *keys):
    """旧行为里跨目录的任务改为一级范围：把所需资料挪进产品设计目录（ID 与引用不变）。"""
    with closing(connect(db)) as connection, connection:
        connection.executemany("UPDATE documents SET folder_id=? WHERE id=?",
                               [(ids["design"], ids[key]) for key in keys])


async def run_workspace(settings, db, ids, payload, folder="design", goal="周报 深度"):
    """规划一个一级目录工作目录任务并用携带变更块的模型跑完。"""
    app = create_app(settings)
    async with app.router.lifespan_context(app):
        app.state.model_stream = capturing_model([], "PLAN")
        scope = ids[folder]
        suggestion = await fetch_suggestion(app, scope, goal)
        assert suggestion["fragments"]
        task_id = await plan_workspace(app, db, suggestion, scope)
        seen = []
        app.state.model_stream = changes_model(seen, payload)
        async with StreamConnection(app, {"sources": sources_of(suggestion["fragments"]), "workspace": True},
                                    run_path(task_id)) as call:
            assert call.status == 200
            stream = await events(call)
    return task_id, seen, stream


def rows_of(db, task_id):
    with closing(connect(db)) as connection:
        return connection.execute(
            "SELECT * FROM task_file_changes WHERE task_id=? ORDER BY created_at,id", (task_id,)).fetchall()


def client_of(settings):
    return TestClient(create_app(settings), base_url=ORIGIN)


def test_run_records_pending_proposals_without_any_effects(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    payload = {"changes": [
        {"operation": "create_md", "file_name": "会议纪要.md", "content": "# 会议纪要", "reason": "记录结论"},
        {"operation": "modify_md", "document_id": ids["weekly"], "content": "本周周报完成。新增一段。", "reason": "补充内容"},
        {"operation": "trash", "document_id": ids["deep"], "reason": "不再需要"},
    ]}
    gather(db, ids, "weekly", "deep")
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload))
    assert [name for name, _ in stream][-1] == "completed"
    task = repo.get_task(db, task_id)
    assert task["status"] == "completed" and task["result"] == "最终交付结果"  # 变更块不进入可见正文
    # 只有最后一步的系统提示携带结构化变更约定。
    assert "mini-paw-file-changes" not in seen[0][0]["content"]
    assert "mini-paw-file-changes" in seen[-1][0]["content"]

    rows = rows_of(db, task_id)
    assert [(row["operation"], row["status"]) for row in rows] == [
        ("create_md", "pending"), ("modify_md", "pending"), ("trash", "pending")]
    assert rows[0]["file_name"] == "会议纪要.md" and rows[0]["document_id"] is None
    assert rows[1]["document_id"] == ids["weekly"] and rows[1]["file_name"] == "周报.md"
    assert rows[2]["document_id"] == ids["deep"] and rows[2]["base_fingerprint"]

    # 确认前保证：资料一行未动、版本表一行没有（候选文件允许预写）；回收目标不产生任何文件。
    with closing(connect(db)) as connection:
        assert connection.execute("SELECT COUNT(*) FROM document_versions").fetchone()[0] == 0
        assert connection.execute("SELECT active_version_id FROM documents WHERE id=?", (ids["weekly"],)).fetchone()[0] is None
        assert connection.execute("SELECT trashed_at FROM documents WHERE id=?", (ids["deep"],)).fetchone()[0] is None
    versions = settings.data_dir / "versions"
    assert (versions / f"pending/{rows[0]['id']}.md").read_text(encoding="utf-8") == "# 会议纪要"
    assert not (versions / ids["deep"]).exists()


def test_alias_proposals_resolve_and_prompt_names_source_ids(tmp_path):
    """真实模型只见过 S1 式资料编号：modify_md/trash 按编号提议必须生效，提示词须写明这一约定。"""
    settings, db, source, ids = setup_library(tmp_path)
    payload = {"changes": [
        {"operation": "modify_md", "document_id": "S2", "content": "本周周报完成。新增一段。", "reason": "补充内容"},
        {"operation": "trash", "document_id": "S1", "reason": "不再需要"},
    ]}
    gather(db, ids, "weekly", "deep")
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload))
    assert [name for name, _ in stream][-1] == "completed"
    # 最后一步提示词明确告知模型 document_id 填确认资料里的资料编号（source_id）。
    assert "资料编号" in seen[-1][0]["content"] and "source_id" in seen[-1][0]["content"]
    alias = {s["source_id"]: s["document_id"] for s in repo.get_task(db, task_id)["confirmed_sources"]}
    rows = rows_of(db, task_id)
    assert [(row["operation"], row["document_id"]) for row in rows] == [
        ("modify_md", alias["S2"]), ("trash", alias["S1"])]
    assert repo.get_task(db, task_id)["result"] == "最终交付结果"  # 编号提议不再被判无效


def test_ambiguous_alias_proposal_is_dropped_with_note(tmp_path):
    """别名歧义（同一编号指向多份资料）时提议按无效丢弃并注记。"""
    settings, db, source, ids = setup_library(tmp_path)
    sources = [
        {"source_id": "S1", "document_id": ids["weekly"], "name": "周报.md", "text": "本周周报完成。"},
        {"source_id": "S1", "document_id": ids["deep"], "name": "深度报告.md", "text": "深度报告：周报数据复核。"},
    ]
    final = ('正文\n```mini-paw-file-changes\n'
             '{"changes": [{"operation": "trash", "document_id": "S1", "reason": "r"}]}\n```')
    result = file_changes.record_proposals(db, settings.source_dir, settings.data_dir / "versions",
                                           {"id": "t-amb"}, sources, final)
    assert rows_of(db, "t-amb") == []
    assert result.endswith("已忽略 1 条无效的文件变更建议。")


def test_invalid_entries_dropped_with_note(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    payload = {"changes": [
        {"operation": "create_md", "file_name": "合格笔记.md", "content": "内容", "reason": "新建"},
        {"operation": "delete_all"},  # 未知操作类型
        {"operation": "modify_md", "document_id": str(uuid4()), "content": "越界资料"},  # 不在确认范围
        {"operation": "trash", "document_id": str(uuid4()), "reason": "越界资料"},
        {"operation": "create_md", "file_name": "../逃离.md", "content": "x"},  # 路径不安全
        {"operation": "create_md", "file_name": "子/名.md", "content": "x"},  # 含分隔符
        {"operation": "create_md", "file_name": ".隐藏.md", "content": "x"},  # 亮点开头
        {"operation": "create_md", "file_name": "无后缀", "content": "x"},  # 缺 .md
        {"operation": "modify_md", "document_id": ids["weekly"]},  # 缺正文
    ]}
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload))
    assert [name for name, _ in stream][-1] == "completed"
    assert [row["operation"] for row in rows_of(db, task_id)] == ["create_md"]
    task = repo.get_task(db, task_id)
    assert task["result"] == "最终交付结果\n\n已忽略 8 条无效的文件变更建议。"


def test_duplicate_create_names_dropped_with_note(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    payload = {"changes": [
        {"operation": "create_md", "file_name": "重复.md", "content": "# 第一份", "reason": "r"},
        {"operation": "create_md", "file_name": "重复.md", "content": "# 第二份", "reason": "r"},
    ]}
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload))
    rows = rows_of(db, task_id)
    # 同批同名新建只保留第一条，重复条目按无效计数注记。
    assert [row["file_name"] for row in rows] == ["重复.md"]
    assert (settings.data_dir / "versions" / f"pending/{rows[0]['id']}.md").read_text(encoding="utf-8") == "# 第一份"
    assert repo.get_task(db, task_id)["result"] == "最终交付结果\n\n已忽略 1 条无效的文件变更建议。"


def test_fragment_only_modify_converts_to_draft(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    (source / "长文.md").write_text("长" * 5000, encoding="utf-8")
    with client_of(settings) as client:
        archived = client.post(f"/api/documents?verify_chunks=true&folder_id={ids['design']}", headers=HEADERS,
                               json={"relative_path": "长文.md"})
        assert archived.status_code == 200
    payload = {"changes": [{"operation": "modify_md", "document_id": archived.json()["id"],
                            "content": "全新的完整正文", "reason": "改写"}]}
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload, goal="长文"))
    row = rows_of(db, task_id)[0]
    # 只确认了片段：修改自动转为新建修订草稿，并在原因中说明。
    assert (row["operation"], row["file_name"]) == ("create_md", "长文-修订草稿.md")
    assert "未确认完整正文" in row["reason"] and "改写" in row["reason"]


def test_apply_creates_modifies_and_trashes_with_unified_reading(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    payload = {"changes": [
        {"operation": "create_md", "file_name": "会议纪要.md", "content": "# 会议纪要", "reason": "记录结论"},
        {"operation": "modify_md", "document_id": ids["weekly"], "content": "本周周报完成。新增一段。", "reason": "补充内容"},
        {"operation": "trash", "document_id": ids["deep"], "reason": "不再需要"},
    ]}
    gather(db, ids, "weekly", "deep")
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload))
    rows = rows_of(db, task_id)
    change_ids = [row["id"] for row in rows]

    with client_of(settings) as client:
        listing = client.get(f"/api/tasks/{task_id}/file-changes", headers=HEADERS)
        assert listing.status_code == 200
        payload_items = listing.json()["items"]
        assert listing.json()["batch"] == {"pending": 3, "applied": 0}
        assert [item["id"] for item in payload_items] == change_ids
        modify = payload_items[1]
        assert modify["diff"]["before"] == "本周周报完成。" and modify["diff"]["after"] == "本周周报完成。新增一段。"
        assert not payload_items[0].get("diff") and not payload_items[2].get("diff")

        applied = client.post(f"/api/tasks/{task_id}/file-changes/apply", headers=HEADERS,
                              json={"idempotency_key": "idem-1", "change_ids": change_ids})
        assert applied.status_code == 200, applied.text
        result = applied.json()
        assert result["skipped"] == []
        assert [item["operation"] for item in result["applied"]] == ["create_md", "modify_md", "trash"]
        created_id = result["applied"][0]["document_id"]

        # 新建：版本文件落盘，目录切片经统一读取器读回创建内容。
        chunks = client.get(f"/api/documents/{created_id}/chunks", headers=HEADERS).json()
        assert chunks["items"][0]["text"] == "# 会议纪要"
        with closing(connect(db)) as connection:
            created = dict(connection.execute("SELECT * FROM documents WHERE id=?", (created_id,)).fetchone())
        assert created["folder_id"] == ids["design"] and created["display_name"] == "会议纪要.md"  # 任务目录
        assert created["active_version_id"] and created["trashed_at"] is None

        # 修改：写入版本行并切换活跃版本，目录经统一读取器读到新正文。
        chunks = client.get(f"/api/documents/{ids['weekly']}/chunks", headers=HEADERS).json()
        assert chunks["items"][0]["text"] == "本周周报完成。新增一段。"
        with closing(connect(db)) as connection:
            weekly = dict(connection.execute("SELECT * FROM documents WHERE id=?", (ids["weekly"],)).fetchone())
            version = dict(connection.execute("SELECT * FROM document_versions WHERE document_id=?",
                                              (ids["weekly"],)).fetchone())
        assert weekly["active_version_id"] == version["id"]
        assert (settings.data_dir / "versions" / version["storage_key"]).read_text(encoding="utf-8") == "本周周报完成。新增一段。"

        # 移入回收站：只标记，不产生版本行；Finder 原文件保留。
        with closing(connect(db)) as connection:
            deep = dict(connection.execute("SELECT * FROM documents WHERE id=?", (ids["deep"],)).fetchone())
            versions_of_deep = connection.execute(
                "SELECT COUNT(*) FROM document_versions WHERE document_id=?", (ids["deep"],)).fetchone()[0]
        assert deep["trashed_at"] is not None and versions_of_deep == 0
        assert (source / "深度报告.md").exists()

        rows = rows_of(db, task_id)
        assert [row["status"] for row in rows] == ["applied"] * 3
        assert all(row["idempotency_key"] == "idem-1" and row["applied_at"] for row in rows)
        assert client.get(f"/api/tasks/{task_id}/file-changes", headers=HEADERS).json()["batch"] == {"pending": 0, "applied": 3}

        # 统一读取器：推荐片段也反映活跃版本；旧资料保持原样。
        suggestion = client.post("/api/tasks/workspace/suggest", headers=HEADERS,
                                 json={"folder_id": ids["design"], "include_descendants": False, "goal": "周报"}).json()
        assert suggestion["fragments"][0]["text"] == "本周周报完成。新增一段。"
        legacy = client.get(f"/api/documents/{ids['root']}/chunks", headers=HEADERS).json()
        assert legacy["items"][0]["text"] == "随机随笔一则。"


def test_apply_rechecks_fingerprint_and_name_conflicts_per_change(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    payload = {"changes": [
        {"operation": "create_md", "file_name": "周报.md", "content": "同名新建", "reason": "冲突名"},  # 任务目录已有同名资料
        {"operation": "modify_md", "document_id": ids["weekly"], "content": "过期修改", "reason": "已过期"},
        {"operation": "trash", "document_id": ids["deep"], "reason": "仍然有效"},
    ]}
    gather(db, ids, "deep")
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload))
    rows = rows_of(db, task_id)
    # 执行结束后资料又被改动：修改提议的指纹复核失败，其余照常逐条应用。
    (source / "周报.md").write_text("用户在此期间改写了周报。", encoding="utf-8")
    os.utime(source / "周报.md", (1_700_000_000, 1_700_000_000))
    with client_of(settings) as client:
        applied = client.post(f"/api/tasks/{task_id}/file-changes/apply", headers=HEADERS,
                              json={"idempotency_key": "idem-2", "change_ids": [row["id"] for row in rows]})
        assert applied.status_code == 200
        result = applied.json()
        assert [item["operation"] for item in result["applied"]] == ["trash"]
        assert [item["reason"] for item in result["skipped"]] == ["目标文件夹已有同名资料。", "所选资料已变动，请重新确认。"]
        statuses = {row["id"]: row["status"] for row in rows_of(db, task_id)}
        assert statuses[rows[0]["id"]] == "pending" and statuses[rows[1]["id"]] == "pending"
        assert statuses[rows[2]["id"]] == "applied"
        with closing(connect(db)) as connection:
            weekly = connection.execute("SELECT active_version_id FROM documents WHERE id=?", (ids["weekly"],)).fetchone()[0]
        assert weekly is None


def test_apply_skips_create_when_candidate_file_missing(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    payload = {"changes": [
        {"operation": "create_md", "file_name": "丢失.md", "content": "# 丢失", "reason": "新建"},
        {"operation": "create_md", "file_name": "完好.md", "content": "# 完好", "reason": "新建"},
    ]}
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload))
    rows = {row["file_name"]: row for row in rows_of(db, task_id)}
    (settings.data_dir / "versions" / f"pending/{rows['丢失.md']['id']}.md").unlink()  # 候选文件被外部删除
    with client_of(settings) as client:
        applied = client.post(f"/api/tasks/{task_id}/file-changes/apply", headers=HEADERS,
                              json={"idempotency_key": "idem-missing",
                                    "change_ids": [row["id"] for row in rows.values()]})
        assert applied.status_code == 200, applied.text
        result = applied.json()
        # 缺失候选的条目跳过并注明原因，其余照常应用，不产生 500。
        assert result["skipped"] == [{"id": rows["丢失.md"]["id"], "reason": "候选版本文件缺失，请重新执行任务。"}]
        assert [item["file_name"] for item in result["applied"]] == ["完好.md"]
    statuses = {row["file_name"]: row["status"] for row in rows_of(db, task_id)}
    assert statuses == {"丢失.md": "pending", "完好.md": "applied"}


def test_concurrent_apply_creates_document_once(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    payload = {"changes": [{"operation": "create_md", "file_name": "并发.md", "content": "# 并发", "reason": "r"}]}
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload))
    change_id = rows_of(db, task_id)[0]["id"]
    task = repo.get_task(db, task_id)
    barrier = threading.Barrier(2, timeout=5)
    original_check = file_changes._check

    def racing_check(*args, **kwargs):
        barrier.wait()  # 两个请求都已读完 pending 行，同时进入应用阶段
        return original_check(*args, **kwargs)

    def worker():
        return file_changes.apply_changes(db, settings.source_dir, settings.data_dir / "versions",
                                          task, "idem-race", [change_id])

    file_changes._check = racing_check
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(worker) for _ in range(2)]  # 先提交两个再收结果，避免串行化
            results = [future.result() for future in futures]
    finally:
        file_changes._check = original_check
    # 事务内认领：并发同键请求只有一个产生效果，不会双建资料或版本行。
    with closing(connect(db)) as connection:
        documents = connection.execute("SELECT COUNT(*) FROM documents WHERE display_name='并发.md'").fetchone()[0]
        versions = connection.execute("SELECT COUNT(*) FROM document_versions").fetchone()[0]
        row = dict(connection.execute("SELECT * FROM task_file_changes WHERE id=?", (change_id,)).fetchone())
    assert documents == 1 and versions == 1
    assert row["status"] == "applied" and row["idempotency_key"] == "idem-race"
    assert sum(len(result["applied"]) for result in results) == 1  # 输家本轮不再报告已应用


def test_duplicate_idempotency_key_returns_original_result(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    payload = {"changes": [
        {"operation": "create_md", "file_name": "会议纪要.md", "content": "# 会议纪要", "reason": "记录结论"},
        {"operation": "modify_md", "document_id": ids["weekly"], "content": "本周周报完成。新增一段。", "reason": "补充内容"},
    ]}
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload))
    change_ids = [row["id"] for row in rows_of(db, task_id)]
    with client_of(settings) as client:
        first = client.post(f"/api/tasks/{task_id}/file-changes/apply", headers=HEADERS,
                            json={"idempotency_key": "idem-dup", "change_ids": change_ids}).json()
        second = client.post(f"/api/tasks/{task_id}/file-changes/apply", headers=HEADERS,
                             json={"idempotency_key": "idem-dup", "change_ids": change_ids})
        assert second.status_code == 200
        duplicate = second.json()
        assert duplicate["duplicate"] is True
        assert [item["id"] for item in duplicate["applied"]] == [item["id"] for item in first["applied"]]
        assert duplicate["skipped"] == []
        # 幂等重放不产生第二份版本行。
        with closing(connect(db)) as connection:
            count = connection.execute("SELECT COUNT(*) FROM document_versions").fetchone()[0]
        assert count == 2
        # 不属于本任务或已应用的变更 → 422。
        bad = client.post(f"/api/tasks/{task_id}/file-changes/apply", headers=HEADERS,
                          json={"idempotency_key": "idem-x", "change_ids": [str(uuid4())]})
        assert bad.status_code == 422


def test_duplicate_replay_keeps_created_document_id(tmp_path):
    """幂等重放返回与首次一致的 document_id：应用时须把新建解析出的 id 持久化到行内。"""
    settings, db, source, ids = setup_library(tmp_path)
    payload = {"changes": [
        {"operation": "create_md", "file_name": "会议纪要.md", "content": "# 会议纪要", "reason": "记录结论"},
    ]}
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload))
    change_ids = [row["id"] for row in rows_of(db, task_id)]
    with client_of(settings) as client:
        first = client.post(f"/api/tasks/{task_id}/file-changes/apply", headers=HEADERS,
                            json={"idempotency_key": "idem-replay", "change_ids": change_ids}).json()
        created = first["applied"][0]["document_id"]
        assert created
        assert rows_of(db, task_id)[0]["document_id"] == created
        replay = client.post(f"/api/tasks/{task_id}/file-changes/apply", headers=HEADERS,
                             json={"idempotency_key": "idem-replay", "change_ids": change_ids}).json()
        assert replay["duplicate"] is True
        assert [item["document_id"] for item in replay["applied"]] == [created]


def test_legacy_task_keeps_result_and_writes_no_rows(tmp_path):
    settings, db = prepare(tmp_path)
    app = create_app(settings)
    payload = {"changes": [{"operation": "create_md", "file_name": "野文件.md", "content": "x", "reason": "r"}]}

    async def scenario():
        async with app.router.lifespan_context(app):
            app.state.model_stream = capturing_model([], "PLAN")
            async with StreamConnection(app, {"request_id": "req-legacy", "goal": "纯文本任务"}, PLAN_PATH) as call:
                task_id = (await drain(call))["id"]
            seen = []
            app.state.model_stream = changes_model(seen, payload)
            async with StreamConnection(app, {"sources": [{"source_id": "S1", "name": "a.md", "text": "片段"}]},
                                        run_path(task_id)) as call:
                assert call.status == 200
                await drain(call)
            return task_id, seen

    task_id, seen = asyncio.run(scenario())
    task = repo.get_task(db, task_id)
    # 历史无目录任务不解析变更块，结果原样保留。
    assert "mini-paw-file-changes" in task["result"]
    assert all("mini-paw-file-changes" not in messages[0]["content"] for messages in seen)
    assert rows_of(db, task_id) == []


def test_cancelled_run_leaves_no_changes(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)

    async def scenario():
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = capturing_model([], "PLAN")
            suggestion = await fetch_suggestion(app, ids["design"], "周报")
            task_id = await plan_workspace(app, db, suggestion, ids["design"])

            async def slow_model(_config, _messages, _effort):
                yield "部分输出"
            app.state.model_stream = slow_model
            async with StreamConnection(app, {"sources": sources_of(suggestion["fragments"]), "workspace": True},
                                        run_path(task_id)) as call:
                assert (await call.event())[0] == "started"
                await call.disconnect()
            return task_id

    task_id = asyncio.run(scenario())
    assert repo.get_task(db, task_id)["status"] == "cancelled"
    assert rows_of(db, task_id) == []
    # 从不应用（放弃）也必须让资料保持原状。
    with closing(connect(db)) as connection:
        weekly = connection.execute("SELECT active_version_id, trashed_at FROM documents WHERE id=?", (ids["weekly"],)).fetchone()
    assert tuple(weekly) == (None, None)


def test_restore_keeps_id_versions_and_resolves_conflicts(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    payload = {"changes": [
        {"operation": "modify_md", "document_id": ids["weekly"], "content": "周报第二版", "reason": "更新"},
        {"operation": "trash", "document_id": ids["weekly"], "reason": "清理"},
    ]}
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload))
    change_ids = [row["id"] for row in rows_of(db, task_id)]
    with client_of(settings) as client:
        applied = client.post(f"/api/tasks/{task_id}/file-changes/apply", headers=HEADERS,
                              json={"idempotency_key": "idem-restore", "change_ids": change_ids})
        assert applied.status_code == 200 and applied.json()["skipped"] == []

        trashed = client.get(f"/api/documents?trash=1&folder_id={ids['design']}", headers=HEADERS).json()["items"]
        assert [item["id"] for item in trashed] == [ids["weekly"]]
        assert client.get("/api/documents", headers=HEADERS).json()["items"] == [] or all(
            item["id"] != ids["weekly"] for item in client.get("/api/documents", headers=HEADERS).json()["items"])

        # 恢复保留原 ID 与版本：恢复后切片仍读到应用管理的第二版。
        restored = client.post(f"/api/documents/{ids['weekly']}/restore", headers=HEADERS, json={})
        assert restored.status_code == 200
        assert restored.json()["id"] == ids["weekly"]
        assert client.get(f"/api/documents/{ids['weekly']}/chunks", headers=HEADERS).json()["items"][0]["text"] == "周报第二版"

        # 再次进入回收站后重名冲突：同名资料存在时返回 409，可改名称或目录恢复。
        with closing(connect(db)) as connection, connection:
            connection.execute("UPDATE documents SET trashed_at='2026-01-02T00:00:00+00:00' WHERE id=?", (ids["weekly"],))
            connection.execute(
                "INSERT INTO documents (id,relative_path,tags,folder_id,display_name) VALUES (?,?,?,?,?)",
                (str(uuid4()), "替身文件.md", "[]", ids["design"], "周报.md"))
        conflict = client.post(f"/api/documents/{ids['weekly']}/restore", headers=HEADERS, json={})
        assert conflict.status_code == 409
        assert conflict.json()["error"]["code"] == "display_name_conflict"
        assert conflict.json()["error"]["message"] == "目标文件夹已有同名资料。"
        renamed = client.post(f"/api/documents/{ids['weekly']}/restore", headers=HEADERS,
                              json={"display_name": "周报恢复.md"})
        assert renamed.status_code == 200 and renamed.json()["display_name"] == "周报恢复.md"
        assert client.get(f"/api/tasks/{task_id}/file-changes", headers=HEADERS).json()["batch"] == {"pending": 0, "applied": 2}

        # 换目录恢复：根目录无重名，直接成功。
        with closing(connect(db)) as connection, connection:
            connection.execute("UPDATE documents SET trashed_at='2026-01-03T00:00:00+00:00' WHERE id=?", (ids["weekly"],))
        to_root = client.post(f"/api/documents/{ids['weekly']}/restore", headers=HEADERS,
                              json={"folder_id": "00000000-0000-4000-8000-0000000000f0"})
        assert to_root.status_code == 200 and to_root.json()["folder_id"] == "00000000-0000-4000-8000-0000000000f0"
        missing = client.post(f"/api/documents/{str(uuid4())}/restore", headers=HEADERS, json={})
        assert missing.status_code == 404
        live = client.post(f"/api/documents/{ids['deep']}/restore", headers=HEADERS, json={})
        assert live.status_code == 409


def test_pdf_supports_trash_only(tmp_path):
    settings, db, source, ids = setup_library(tmp_path)
    write_pdf(source / "报告.pdf", text=True)
    with client_of(settings) as client:
        archived = client.post(f"/api/documents?verify_chunks=true&folder_id={ids['design']}", headers=HEADERS,
                               json={"relative_path": "报告.pdf"})
        assert archived.status_code == 200
    pdf_id = archived.json()["id"]
    payload = {"changes": [
        {"operation": "modify_md", "document_id": pdf_id, "content": "改写 PDF", "reason": "不允许"},
        {"operation": "trash", "document_id": pdf_id, "reason": "归档回收"},
    ]}
    task_id, seen, stream = asyncio.run(run_workspace(settings, db, ids, payload, goal="报告"))
    rows = rows_of(db, task_id)
    # 修改 PDF 的建议被丢弃并注明；回收建议保留。
    assert [row["operation"] for row in rows] == ["trash"]
    task = repo.get_task(db, task_id)
    assert "已忽略 1 条无效的文件变更建议。" in task["result"]
    with client_of(settings) as client:
        applied = client.post(f"/api/tasks/{task_id}/file-changes/apply", headers=HEADERS,
                              json={"idempotency_key": "idem-pdf", "change_ids": [rows[0]["id"]]})
        assert applied.status_code == 200 and applied.json()["skipped"] == []
        with closing(connect(db)) as connection:
            pdf = dict(connection.execute("SELECT * FROM documents WHERE id=?", (pdf_id,)).fetchone())
        assert pdf["trashed_at"] is not None and pdf["active_version_id"] is None
        assert (source / "报告.pdf").exists()
