import json
import sqlite3
import uuid
from contextlib import closing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.storage.db import connect, migrate

ORIGIN = "http://127.0.0.1:8000"
BASE = "/api/notes"
NOTE = {"title": " 随记标题 ", "body": "第一行正文"}
INVALID = {"error": {"code": "invalid_request", "message": "请求参数不合法"}}
NOT_FOUND = {"error": {"code": "http_404", "message": "找不到该随记。"}}
BAD_ID = {"error": {"code": "http_422", "message": "随记标识不合法。"}}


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
            "SELECT id,title,body,created_at,updated_at FROM notes ORDER BY rowid")]


def test_create_returns_note_and_survives_restart(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        created = client.post(BASE, json=NOTE)
        assert created.status_code == 201
        note = created.json()
        assert set(note) == {"id", "title", "body", "created_at", "updated_at", "tags"}
        uuid.UUID(note["id"])
        assert (note["title"], note["body"]) == ("随记标题", "第一行正文")
        assert note["created_at"] == note["updated_at"]
        assert client.get(f"{BASE}/{note['id']}").json() == note
    with client_for(settings) as client:  # 重启后回读
        assert client.get(f"{BASE}/{note['id']}").json() == note
        assert client.get(BASE).json()["items"] == [
            {"id": note["id"], "title": "随记标题", "excerpt": "第一行正文", "updated_at": note["updated_at"], "tags": []}]
    assert stored(db) == [tuple(note[key] for key in ("id", "title", "body", "created_at", "updated_at"))]


def test_blank_title_falls_back_to_body_excerpt(tmp_path):
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        assert client.get(BASE).json() == {"items": [], "next_offset": None, "tags": []}
        created = client.post(BASE, json={"title": "   ", "body": "\n  首行摘要  \n\n第二段"})
        assert created.status_code == 201
        assert created.json()["title"] is None
        summary = client.get(BASE).json()["items"][0]
        assert set(summary) == {"id", "title", "excerpt", "updated_at", "tags"}
        assert (summary["title"], summary["excerpt"]) == (None, "首行摘要")
        long = client.post(BASE, json={"body": "\n" + "字" * 100}).json()
        listed = client.get(BASE).json()["items"]
        assert next(item for item in listed if item["id"] == long["id"])["excerpt"] == "字" * 80
        assert client.post(BASE, json={"title": "字" * 120, "body": "正文"}).status_code == 201
        assert client.post(BASE, json={"body": "字" * 20000}).status_code == 201


def test_search_matches_chinese_and_literal_percent_underscore(tmp_path):
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        hit = client.post(BASE, json={"title": "中文随记", "body": "进度 100% 完成\na_b 标记"}).json()
        client.post(BASE, json={"body": "不含通配符的 100x 与 aXb 示例"})

        def ids(q):
            return [item["id"] for item in client.get(BASE, params={"q": q}).json()["items"]]

        assert ids("随记") == [hit["id"]]  # 标题命中
        assert ids("标记") == [hit["id"]]  # 正文命中
        assert ids("100%") == [hit["id"]]  # % 按字面匹配，不得当作通配符命中 100x
        assert ids("a_b") == [hit["id"]]  # _ 按字面匹配，不得当作通配符命中 aXb
        assert len(ids("")) == 2  # 空搜索词返回全部


def test_body_keeps_indentation_and_line_endings_byte_exact(tmp_path):
    settings, db = prepare(tmp_path)
    body = "段落一\n\n    四空格缩进\n\t制表符行\r\n  行尾空格  "
    with client_for(settings) as client:
        note = client.post(BASE, json={"body": body}).json()
        assert client.get(f"{BASE}/{note['id']}").json()["body"] == body
    assert stored(db)[0][2] == body  # 原样入库，不做换行符转换


def test_list_orders_by_updated_at_desc_then_id_desc(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        ids = [client.post(BASE, json={"body": name}).json()["id"] for name in "abc"]
        with closing(connect(db)) as connection, connection:
            for id, updated in zip(ids, ("2026-01-01", "2026-01-03", "2026-01-03")):
                connection.execute("UPDATE notes SET updated_at=? WHERE id=?", (updated, id))
        listed = [item["id"] for item in client.get(BASE).json()["items"]]
        assert listed == sorted(ids[1:3], reverse=True) + [ids[0]]
        assert client.put(f"{BASE}/{ids[0]}", json={"body": "更新后的正文"}).status_code == 200
        assert [item["id"] for item in client.get(BASE).json()["items"]][0] == ids[0]  # 更新后跳到最前


def test_pagination_windows_and_next_offset(tmp_path):
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        for index in range(35):
            client.post(BASE, json={"body": f"正文 {index}"})
        first = client.get(BASE, params={"limit": 30}).json()
        assert len(first["items"]) == 30 and first["next_offset"] == 30
        second = client.get(BASE, params={"limit": 30, "offset": 30}).json()
        assert len(second["items"]) == 5 and second["next_offset"] is None
        assert len(client.get(BASE, params={"limit": 100}).json()["items"]) == 35
        single = client.get(BASE, params={"limit": 1}).json()
        assert len(single["items"]) == 1 and single["next_offset"] == 1
        assert len(client.get(BASE, params={"offset": 34}).json()["items"]) == 1
        exact = client.get(BASE, params={"limit": 35}).json()  # 恰好等于 limit：无下一页
        assert len(exact["items"]) == 35 and exact["next_offset"] is None


def test_lone_surrogate_in_body_is_422_and_not_stored(tmp_path):
    settings, db_path = prepare(tmp_path)
    with client_for(settings) as client:
        response = client.post(BASE, content=json.dumps({"body": "\ud800"}), headers={"Content-Type": "application/json"})
        assert response.status_code == 422
        with closing(connect(db_path)) as db:
            assert db.execute("SELECT count(*) FROM notes").fetchone()[0] == 0


def test_delete_returns_204_then_404(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        path = f"{BASE}/{client.post(BASE, json=NOTE).json()['id']}"
        deleted = client.delete(path)
        assert deleted.status_code == 204 and deleted.content == b""
        assert stored(db) == []
        assert client.get(path).status_code == 404
        assert client.delete(path).status_code == 404


@pytest.mark.parametrize("body", [
    NOTE | {"title": "字" * 121},
    NOTE | {"body": "字" * 20001},
    NOTE | {"body": ""},
    NOTE | {"body": "   \n  "},
    NOTE | {"title": 1},
    {"title": "只有标题"},
    NOTE | {"extra": 1},
])
def test_invalid_body_is_422_and_stores_nothing(tmp_path, body):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        kept = client.post(BASE, json=NOTE).json()
        for response in (client.post(BASE, json=body), client.put(f"{BASE}/{kept['id']}", json=body)):
            assert response.status_code == 422 and response.json() == INVALID
        assert stored(db) == [tuple(kept[key] for key in ("id", "title", "body", "created_at", "updated_at"))]


@pytest.mark.parametrize("params", [
    {"limit": 0},
    {"limit": 101},
    {"limit": "abc"},
    {"offset": -1},
    {"q": "字" * 201},
])
def test_invalid_query_is_422(tmp_path, params):
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        response = client.get(BASE, params=params)
        assert response.status_code == 422 and response.json() == INVALID


def test_unknown_and_malformed_ids(tmp_path):
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        missing = f"{BASE}/{uuid.uuid4()}"
        responses = [client.get(missing), client.put(missing, json=NOTE), client.delete(missing)]
        assert [response.status_code for response in responses] == [404, 404, 404]
        assert [response.json() for response in responses] == [NOT_FOUND] * 3
        responses = [client.get(f"{BASE}/not-a-uuid"), client.put(f"{BASE}/not-a-uuid", json=NOTE),
                     client.delete(f"{BASE}/not-a-uuid")]
        assert [response.status_code for response in responses] == [422, 422, 422]
        assert [response.json() for response in responses] == [BAD_ID] * 3


def test_upgrade_from_v21_preserves_rows_and_backs_up_once(tmp_path):
    settings, db = prepare(tmp_path)
    migrations = sorted(Path("server/storage/migrations").glob("[0-9][0-9][0-9]_*.sql"))
    with sqlite3.connect(db) as connection:
        for file in migrations[:21]:  # 标签迁移前的版本 001–021
            connection.executescript(file.read_text())
        connection.execute("PRAGMA user_version=21")
        connection.execute("INSERT INTO notes VALUES ('old-note',NULL,'historic note','2026-11-22','2026-11-22')")
        connection.execute(
            "INSERT INTO brief_runs (id,topic,status,sources,model_id,result_markdown,created_at) "
            "VALUES ('old','topic','completed','[]','test','historic body','2026-11-22')")
    migrate(db)
    migrate(db)  # 幂等：没有待执行的迁移，也不再产生备份
    with closing(connect(db)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 28
        assert tuple(connection.execute("SELECT body,tags FROM notes WHERE id='old-note'").fetchone()) == ("historic note", "[]")
        assert connection.execute("SELECT result_markdown FROM brief_runs").fetchone()[0] == "historic body"
    assert len(list((tmp_path / "data" / "backups").iterdir())) == 1


@pytest.mark.parametrize("method,path,body,status", [
    pytest.param("GET", "", None, 200, id="200 list"),
    pytest.param("POST", "", NOTE, 201, id="201 create"),
    pytest.param("PUT", "/{id}", NOTE | {"body": "新正文"}, 200, id="200 update"),
    pytest.param("DELETE", "/{id}", None, 204, id="204 delete"),
    pytest.param("GET", "/{missing}", None, 404, id="404 unknown"),
    pytest.param("PUT", "/not-a-uuid", NOTE, 422, id="422 bad-UUID path"),
    pytest.param("POST", "", {"title": "只有标题"}, 422, id="422 body validation"),
])
def test_every_note_response_is_no_store(tmp_path, method, path, body, status):
    """每种结果都不缓存；正文校验的 422 由全局校验处理器产生，只有中间件能给它带上响应头。"""
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        note_id = client.post(BASE, json=NOTE).json()["id"]
        response = client.request(method, BASE + path.format(id=note_id, missing=uuid.uuid4()), json=body)
    assert (response.status_code, response.headers["cache-control"]) == (status, "no-store")


def test_note_tags_match_search_and_combine_with_exact_filter(tmp_path):
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        a = client.post(BASE, json={"title": "甲", "body": "相同正文", "tags": [" 项目 ", "项目", "计划_1"]}).json()
        b = client.post(BASE, json={"title": "乙", "body": "相同正文", "tags": ["项目备份"]}).json()
        assert a["tags"] == ["项目", "计划_1"]
        assert [row["id"] for row in client.get(BASE, params={"q": "划_"}).json()["items"]] == [a["id"]]
        result = client.get(BASE, params={"q": "正文", "tag": "项目", "limit": 1}).json()
        assert [row["id"] for row in result["items"]] == [a["id"]]
        assert result["next_offset"] is None
        assert set(result["tags"]) == {"项目", "计划_1", "项目备份"}
        assert client.put(f"{BASE}/{a['id']}", json={"body": "修改"}).json()["tags"] == a["tags"]
        assert client.put(f"{BASE}/{a['id']}", json={"body": "修改", "tags": []}).json()["tags"] == []
        assert client.get(BASE, params={"q": "项目"}).json()["items"][0]["id"] == b["id"]
