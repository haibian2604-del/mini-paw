import sqlite3
import uuid
from contextlib import closing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.storage.db import connect, migrate
from server.tasks import repository as repo

ORIGIN = "http://127.0.0.1:8000"
BASE = "/api/tasks/role-presets"
PRESET = {"name": "求职顾问", "instructions": "比对岗位与简历，指出证据缺口并给出修改建议。"}
CONFLICT = {"error": {"code": "role_preset_exists", "message": "角色名称已存在。"}}
INVALID = {"error": {"code": "invalid_request", "message": "请求参数不合法"}}


def prepare(tmp_path):
    (tmp_path / "source").mkdir()
    (tmp_path / "data").mkdir()
    settings = Settings(source_dir=tmp_path / "source", data_dir=tmp_path / "data")
    return settings, settings.data_dir / "mini-paw.sqlite3"


def client_for(settings):
    return TestClient(create_app(settings), base_url=ORIGIN, headers={"Origin": ORIGIN})


def stored(db):
    with closing(connect(db)) as connection:
        return [tuple(row) for row in connection.execute(
            "SELECT id,name,instructions,created_at,updated_at FROM task_role_presets WHERE id NOT LIKE '00000000-%' ORDER BY rowid")]


def test_list_route_is_not_swallowed_by_task_detail(tmp_path):
    """静态路径必须先于 GET /{task_id} 注册，否则被当成任务 ID 返回「找不到该任务」。"""
    settings, db = prepare(tmp_path)
    migrate(db)
    repo.create_task(db, "task-1", "req-1", "目标", "test-model")
    with client_for(settings) as client:
        listed = client.get(BASE)
        assert listed.status_code == 200
        assert {item["tag"] for item in listed.json()["items"]} == {"架构分析", "求职辅导", "文档验收", "知识专栏"}
        assert client.get("/api/tasks/task-1").json()["id"] == "task-1"
        assert client.get("/api/tasks/nope").status_code == 404


def test_create_returns_full_preset_and_survives_restart(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        created = client.post(BASE, json={"name": "  求职顾问  ", "instructions": "  比对岗位与简历。  "})
        assert created.status_code == 201
        preset = created.json()
        assert set(preset) == {"id", "name", "instructions", "created_at", "updated_at", "tag", "icon", "isDefault", "boundary", "skill_ids"}
        uuid.UUID(preset["id"])
        assert (preset["name"], preset["instructions"]) == ("求职顾问", "比对岗位与简历。")
        assert preset["created_at"] == preset["updated_at"]
        assert preset in client.get(BASE).json()["items"]
    with client_for(settings) as client:  # 重启后回读
        assert preset in client.get(BASE).json()["items"]
    assert stored(db) == [tuple(preset[key] for key in ("id", "name", "instructions", "created_at", "updated_at"))]


def test_rename_and_delete(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        preset = client.post(BASE, json=PRESET).json()
        path = f"{BASE}/{preset['id']}"
        kept = client.put(path, json=PRESET | {"name": " 求职顾问 ", "instructions": "新指令"})
        assert kept.status_code == 200  # 保留原名不算重名
        assert (kept.json()["name"], kept.json()["instructions"]) == ("求职顾问", "新指令")
        renamed = client.put(path, json=PRESET | {"name": " 简历教练 "})
        assert renamed.status_code == 200
        assert renamed.json() | {"updated_at": preset["updated_at"]} == preset | {"name": "简历教练"}
        assert renamed.json()["updated_at"] >= preset["updated_at"]
        deleted = client.delete(path)
        assert deleted.status_code == 204 and deleted.content == b""
        assert stored(db) == []
        assert client.delete(path).status_code == 404


def test_duplicate_name_is_409_and_leaves_preset_untouched(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        client.post(BASE, json=PRESET)
        second = client.post(BASE, json=PRESET | {"name": "简历教练"}).json()
        for body in (PRESET, PRESET | {"name": " 求职顾问 "}):  # 按去空白后的文本去重
            response = client.post(BASE, json=body)
            assert response.status_code == 409 and response.json() == CONFLICT
            assert response.headers["cache-control"] == "no-store"
        response = client.put(f"{BASE}/{second['id']}", json=PRESET)
        assert response.status_code == 409 and response.json() == CONFLICT
        assert response.headers["cache-control"] == "no-store"
        assert [row[1:3] for row in stored(db)] == [("求职顾问", PRESET["instructions"]), ("简历教练", PRESET["instructions"])]


@pytest.mark.parametrize("body", [
    PRESET | {"name": ""},
    PRESET | {"name": " \n"},
    PRESET | {"name": "字" * 61},
    PRESET | {"name": None},
    PRESET | {"instructions": " "},
    PRESET | {"instructions": "字" * 4001},
    PRESET | {"instructions": 1},
    {"name": "求职顾问"},
    {"instructions": "指令"},
])
def test_invalid_body_is_422_and_not_stored(tmp_path, body):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        before = client.post(BASE, json=PRESET).json()
        for response in (client.post(BASE, json=body), client.put(f"{BASE}/{before['id']}", json=body)):
            assert response.status_code == 422 and response.json() == INVALID
        assert [row for row in client.get(BASE).json()["items"] if not row["id"].startswith("00000000-")] == [before]


def test_length_limits_apply_after_stripping(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        created = client.post(BASE, json={"name": "  " + "字" * 60 + "  ", "instructions": "  " + "字" * 4000 + "  "})
        assert created.status_code == 201
        assert (created.json()["name"], created.json()["instructions"]) == ("字" * 60, "字" * 4000)


def test_unknown_and_malformed_ids(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        missing = f"{BASE}/{uuid.uuid4()}"
        responses = [client.put(missing, json=PRESET), client.delete(missing),
                     client.put(f"{BASE}/not-a-uuid", json=PRESET), client.delete(f"{BASE}/not-a-uuid")]
        assert [response.status_code for response in responses] == [404, 404, 422, 422]
        assert [response.json()["error"] for response in responses] == (
            [{"code": "http_404", "message": "找不到该角色预设"}] * 2
            + [{"code": "http_422", "message": "角色标识不合法"}] * 2)
        assert all(response.headers["cache-control"] == "no-store" for response in responses)


@pytest.mark.parametrize("method,path,body,status", [
    pytest.param("GET", "", None, 200, id="200 list"),
    pytest.param("POST", "", PRESET | {"name": "简历教练"}, 201, id="201 create"),
    pytest.param("PUT", "/{id}", PRESET | {"instructions": "新指令"}, 200, id="200 update"),
    pytest.param("DELETE", "/{id}", None, 204, id="204 delete"),
    pytest.param("PUT", "/{missing}", PRESET, 404, id="404 unknown"),
    pytest.param("POST", "", PRESET, 409, id="409 duplicate"),
    pytest.param("PUT", "/not-a-uuid", PRESET, 422, id="422 bad-UUID path"),
    pytest.param("POST", "", PRESET | {"name": " "}, 422, id="422 body validation"),
])
def test_every_preset_response_is_no_store(tmp_path, method, path, body, status):
    """每种结果都不缓存；正文校验的 422 由全局校验处理器产生，只有中间件能给它带上响应头。"""
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        preset_id = client.post(BASE, json=PRESET).json()["id"]
        response = client.request(method, BASE + path.format(id=preset_id, missing=uuid.uuid4()), json=body)
    assert (response.status_code, response.headers["cache-control"]) == (status, "no-store")


def test_list_orders_by_created_at_then_id_desc(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        ids = [client.post(BASE, json=PRESET | {"name": name}).json()["id"] for name in "abcd"]
        with closing(connect(db)) as connection, connection:
            for id, created in zip(ids, ("2026-01-01", "2026-01-03", "2026-01-02", "2026-01-03")):
                connection.execute("UPDATE task_role_presets SET created_at=? WHERE id=?", (created, id))
        listed = client.get(BASE).json()["items"]
    assert [item["id"] for item in listed if item["id"] in ids] == sorted([ids[1], ids[3]], reverse=True) + [ids[2], ids[0]]


def test_upgrade_from_v12_keeps_tasks_and_leaves_role_snapshot_empty(tmp_path):
    settings, db = prepare(tmp_path)
    migrations = sorted(Path("server/storage/migrations").glob("[0-9][0-9][0-9]_*.sql"))
    with sqlite3.connect(db) as connection:
        for file in migrations[:12]:  # 升级前的最新版本 001–012
            connection.executescript(file.read_text())
        connection.execute("PRAGMA user_version=12")
        # 旧版本写下的任务行：v12 结构没有角色列，不能再用现在的 create_task 造数据。
        connection.execute(
            "INSERT INTO tasks (id,request_id,goal,status,model_id,created_at) "
            "VALUES ('old','req-old','旧目标','completed','test-model','2026-11-20')")
        before = tuple(connection.execute("SELECT * FROM tasks").fetchone())
    migrate(db)
    migrate(db)  # 幂等：没有待执行的迁移，也不再产生备份
    with closing(connect(db)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 27
        assert tuple(connection.execute("SELECT * FROM tasks").fetchone()) == before + (None, None, None, None, None, "default", None, None, 0, None)  # 旧任务沿用模型默认思考；末尾四列为文件夹任务范围
        assert connection.execute("SELECT COUNT(*) FROM task_role_presets").fetchone()[0] == 4
    task = repo.get_task(db, "old")
    assert (task["goal"], task["role_name"], task["role_instructions"]) == ("旧目标", None, None)
    assert len(list((tmp_path / "data" / "backups").iterdir())) == 1


def test_agent_default_role_is_unique_and_persisted(tmp_path):
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        first = client.post(BASE, json=PRESET | {"tag": " 求职辅导 ", "isDefault": True}).json()
        assert first["tag"] == "求职辅导" and first["isDefault"] is True
        second = client.post(BASE, json=PRESET | {"name": "另一位顾问", "isDefault": True}).json()
        assert [row["id"] for row in client.get(BASE).json()["items"] if row["isDefault"]] == [second["id"]]
        assert client.put(f"{BASE}/{first['id']}", json=PRESET | {"isDefault": True}).status_code == 200
    with client_for(settings) as client:
        assert [row["id"] for row in client.get(BASE).json()["items"] if row["isDefault"]] == [first["id"]]


def test_role_skill_binding_validates_and_persists(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        skills = client.get("/api/skills").json()["items"]
        ids = [skill["id"] for skill in skills[:2]]
        payload = PRESET | {"boundary": "仅负责架构证据分析", "skill_ids": ids}
        saved = client.post(BASE, json=payload)
        assert saved.status_code == 201
        assert saved.json()["skill_ids"] == ids
        assert saved.json()["boundary"] == payload["boundary"]
        for invalid in ([ids[0], ids[0]], ["missing"]):
            response = client.put(f"{BASE}/{saved.json()['id']}", json=payload | {"skill_ids": invalid})
            assert response.status_code == 422
        assert next(row for row in client.get(BASE).json()["items"] if row["id"] == saved.json()["id"])["skill_ids"] == ids


def test_knowledge_column_role_is_seeded_and_manages_articles(tmp_path):
    """内置「知识专栏编辑」角色负责专栏文章的编写与删除。"""
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        roles = client.get(BASE).json()["items"]
        role = next(row for row in roles if row["tag"] == "知识专栏")
        assert (role["id"], role["name"], role["icon"]) == (
            "00000000-0000-4000-8000-000000000004", "知识专栏编辑", "writing")
        assert "编写" in role["instructions"] and "删除" in role["instructions"]
        assert not role["isDefault"]
        # 角色职责对应的能力：专栏文章可编写、可删除
        created = client.post("/api/articles", json={"title": "专栏首篇", "category": "随记", "body": "正文"})
        assert created.status_code == 201
        article_id = created.json()["id"]
        assert client.delete(f"/api/articles/{article_id}").status_code == 204
        assert client.get(f"/api/articles/{article_id}").status_code == 404
