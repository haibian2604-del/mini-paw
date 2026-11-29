"""资料库文件夹：/api/document-folders 与 documents 的 folder_id 归类。文件夹只是元数据，磁盘文件保持平铺。"""

import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.storage import db

ORIGIN = "http://127.0.0.1:8000"
BASE = "/api/document-folders"
ROOT = "00000000-0000-4000-8000-0000000000f0"
HEADERS = {"Origin": ORIGIN}


def prepare(tmp_path):
    source = tmp_path / "sources"
    source.mkdir()
    return Settings(source_dir=source, data_dir=tmp_path / "data"), source


def client_for(settings):
    return TestClient(create_app(settings), base_url=ORIGIN)


def folder(settings, name, parent=ROOT):
    with client_for(settings) as client:
        response = client.post(BASE, json={"parent_id": parent, "name": name}, headers=HEADERS)
        assert response.status_code == 201
        return response.json()


def archive(client, name, folder_id=None):
    url = "/api/documents?verify_chunks=true" + (f"&folder_id={folder_id}" if folder_id else "")
    return client.post(url, headers=HEADERS, json={"relative_path": name})


def upload(client, name, content=b"# text", folder_id=None):
    params = {"name": name}
    if folder_id:
        params["folder_id"] = folder_id
    return client.post("/api/sources/import", params=params, content=content,
                       headers={**HEADERS, "Content-Type": "application/octet-stream"})


def test_root_folder_exists_with_zero_count(tmp_path):
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        response = client.get(BASE)
        assert response.status_code == 200
        assert response.json() == {"items": [{"id": ROOT, "parent_id": None, "name": "全部文档", "document_count": 0}]}


def test_create_rename_and_duplicate_rules(tmp_path):
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        created = client.post(BASE, json={"parent_id": ROOT, "name": " 产品设计 "}, headers=HEADERS)
        assert created.status_code == 201
        assert created.json()["name"] == "产品设计"
        fid = created.json()["id"]
        listing = client.get(BASE).json()["items"]
        assert [(item["id"], item["parent_id"], item["name"], item["document_count"]) for item in listing] == \
               [(ROOT, None, "全部文档", 0), (fid, ROOT, "产品设计", 0)]
        duplicate = client.post(BASE, json={"parent_id": ROOT, "name": "产品设计"}, headers=HEADERS)
        assert duplicate.status_code == 409
        assert duplicate.json()["error"]["code"] == "folder_exists"
        assert duplicate.json()["error"]["message"] == "同级已存在同名文件夹。"
        other = folder(settings, "访谈记录")
        moved_name = client.post(BASE, json={"parent_id": other["id"], "name": "产品设计"}, headers=HEADERS)
        assert moved_name.status_code == 201  # 异目录允许同名
        renamed = client.patch(f"{BASE}/{fid}", json={"name": " 的新名字 "}, headers=HEADERS)
        assert renamed.status_code == 200 and renamed.json()["name"] == "的新名字"
        root_rename = client.patch(f"{BASE}/{ROOT}", json={"name": "根改"}, headers=HEADERS)
        assert root_rename.status_code == 409
        assert root_rename.json()["error"]["message"] == "根文件夹不能改名。"
        conflict = client.patch(f"{BASE}/{fid}", json={"name": other["name"]}, headers=HEADERS)
        assert conflict.status_code == 409
        for body in [{"parent_id": str(uuid4()), "name": "孤儿"}, {"name": ""}, {"name": " " * 3}, {"name": "长" * 61}]:
            assert client.post(BASE, json=body, headers=HEADERS).status_code in (404, 422)


def test_move_with_cycle_guard_and_unknown_target(tmp_path):
    settings, _ = prepare(tmp_path)
    parent = folder(settings, "上层")
    child = folder(settings, "下层", parent["id"])
    with client_for(settings) as client:
        moved = client.patch(f"{BASE}/{child['id']}", json={"parent_id": parent["id"]}, headers=HEADERS)
        assert moved.status_code == 200 and moved.json()["parent_id"] == parent["id"]
        for target in [child["id"], parent["id"]]:
            into_own_line = client.patch(f"{BASE}/{parent['id']}", json={"parent_id": target}, headers=HEADERS)
            assert into_own_line.status_code == 422
            assert into_own_line.json()["error"]["code"] == "folder_cycle"
            assert into_own_line.json()["error"]["message"] == "不能移动到自身或其子文件夹。"
        missing = client.patch(f"{BASE}/{child['id']}", json={"parent_id": str(uuid4())}, headers=HEADERS)
        assert missing.status_code == 404
        assert missing.json()["error"]["message"] == "找不到目标文件夹。"
        with closing(db.connect(settings.data_dir / "mini-paw.sqlite3")) as connection:
            assert connection.execute("SELECT parent_id FROM document_folders WHERE id=?", (child["id"],)).fetchone()[0] == parent["id"]
            assert connection.execute("SELECT parent_id FROM document_folders WHERE id=?", (parent["id"],)).fetchone()[0] == ROOT


def test_delete_rules(tmp_path):
    settings, _ = prepare(tmp_path)
    parent = folder(settings, "父")
    with client_for(settings) as client:
        child = folder(settings, "子", parent["id"])
        assert client.delete(f"{BASE}/{parent['id']}", headers=HEADERS).status_code == 409  # 还有子文件夹
        assert client.delete(f"{BASE}/{ROOT}", headers=HEADERS).json()["error"]["message"] == "根文件夹不能删除。"
        assert client.delete(f"{BASE}/{uuid4()}", headers=HEADERS).status_code == 404
        assert client.delete(f"{BASE}/{child['id']}", headers=HEADERS).status_code == 204
        assert client.delete(f"{BASE}/{parent['id']}", headers=HEADERS).status_code == 204  # 现在为空
        assert [item["id"] for item in client.get(BASE).json()["items"]] == [ROOT]


def test_delete_blocked_by_trashed_document(tmp_path):
    settings, _ = prepare(tmp_path)
    target = folder(settings, "有待删资料")
    with client_for(settings) as client:
        (settings.source_dir / "资料.md").write_text("正文", encoding="utf-8")
        document = archive(client, "资料.md", target["id"]).json()
        with closing(sqlite3.connect(settings.data_dir / "mini-paw.sqlite3")) as connection:
            connection.execute("UPDATE documents SET trashed_at='2026-11-29T00:00:00+00:00' WHERE id=?", (document["id"],))
            connection.commit()
        response = client.delete(f"{BASE}/{target['id']}", headers=HEADERS)
        assert response.status_code == 409
        assert client.get(BASE).json()["items"][1]["document_count"] == 0  # 回收站资料不计入数量，但阻止删除


def test_documents_folder_filter_and_default_root(tmp_path):
    settings, source = prepare(tmp_path)
    (source / "根文件.md").write_text("root", encoding="utf-8")
    (source / "子文件.md").write_text("child", encoding="utf-8")
    target = folder(settings, "归档夹")
    with client_for(settings) as client:
        root_doc = archive(client, "根文件.md").json()  # 无 folder_id → 根（folder_id NULL）
        child_doc = archive(client, "子文件.md", target["id"]).json()
        assert root_doc["folder_id"] is None and child_doc["folder_id"] == target["id"]
        names = lambda params: [item["relative_path"] for item in client.get("/api/documents", params=params).json()["items"]]
        assert names({"folder_id": "all"}) == ["子文件.md", "根文件.md"]
        assert names({"folder_id": ROOT}) == ["根文件.md"]
        assert names({"folder_id": target["id"]}) == ["子文件.md"]
        assert names({"folder_id": str(uuid4())}) == []
        assert names({}) == ["子文件.md", "根文件.md"]  # 默认 = 全部未回收
        assert client.get(BASE).json()["items"][0]["document_count"] == 1  # 根计数含 NULL 归档
        assert client.get(BASE).json()["items"][1]["document_count"] == 1
        unknown = archive(client, "根文件.md", str(uuid4()))
        assert unknown.status_code == 404
        assert unknown.json()["error"]["message"] == "找不到目标文件夹。"


def test_scan_stays_flat_and_register_defaults_to_root(tmp_path):
    settings, source = prepare(tmp_path)
    (source / "新扫描.md").write_text("正文", encoding="utf-8")
    with client_for(settings) as client:
        scan = client.get("/api/sources").json()["items"]
        assert scan == [{"name": "新扫描.md", "format": "md", "updated_at": (source / "新扫描.md").stat().st_mtime,
                         "size": (source / "新扫描.md").stat().st_size}]  # 扫描无文件夹概念
        registered = archive(client, "新扫描.md").json()
        assert registered["folder_id"] is None
        assert [item["relative_path"] for item in client.get("/api/documents", params={"folder_id": ROOT}).json()["items"]] == ["新扫描.md"]


def test_import_into_folder_and_legacy_callers(tmp_path):
    settings, source = prepare(tmp_path)
    target = folder(settings, "导入夹")
    with client_for(settings) as client:
        placed = upload(client, "导入.md", folder_id=target["id"])
        assert placed.status_code == 200
        assert (source / "导入.md").read_bytes() == b"# text"
        assert [item["relative_path"] for item in client.get("/api/documents", params={"folder_id": target["id"]}).json()["items"]] == ["导入.md"]
        legacy = upload(client, "旧调用.md")  # 无 folder_id：只写文件，不归档
        assert legacy.status_code == 200
        assert (source / "旧调用.md").exists()
        assert client.get("/api/documents").json()["items"] == [] or \
               all(item["relative_path"] != "旧调用.md" for item in client.get("/api/documents").json()["items"])
        missing = upload(client, "不存在.md", folder_id=str(uuid4()))
        assert missing.status_code == 404
        assert not (source / "不存在.md").exists()


def test_upgrade_from_v24_backfills_root_and_display_names(tmp_path):
    settings, _ = prepare(tmp_path)
    path = settings.data_dir / "mini-paw.sqlite3"
    migrations = sorted(Path("server/storage/migrations").glob("[0-9][0-9][0-9]_*.sql"))
    path.parent.mkdir()
    with sqlite3.connect(path) as connection:
        for file in migrations[:24]:  # 文件夹迁移前的版本 001–024
            connection.executescript(file.read_text())
        connection.execute("PRAGMA user_version=24")
        connection.execute("INSERT INTO documents VALUES ('doc1','老文件.md','[]')")  # source_format 保证路径平铺
        connection.execute(
            "INSERT INTO tasks (id,request_id,goal,status,model_id,source_names_json,result,created_at) "
            "VALUES ('t1','r1','目标','completed','test','[]','结果','2026-11-22')")
    db.migrate(path)
    db.migrate(path)  # 幂等：没有待执行的迁移，也不再产生备份
    with closing(db.connect(path)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 26
        root = connection.execute("SELECT parent_id,name FROM document_folders WHERE id=?", (ROOT,)).fetchone()
        assert tuple(root) == (None, "全部文档")
        assert tuple(connection.execute("SELECT folder_id,display_name,active_version_id,trashed_at FROM documents WHERE id='doc1'").fetchone()) == \
               (ROOT, "老文件.md", None, None)
        assert tuple(connection.execute("SELECT folder_id,folder_path,include_descendants,confirmed_sources_json FROM tasks WHERE id='t1'").fetchone()) == \
               (None, None, 0, None)
        assert connection.execute("SELECT COUNT(*) FROM document_versions").fetchone()[0] == 0
        assert connection.execute("SELECT COUNT(*) FROM task_file_changes").fetchone()[0] == 0
    assert len(list((path.parent / "backups").iterdir())) == 1


def test_migration_schema_checks(tmp_path):
    settings, _ = prepare(tmp_path)
    path = settings.data_dir / "mini-paw.sqlite3"
    with client_for(settings) as client:
        with pytest.raises(sqlite3.IntegrityError):
            with closing(db.connect(path)) as connection, connection:
                connection.execute(
                    "INSERT INTO task_file_changes (id,task_id,operation,created_at) VALUES ('c1','t1','delete_md','2026-11-29')")


@pytest.mark.parametrize("method,path,body,status", [
    pytest.param("GET", "", None, 200, id="200 list"),
    pytest.param("POST", "", {"parent_id": ROOT, "name": "矩阵"}, 201, id="201 create"),
    pytest.param("PATCH", "/{root}", {"name": "根改"}, 409, id="409 root rename"),
    pytest.param("DELETE", "/{root}", None, 409, id="409 root delete"),
    pytest.param("DELETE", "/{missing}", None, 404, id="404 unknown delete"),
    pytest.param("PATCH", "/{missing}", {"name": "改"}, 404, id="404 unknown patch"),
    pytest.param("POST", "", {"parent_id": ROOT, "name": ""}, 422, id="422 empty name"),
    pytest.param("POST", "", {"parent_id": ROOT}, 422, id="422 missing name"),
    pytest.param("POST", "", {"parent_id": str(uuid4()), "name": "孤儿"}, 404, id="404 unknown parent"),
])
def test_every_folder_response_is_no_store(tmp_path, method, path, body, status):
    """每种结果都不缓存；正文校验的 422 由全局校验处理器产生，只有中间件能给它带上响应头。"""
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        response = client.request(method, BASE + path.format(root=ROOT, missing=uuid4()), json=body, headers=HEADERS)
        documents = client.get("/api/documents")
    assert (response.status_code, response.headers["cache-control"]) == (status, "no-store")
    assert documents.headers["cache-control"] == "no-store"
