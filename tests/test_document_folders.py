"""资料库文件夹：/api/document-folders 与 documents 的 folder_id 归类。文件夹只是元数据，磁盘文件保持平铺。"""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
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
        omitted = client.post(BASE, json={"name": " 省略父级 "}, headers=HEADERS)  # 省略 parent_id → 根目录
        assert omitted.status_code == 201 and omitted.json()["parent_id"] == ROOT
        listing = client.get(BASE).json()["items"]
        assert [(item["id"], item["parent_id"], item["name"], item["document_count"]) for item in listing] == \
               [(ROOT, None, "全部文档", 0), (fid, ROOT, "产品设计", 0), (omitted.json()["id"], ROOT, "省略父级", 0)]
        duplicate = client.post(BASE, json={"parent_id": ROOT, "name": "产品设计"}, headers=HEADERS)
        assert duplicate.status_code == 409
        assert duplicate.json()["error"]["code"] == "folder_exists"
        assert duplicate.json()["error"]["message"] == "同级已存在同名文件夹。"
        nested = client.post(BASE, json={"parent_id": fid, "name": "嵌套"}, headers=HEADERS)
        assert nested.status_code == 422  # 一级限制：不允许嵌套
        assert nested.json()["error"]["code"] == "folder_root_only"
        assert nested.json()["error"]["message"] == "文件夹只能创建在根目录下。"
        renamed = client.patch(f"{BASE}/{fid}", json={"name": " 的新名字 "}, headers=HEADERS)
        assert renamed.status_code == 200 and renamed.json()["name"] == "的新名字"
        root_rename = client.patch(f"{BASE}/{ROOT}", json={"name": "根改"}, headers=HEADERS)
        assert root_rename.status_code == 409
        assert root_rename.json()["error"]["message"] == "根文件夹不能改名。"
        conflict = client.patch(f"{BASE}/{fid}", json={"name": "省略父级"}, headers=HEADERS)
        assert conflict.status_code == 409
        for body in [{"parent_id": str(uuid4()), "name": "孤儿"}, {"name": ""}, {"name": " " * 3}, {"name": "长" * 61},
                     {"name": "坏\x1f名"}, {"name": "嵌\n套"}]:
            assert client.post(BASE, json=body, headers=HEADERS).status_code == 422  # 非根父目录、控制字符与非法名称一律 422
        assert client.patch(f"{BASE}/{fid}", json={"name": "坏\x1f名"}, headers=HEADERS).status_code == 422


def test_patch_renames_only_and_rejects_parent_move(tmp_path):
    settings, _ = prepare(tmp_path)
    target = folder(settings, "原名")
    with client_for(settings) as client:
        moved_parent = client.patch(f"{BASE}/{target['id']}", json={"parent_id": ROOT}, headers=HEADERS)
        assert moved_parent.status_code == 422  # parent_id 不再用于移动：一级结构无需 cycle guard
        renamed = client.patch(f"{BASE}/{target['id']}", json={"name": "新名"}, headers=HEADERS)
        assert renamed.status_code == 200 and renamed.json()["name"] == "新名"
        missing = client.patch(f"{BASE}/{uuid4()}", json={"name": "改"}, headers=HEADERS)
        assert missing.status_code == 404
        assert missing.json()["error"]["message"] == "找不到目标文件夹。"
        with closing(db.connect(settings.data_dir / "mini-paw.sqlite3")) as connection:
            assert tuple(connection.execute("SELECT parent_id,name FROM document_folders WHERE id=?",
                                            (target["id"],)).fetchone()) == (ROOT, "新名")


def test_delete_rules(tmp_path):
    settings, source = prepare(tmp_path)
    (source / "占用.md").write_text("正文", encoding="utf-8")
    occupied = folder(settings, "有资料")
    empty = folder(settings, "空文件夹")
    with client_for(settings) as client:
        archive(client, "占用.md", occupied["id"])
        assert client.delete(f"{BASE}/{occupied['id']}", headers=HEADERS).status_code == 409  # 还有资料
        assert client.delete(f"{BASE}/{ROOT}", headers=HEADERS).json()["error"]["message"] == "根文件夹不能删除。"
        assert client.delete(f"{BASE}/{uuid4()}", headers=HEADERS).status_code == 404
        assert client.delete(f"{BASE}/{empty['id']}", headers=HEADERS).status_code == 204  # 空文件夹可删
        assert [item["id"] for item in client.get(BASE).json()["items"]] == [ROOT, occupied["id"]]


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
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 28
        root = connection.execute("SELECT parent_id,name FROM document_folders WHERE id=?", (ROOT,)).fetchone()
        assert tuple(root) == (None, "全部文档")
        assert tuple(connection.execute("SELECT folder_id,display_name,active_version_id,trashed_at FROM documents WHERE id='doc1'").fetchone()) == \
               (ROOT, "老文件.md", None, None)
        assert tuple(connection.execute("SELECT folder_id,folder_path,include_descendants,confirmed_sources_json FROM tasks WHERE id='t1'").fetchone()) == \
               (None, None, 0, None)
        assert connection.execute("SELECT COUNT(*) FROM document_versions").fetchone()[0] == 0
        assert connection.execute("SELECT COUNT(*) FROM task_file_changes").fetchone()[0] == 0
    assert len(list((path.parent / "backups").iterdir())) == 1


def seed_v27(path):
    """构造 v27 库：套用 001–027 迁移并返回可写连接，供提升类迁移测试造数。"""
    migrations = sorted(Path("server/storage/migrations").glob("[0-9][0-9][0-9]_*.sql"))
    path.parent.mkdir()
    connection = sqlite3.connect(path)
    for file in migrations[:27]:
        connection.executescript(file.read_text())
    connection.execute("PRAGMA user_version=27")
    return connection


def test_upgrade_suffix_numbers_skip_occupied_names(tmp_path):
    """「追加可用编号」：后缀候选不得撞上其他组截断后的基础名，也不得撞上既有的一级目录名。"""
    settings, _ = prepare(tmp_path)
    path = settings.data_dir / "mini-paw.sqlite3"
    stamp = "2026-11-01T00:00:00+00:00"
    with seed_v27(path) as connection:
        ids = {}
        for key, parent_key, name in [
            # 两个分支的目标名相同（同名父目录的不同实例），其中一组的编号 2 撞上另一组的基础名
            ("a", None, "甲"), ("ab", "a", "乙"), ("ab2", "a", "乙 2"),
            ("z", None, "丙"), ("za", "z", "甲"), ("zab", "za", "乙"), ("zab2", "za", "乙 2"),
            # 后缀编号 2 已被既有的一级目录占用
            ("c", None, "丁"), ("cd", "c", "戊"),
            ("g", None, "己"), ("gc", "g", "丁"), ("gcd", "gc", "戊"),
            ("taken2", None, "丁 · 戊 2"),
        ]:
            ids[key] = f"folder-{key}"
            parent = ids[parent_key] if parent_key else ROOT
            connection.execute("INSERT INTO document_folders VALUES (?,?,?,?,?)",
                               (ids[key], parent, name, stamp, stamp))
    db.migrate(path)
    db.migrate(path)  # 幂等
    with closing(db.connect(path)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 28
        rows = {row["id"]: (row["parent_id"], row["name"])
                for row in connection.execute("SELECT * FROM document_folders")}
        assert rows == {
            ROOT: (None, "全部文档"),
            ids["a"]: (ROOT, "甲"), ids["ab"]: (ROOT, "甲 · 乙 3"),
            # 基础名「甲 · 乙 2」自身被占用：第一个可用候选是在其后追加编号
            ids["ab2"]: (ROOT, "甲 · 乙 2 2"),
            ids["z"]: (ROOT, "丙"), ids["za"]: (ROOT, "丙 · 甲"),
            ids["zab"]: (ROOT, "甲 · 乙"), ids["zab2"]: (ROOT, "甲 · 乙 2"),
            ids["c"]: (ROOT, "丁"), ids["cd"]: (ROOT, "丁 · 戊"),
            ids["g"]: (ROOT, "己"), ids["gc"]: (ROOT, "己 · 丁"), ids["gcd"]: (ROOT, "丁 · 戊 3"),
            ids["taken2"]: (ROOT, "丁 · 戊 2"),
        }
    assert len(list((path.parent / "backups").iterdir())) == 1


def test_upgrade_from_v27_flattens_nested_folders(tmp_path):
    settings, _ = prepare(tmp_path)
    path = settings.data_dir / "mini-paw.sqlite3"
    migrations = sorted(Path("server/storage/migrations").glob("[0-9][0-9][0-9]_*.sql"))
    path.parent.mkdir()
    stamp = "2026-11-01T00:00:00+00:00"
    with sqlite3.connect(path) as connection:
        for file in migrations[:27]:  # 一级化迁移前的版本 001–027
            connection.executescript(file.read_text())
        connection.execute("PRAGMA user_version=27")
        ids = {}
        for key, parent_key, name in [
            ("project", None, "项目"), ("meeting", "project", "会议"), ("minutes", "meeting", "纪要"),
            ("dept", None, "部门"), ("report_a", "project", "报告"), ("report_b", "dept", "报告"),
            ("existing", None, "项目 · 会议"),  # 已有一级目录与「会议」的提升名冲突
            ("long_parent", None, "长" * 55), ("long_child", "long_parent", "尾" * 7),
            ("clash", None, "长" * 55 + " · " + "尾" * 7),  # 已有一级目录与提升后的长名冲突
            ("wide", None, "宽" * 58), ("wide_a", "wide", "甲" * 20), ("wide_b", "wide", "甲" * 20 + "乙"),
            # 两个不同的目标名（81/82 字符）截断后相同：必须判为重名并分别编号
        ]:
            ids[key] = f"folder-{key}"
            parent = ids[parent_key] if parent_key else ROOT
            connection.execute("INSERT INTO document_folders VALUES (?,?,?,?,?)",
                               (ids[key], parent, name, stamp, stamp))
        connection.execute("INSERT INTO documents (id,relative_path,tags,folder_id,display_name) "
                           "VALUES ('doc-live','纪要.md','[]',?,'纪要.md')", (ids["minutes"],))
        connection.execute("INSERT INTO documents (id,relative_path,tags,folder_id,display_name,trashed_at) "
                           "VALUES ('doc-trash','废稿.md','[]',?,'废稿.md','2026-11-02T00:00:00+00:00')", (ids["minutes"],))
    db.migrate(path)
    db.migrate(path)  # 幂等：第二次不再产生备份
    long_desired = "长" * 55 + " · " + "尾" * 7
    with closing(db.connect(path)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 28
        rows = {row["id"]: (row["parent_id"], row["name"]) for row in connection.execute("SELECT * FROM document_folders")}
        assert rows == {
            ROOT: (None, "全部文档"),
            ids["project"]: (ROOT, "项目"),
            ids["meeting"]: (ROOT, "项目 · 会议 2"),  # 与既有「项目 · 会议」重名追加编号
            ids["minutes"]: (ROOT, "会议 · 纪要"),
            ids["dept"]: (ROOT, "部门"),
            ids["report_a"]: (ROOT, "项目 · 报告"),  # 不同分支同名：旧路径保留辨识度
            ids["report_b"]: (ROOT, "部门 · 报告"),
            ids["existing"]: (ROOT, "项目 · 会议"),
            ids["long_parent"]: (ROOT, "长" * 55),
            ids["long_child"]: (ROOT, "长" * 55 + " · " + "尾" * 2),  # 截断到 60 字符，与 65 字符的既有名不冲突
            ids["clash"]: (ROOT, long_desired),
            ids["wide"]: (ROOT, "宽" * 58),
            ids["wide_a"]: (ROOT, "宽" * 58 + " 2"),  # 与 wide_b 截断后同名：按旧路径顺序分别编号
            ids["wide_b"]: (ROOT, "宽" * 58 + " 3"),
        }
        assert len(rows[ids["long_child"]][1]) == 60
        # 提升不改文件夹 ID：活跃与回收站资料都仍指向原 ID。
        assert tuple(connection.execute("SELECT folder_id,trashed_at FROM documents WHERE id='doc-live'").fetchone()) == \
               (ids["minutes"], None)
        assert tuple(connection.execute("SELECT folder_id,trashed_at FROM documents WHERE id='doc-trash'").fetchone()) == \
               (ids["minutes"], "2026-11-02T00:00:00+00:00")
    assert len(list((path.parent / "backups").iterdir())) == 1


def test_document_move_rules(tmp_path):
    settings, source = prepare(tmp_path)
    (source / "甲.md").write_text("a", encoding="utf-8")
    (source / "乙.md").write_text("b", encoding="utf-8")
    home = folder(settings, "常驻夹")
    elsewhere = folder(settings, "另一夹")
    with client_for(settings) as client:
        first = archive(client, "甲.md", home["id"]).json()
        second = archive(client, "乙.md", elsewhere["id"]).json()
        with closing(sqlite3.connect(settings.data_dir / "mini-paw.sqlite3")) as connection:
            connection.execute("UPDATE documents SET display_name='甲.md', active_version_id='ver-1', tags='[\"旧\"]' "
                               "WHERE id=?", (second["id"],))
            connection.commit()
        conflict = client.patch(f"/api/documents/{second['id']}", json={"folder_id": home["id"]}, headers=HEADERS)
        assert conflict.status_code == 409  # 目标目录已有同名显示名
        assert conflict.json()["error"]["code"] == "display_name_conflict"
        assert conflict.json()["error"]["message"] == "目标文件夹已有同名资料。"
        with closing(db.connect(settings.data_dir / "mini-paw.sqlite3")) as connection:
            row = dict(connection.execute("SELECT folder_id,tags,active_version_id,trashed_at FROM documents WHERE id=?",
                                          (second["id"],)).fetchone())
            assert row == {"folder_id": elsewhere["id"], "tags": '["旧"]', "active_version_id": "ver-1", "trashed_at": None}
        moved = client.patch(f"/api/documents/{second['id']}", json={"folder_id": home["id"], "tags": ["新"]}, headers=HEADERS)
        assert moved.status_code == 409  # 原名仍占用，依旧拒绝
        unfiled = client.patch(f"/api/documents/{first['id']}", json={"folder_id": ROOT}, headers=HEADERS)
        assert unfiled.status_code == 200 and unfiled.json()["folder_id"] is None  # 根 ID = 未分类（存 NULL）
        moved = client.patch(f"/api/documents/{second['id']}", json={"folder_id": home["id"], "tags": ["新"]}, headers=HEADERS)
        assert moved.status_code == 200  # 腾出同名后可与新标签一并移动
        assert moved.json()["folder_id"] == home["id"] and moved.json()["tags"] == ["新"]
        assert moved.json()["active_version_id"] == "ver-1"  # 移动不动活跃版本
        unknown = client.patch(f"/api/documents/{first['id']}", json={"folder_id": str(uuid4())}, headers=HEADERS)
        assert unknown.status_code == 404
        assert unknown.json()["error"]["message"] == "找不到目标文件夹。"
        tags_only = client.patch(f"/api/documents/{first['id']}", json={"tags": ["随手"]}, headers=HEADERS)
        assert tags_only.status_code == 200 and tags_only.json()["folder_id"] is None


def test_concurrent_moves_cannot_share_display_name(tmp_path):
    settings, source = prepare(tmp_path)
    (source / "并发甲.md").write_text("a", encoding="utf-8")
    (source / "并发乙.md").write_text("b", encoding="utf-8")
    target = folder(settings, "并发夹")
    with client_for(settings) as client:
        first = archive(client, "并发甲.md").json()
        second = archive(client, "并发乙.md").json()
    with closing(sqlite3.connect(settings.data_dir / "mini-paw.sqlite3")) as connection:
        connection.execute("UPDATE documents SET display_name='撞名' WHERE id IN (?,?)", (first["id"], second["id"]))
        connection.commit()

    def move(document_id):
        with client_for(settings) as client:
            return client.patch(f"/api/documents/{document_id}", json={"folder_id": target["id"]}, headers=HEADERS)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [response.status_code for response in pool.map(move, [first["id"], second["id"]])]
    assert sorted(results) == [200, 409]  # 写事务串行化：只有一个移动能占用同名
    with closing(db.connect(settings.data_dir / "mini-paw.sqlite3")) as connection:
        assert connection.execute(
            "SELECT COUNT(*) FROM documents WHERE trashed_at IS NULL AND folder_id=? AND display_name='撞名'",
            (target["id"],)).fetchone()[0] == 1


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
    pytest.param("POST", "", {"name": "省略父级"}, 201, id="201 omitted parent"),
    pytest.param("POST", "", {"parent_id": ROOT, "name": ""}, 422, id="422 empty name"),
    pytest.param("POST", "", {"parent_id": ROOT}, 422, id="422 missing name"),
    pytest.param("POST", "", {"parent_id": str(uuid4()), "name": "孤儿"}, 422, id="422 non-root parent"),
    pytest.param("POST", "", {"parent_id": ROOT, "name": "矩阵", "extra": "x"}, 422, id="422 extra field"),
])
def test_every_folder_response_is_no_store(tmp_path, method, path, body, status):
    """每种结果都不缓存；正文校验的 422 由全局校验处理器产生，只有中间件能给它带上响应头。"""
    settings, _ = prepare(tmp_path)
    with client_for(settings) as client:
        response = client.request(method, BASE + path.format(root=ROOT, missing=uuid4()), json=body, headers=HEADERS)
        documents = client.get("/api/documents")
    assert (response.status_code, response.headers["cache-control"]) == (status, "no-store")
    assert documents.headers["cache-control"] == "no-store"
