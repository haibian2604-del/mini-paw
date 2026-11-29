import json
import sqlite3
import uuid
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.skills import SEED_SKILL_IDS
from server.skills.routes import router as skills_router
from server.storage.db import connect, migrate

ORIGIN = "http://127.0.0.1:8000"
BASE = "/api/skills"
SKILL = {"name": "简历与 JD 对照", "description": "逐条比对岗位要求与简历证据。", "body": "## 步骤\n1. 拆解 JD\n2. 对照简历\n"}
CONFLICT = {"error": {"code": "skill_exists", "message": "Skill 名称已存在。"}}
INVALID = {"error": {"code": "invalid_request", "message": "请求参数不合法"}}
NOT_UTF8 = {"error": {"code": "http_422", "message": "内容不是有效的 UTF-8 文本。"}}
SEEDS = {
    SEED_SKILL_IDS["acceptance"]: "基于本机资料生成验收简报",
    SEED_SKILL_IDS["architecture"]: "GitHub 仓库架构深度调研",
    SEED_SKILL_IDS["resume"]: "岗位 JD 与简历定制优化",
}
FILE = "---\nname: 简历\ndescription: 用途\n---\n正文"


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
            "SELECT id,name,description,body,created_at,updated_at FROM skills WHERE id NOT LIKE '00000000-%' ORDER BY rowid")]


def test_seeded_workflows_use_fixed_ids_and_detail_route_is_registered_last(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        items = client.get(BASE).json()["items"]
        assert {item["id"]: item["name"] for item in items} == SEEDS
        assert all(item["description"] and 10 <= len(item["body"].splitlines()) <= 25 for item in items)
        skill = client.post(BASE, json=SKILL).json()
        assert client.get(f"{BASE}/{skill['id']}").json() == skill
    # GET /{id} 必须是 Skills 路由中最后注册的一个：/import/preview、/{id}/export 等静态路径都要排在它前面才不会被当成 ID。
    paths = [(sorted(route.methods), route.path) for route in skills_router.routes]
    detail = (["GET"], f"{BASE}/{{id}}")
    assert paths[-1] == detail
    assert paths.index((["POST"], f"{BASE}/import/preview")) < paths.index(detail)
    assert paths.index((["GET"], f"{BASE}/{{id}}/export")) < paths.index(detail)


def test_create_returns_full_skill_and_survives_restart(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        created = client.post(BASE, json={
            "name": "  简历与 JD 对照  ", "description": "  逐条比对岗位要求与简历证据。  ", "body": "  ## 步骤\r\n    1. 拆解 JD  "})
        assert created.status_code == 201
        skill = created.json()
        assert set(skill) == {"id", "name", "description", "body", "created_at", "updated_at"}
        uuid.UUID(skill["id"])
        # 正文只统一换行符，保留首尾空白与缩进
        assert (skill["name"], skill["description"], skill["body"]) == ("简历与 JD 对照", "逐条比对岗位要求与简历证据。", "  ## 步骤\n    1. 拆解 JD  ")
        assert skill["created_at"] == skill["updated_at"]
        assert skill in client.get(BASE).json()["items"]
    with client_for(settings) as client:  # 重启后回读
        assert skill in client.get(BASE).json()["items"]
    assert stored(db) == [tuple(skill[key] for key in ("id", "name", "description", "body", "created_at", "updated_at"))]


def test_update_and_delete(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        skill = client.post(BASE, json=SKILL).json()
        path = f"{BASE}/{skill['id']}"
        kept = client.put(path, json=SKILL | {"name": " 简历与 JD 对照 "})
        assert kept.status_code == 200  # 保留原名不算重名
        assert (kept.json()["name"], kept.json()["body"]) == ("简历与 JD 对照", SKILL["body"])
        edited = client.put(path, json=SKILL | {"name": " 简历诊断 ", "body": "新正文"})
        assert edited.status_code == 200
        assert edited.json() | {"updated_at": skill["updated_at"]} == skill | {"name": "简历诊断", "body": "新正文"}
        assert edited.json()["updated_at"] > skill["updated_at"]
        deleted = client.delete(path)
        assert deleted.status_code == 204 and deleted.content == b""
        assert stored(db) == []
        assert client.delete(path).status_code == 404
        assert client.get(path).status_code == 404


def test_duplicate_name_is_409_and_leaves_skill_untouched(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        client.post(BASE, json=SKILL)
        second = client.post(BASE, json=SKILL | {"name": "简历诊断"}).json()
        for body in (SKILL, SKILL | {"name": " 简历与 JD 对照 "}):  # 按去空白后的文本去重
            response = client.post(BASE, json=body)
            assert response.status_code == 409 and response.json() == CONFLICT
            assert response.headers["cache-control"] == "no-store"
        seeded = client.post(BASE, json=SKILL | {"name": SEEDS[SEED_SKILL_IDS["resume"]]})  # 初始化记录同样受保护
        assert seeded.status_code == 409 and seeded.json() == CONFLICT
        response = client.put(f"{BASE}/{second['id']}", json=SKILL)
        assert response.status_code == 409 and response.json() == CONFLICT
        assert response.headers["cache-control"] == "no-store"
        assert [row[1:3] for row in stored(db)] == [("简历与 JD 对照", SKILL["description"]), ("简历诊断", SKILL["description"])]


def test_updating_missing_id_is_404_even_when_the_name_is_taken(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        client.post(BASE, json=SKILL)
        response = client.put(f"{BASE}/{uuid.uuid4()}", json=SKILL)
        assert response.status_code == 404 and response.json()["error"]["code"] == "http_404"
        assert len(stored(db)) == 1


def test_concurrent_duplicate_names_leave_exactly_one_winner(tmp_path):
    """没有应用层预检：并发重名只靠数据库唯一约束裁决，恰有一条写入成功。"""
    settings, db = prepare(tmp_path)
    with client_for(settings) as client, ThreadPoolExecutor(4) as pool:
        statuses = sorted(pool.map(lambda _: client.post(BASE, json=SKILL).status_code, range(4)))
    assert statuses == [201, 409, 409, 409]
    assert [row[1] for row in stored(db)] == [SKILL["name"]]


@pytest.mark.parametrize("body", [
    SKILL | {"name": ""},
    SKILL | {"name": " \n"},
    SKILL | {"name": "字" * 61},
    SKILL | {"name": None},
    SKILL | {"description": " "},
    SKILL | {"description": "字" * 501},
    SKILL | {"description": 1},
    SKILL | {"body": ""},
    SKILL | {"body": " \n\t"},
    SKILL | {"body": "字" * 12001},
    SKILL | {"body": None},
    {"name": "简历与 JD 对照"},
    {"name": "简历与 JD 对照", "description": "用途"},
])
def test_invalid_body_is_422_and_not_stored(tmp_path, body):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        before = client.post(BASE, json=SKILL).json()
        for response in (client.post(BASE, json=body), client.put(f"{BASE}/{before['id']}", json=body)):
            assert response.status_code == 422 and response.json() == INVALID
        assert [row for row in client.get(BASE).json()["items"] if not row["id"].startswith("00000000-")] == [before]


def test_lone_surrogate_in_any_field_is_422_and_not_stored(tmp_path):
    """JSON 转义的孤立代理项能通过 str 校验，但 sqlite3 无法按 UTF-8 编码写入；两个入口都在校验层拦下。"""
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        before = client.post(BASE, json=SKILL).json()
        bodies = [json.dumps(SKILL | {field: "\ud800"}) for field in ("name", "description", "body")]
        bodies.append(json.dumps(SKILL | {"name": "\ud800", "description": "\udc00"}))  # 相邻拼成合法代理对，单字段仍非法
        for raw in bodies:  # 无法用 json= 传：客户端编码请求体时同样会失败
            responses = [client.post(BASE, content=raw, headers={"content-type": "application/json"}),
                         client.put(f"{BASE}/{before['id']}", content=raw, headers={"content-type": "application/json"})]
            assert [response.status_code for response in responses] == [422, 422], raw
            assert all(response.json() == NOT_UTF8 and response.headers["cache-control"] == "no-store" for response in responses), raw
    assert stored(db) == [tuple(before[key] for key in ("id", "name", "description", "body", "created_at", "updated_at"))]  # 未写入、目标未变


def test_length_limits_apply_after_stripping(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        created = client.post(BASE, json={
            "name": "  " + "字" * 60 + "  ", "description": "  " + "字" * 500 + "  ", "body": "字" * 12000})
        assert created.status_code == 201
        assert (created.json()["name"], created.json()["description"], created.json()["body"]) == ("字" * 60, "字" * 500, "字" * 12000)
        crlf = client.post(BASE, json=SKILL | {"name": "CRLF", "body": "字" * 11999 + "\r\n"})  # 长度在 CRLF→LF 之后计算
        assert crlf.status_code == 201 and crlf.json()["body"] == "字" * 11999 + "\n"


def test_unknown_and_malformed_ids(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        missing = f"{BASE}/{uuid.uuid4()}"
        responses = [client.get(missing), client.put(missing, json=SKILL), client.delete(missing),
                     client.get(f"{BASE}/not-a-uuid"), client.put(f"{BASE}/not-a-uuid", json=SKILL), client.delete(f"{BASE}/not-a-uuid")]
        assert [response.status_code for response in responses] == [404, 404, 404, 422, 422, 422]
        assert [response.json()["error"] for response in responses] == (
            [{"code": "http_404", "message": "找不到该 Skill"}] * 3
            + [{"code": "http_422", "message": "Skill 标识不合法"}] * 3)
        assert all(response.headers["cache-control"] == "no-store" for response in responses)


@pytest.mark.parametrize("method,path,body,status", [
    pytest.param("GET", "", None, 200, id="200 list"),
    pytest.param("GET", "/{id}", None, 200, id="200 detail"),
    pytest.param("POST", "", SKILL | {"name": "简历诊断"}, 201, id="201 create"),
    pytest.param("PUT", "/{id}", SKILL | {"body": "新正文"}, 200, id="200 update"),
    pytest.param("DELETE", "/{id}", None, 204, id="204 delete"),
    pytest.param("POST", "/import/preview", {"content": FILE}, 200, id="200 import preview"),
    pytest.param("GET", "/{id}/export", None, 200, id="200 export"),
    pytest.param("POST", "/import/preview", {"content": "x" * 65537}, 413, id="413 oversized file"),
    pytest.param("POST", "/import/preview", {"content": "没有头部"}, 422, id="422 invalid file"),
    pytest.param("GET", "/{missing}", None, 404, id="404 unknown"),
    pytest.param("PUT", "/{missing}", SKILL, 404, id="404 unknown update"),
    pytest.param("DELETE", "/{missing}", None, 404, id="404 unknown delete"),
    pytest.param("POST", "", SKILL, 409, id="409 duplicate"),
    pytest.param("GET", "/not-a-uuid", None, 422, id="422 bad-UUID path"),
    pytest.param("POST", "", SKILL | {"name": " "}, 422, id="422 body validation"),
])
def test_every_skill_response_is_no_store(tmp_path, method, path, body, status):
    """每种结果都不缓存；正文校验的 422 由全局校验处理器产生，只有中间件能给它带上响应头。"""
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        skill_id = client.post(BASE, json=SKILL).json()["id"]
        response = client.request(method, BASE + path.format(id=skill_id, missing=uuid.uuid4()), json=body)
    assert (response.status_code, response.headers["cache-control"]) == (status, "no-store")


def test_list_orders_by_updated_at_then_id_desc(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        ids = [client.post(BASE, json=SKILL | {"name": name}).json()["id"] for name in "abcd"]
        with closing(connect(db)) as connection, connection:
            for id, updated in zip(ids, ("2026-01-01", "2026-01-03", "2026-01-02", "2026-01-03")):
                connection.execute("UPDATE skills SET updated_at=? WHERE id=?", (updated, id))
        listed = client.get(BASE).json()["items"]
    assert [item["id"] for item in listed if item["id"] in ids] == sorted([ids[1], ids[3]], reverse=True) + [ids[2], ids[0]]


def test_upgrade_from_v15_keeps_task_and_seeds_skills_once(tmp_path):
    settings, db = prepare(tmp_path)
    migrations = sorted(Path("server/storage/migrations").glob("[0-9][0-9][0-9]_*.sql"))
    with sqlite3.connect(db) as connection:
        for file in migrations[:15]:  # 升级前的最新版本 001–015
            connection.executescript(file.read_text())
        connection.execute("PRAGMA user_version=15")
        # 旧版本写下的任务行：v15 结构没有 Skill 列，不能再用现在的 create_task 造数据。
        connection.execute(
            "INSERT INTO tasks (id,request_id,goal,status,model_id,created_at) "
            "VALUES ('old','req-old','旧目标','completed','test-model','2026-11-20')")
        before = tuple(connection.execute("SELECT * FROM tasks").fetchone())
    migrate(db)
    migrate(db)  # 幂等：没有待执行的迁移，也不再产生备份
    with closing(connect(db)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 26
        assert {"skill_name", "skill_description", "skill_body"} <= {row[1] for row in connection.execute("PRAGMA table_info(tasks)")}
        assert tuple(connection.execute("SELECT * FROM tasks").fetchone()) == before + (None, None, None, "default", None, None, 0, None)  # 旧任务沿用模型默认思考；末尾四列为文件夹任务范围
        assert {row[0]: row[1] for row in connection.execute("SELECT id,name FROM skills")} == SEEDS
    with client_for(settings) as client:
        assert [task["id"] for task in client.get("/api/tasks").json()["items"]] == ["old"]
        assert client.delete(f"{BASE}/{SEED_SKILL_IDS['resume']}").status_code == 204
    migrate(db)
    with closing(connect(db)) as connection:
        assert connection.execute("SELECT COUNT(*) FROM skills").fetchone()[0] == 2  # 用户删除后不再恢复
    assert len(list((tmp_path / "data" / "backups").iterdir())) == 1


def test_skill_package_preserves_files_and_rejects_unsafe_paths(tmp_path):
    import base64
    import io
    import zipfile

    settings, db = prepare(tmp_path)
    with TestClient(create_app(settings), base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
        encode = lambda value: base64.b64encode(value).decode()
        files = [
            {"path": "SKILL.md", "content": encode(b"---\nname: Package example\ndescription: Example\n---\n\nInstructions")},
            {"path": "scripts/run.py", "content": encode(b"print('hello')\n")},
            {"path": "assets/image.bin", "content": encode(b"\x00\xff")},
        ]
        response = client.post("/api/skills/import/package", json={"files": files})
        assert response.status_code == 201
        skill_id = response.json()["skill"]["id"]
        assert client.get(f"/api/skills/{skill_id}/files").json()["files"] == ["assets/image.bin", "scripts/run.py"]
        with zipfile.ZipFile(io.BytesIO(client.get(f"/api/skills/{skill_id}/package").content)) as archive:
            assert archive.read("scripts/run.py") == b"print('hello')\n"
            assert archive.read("assets/image.bin") == b"\x00\xff"
            assert b"Instructions" in archive.read("SKILL.md")
        assert client.post("/api/skills/import/package", json={"files": files}).status_code == 409
        files[1]["path"] = "../run.py"
        assert client.post("/api/skills/import/package", json={"files": files}).status_code == 422
        assert client.delete(f"/api/skills/{skill_id}").status_code == 204
        with closing(connect(db)) as connection:
            assert connection.execute("SELECT count(*) FROM skill_files").fetchone()[0] == 0
