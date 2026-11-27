"""GitHub 缓存与仓库偏好：缓存页按 (connection_id, resource, query_key, page) 隔离的薄仓储。

items_json 固定 json.dumps(ensure_ascii=False, sort_keys=True)，便于比较与复用。
"""

import json
from contextlib import closing

from server.storage.db import connect
from server.trending.tracking import TRACKING_CAP

COLUMNS = ("items_json", "etag", "last_modified", "checked_at", "attempted_at", "next_page",
           "partial", "error_code", "next_allowed_at")


def _row(row) -> dict | None:
    if row is None:
        return None
    page = dict(row)
    page["items"] = json.loads(page["items_json"])
    return page


def get_page(db_path, connection_id: str, resource: str, query_key: str, page: int) -> dict | None:
    with closing(connect(db_path)) as db:
        return _row(db.execute(
            "SELECT * FROM github_cache_pages WHERE connection_id=? AND resource=? AND query_key=? AND page=?",
            (connection_id, resource, query_key, page)).fetchone())


def pages(db_path, connection_id: str, resource: str) -> list[dict]:
    with closing(connect(db_path)) as db:
        rows = db.execute(
            "SELECT * FROM github_cache_pages WHERE connection_id=? AND resource=? ORDER BY query_key, page",
            (connection_id, resource)).fetchall()
    return [page for page in map(_row, rows) if page is not None]


def put_page(db_path, connection_id: str, resource: str, query_key: str, page: int,
             verify_connection: bool = False, **fields) -> bool:
    """整行 upsert；未给出的字段沿用已有行（首次写入取默认值），不传 items 时保留旧正文。

    verify_connection=True 时，连接存在性核对与写入同在一个 BEGIN IMMEDIATE 事务里：
    解绑/换号与写入竞态时不会留下孤儿缓存行。返回 False 表示连接已不存在，未写入。
    """
    with closing(connect(db_path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        if verify_connection and db.execute("SELECT 1 FROM github_connection WHERE id=?",
                                            (connection_id,)).fetchone() is None:
            return False
        row = db.execute(
            "SELECT * FROM github_cache_pages WHERE connection_id=? AND resource=? AND query_key=? AND page=?",
            (connection_id, resource, query_key, page)).fetchone()
        current = dict(row) if row else {}
        current.pop("items", None)
        current.setdefault("items_json", "[]")
        merged = {column: current.get(column) for column in COLUMNS}
        merged["partial"] = merged["partial"] or 0
        for column, value in fields.items():
            if column == "items":
                merged["items_json"] = json.dumps(value, ensure_ascii=False, sort_keys=True)
            else:
                merged[column] = value
        db.execute(
            "INSERT INTO github_cache_pages (connection_id,resource,query_key,page," + ",".join(COLUMNS) + ") "
            "VALUES (?,?,?,?," + ",".join("?" * len(COLUMNS)) + ") "
            "ON CONFLICT(connection_id,resource,query_key,page) DO UPDATE SET " +
            ",".join(f"{column}=excluded.{column}" for column in COLUMNS),
            (connection_id, resource, query_key, page, *[merged[column] for column in COLUMNS]))
    return True


def delete_pages(db_path, connection_id: str, resource: str | None = None,
                 query_key: str | None = None) -> None:
    """query_key 精确匹配自身及其子键（activity 的 repo 行按 `repo:<id>/<kind>` 存放）。"""
    sql, params = "DELETE FROM github_cache_pages WHERE connection_id=?", [connection_id]
    if resource is not None:
        sql += " AND resource=?"
        params.append(resource)
    if query_key is not None:
        sql += " AND (query_key=? OR query_key LIKE ? || '/%')"
        params.extend((query_key, query_key))
    with closing(connect(db_path)) as db, db:
        db.execute(sql, params)


def purge_connection(db, connection_id: str) -> None:
    """调用方事务内执行：连接被解绑或替换时，清掉该连接的全部缓存页、仓库偏好与本地已读。"""
    db.execute("DELETE FROM github_cache_pages WHERE connection_id=?", (connection_id,))
    db.execute("DELETE FROM github_repo_preferences WHERE connection_id=?", (connection_id,))
    db.execute("DELETE FROM github_local_read WHERE connection_id=?", (connection_id,))


def tracked_repos(db_path, connection_id: str) -> list[dict]:
    with closing(connect(db_path)) as db:
        rows = db.execute(
            "SELECT repo_id,full_name,is_private FROM github_repo_preferences "
            "WHERE connection_id=? AND tracked=1 ORDER BY repo_id", (connection_id,)).fetchall()
    return [dict(row) for row in rows]


def preferences(db_path, connection_id: str) -> list[dict]:
    """全部偏好行（含未追踪仓库的标签/备注），供列表视图合并回显。"""
    with closing(connect(db_path)) as db:
        rows = db.execute(
            "SELECT repo_id,tracked,tags_json,note FROM github_repo_preferences "
            "WHERE connection_id=? ORDER BY repo_id", (connection_id,)).fetchall()
    return [{"repo_id": row[0], "tracked": bool(row[1]), "tags": json.loads(row[2]), "note": row[3]}
            for row in rows]


def local_reads(db_path, connection_id: str) -> dict[str, str]:
    """thread_id → 标已读时看到的 updated_at 版本。"""
    with closing(connect(db_path)) as db:
        rows = db.execute("SELECT thread_id,last_seen_updated_at FROM github_local_read "
                          "WHERE connection_id=?", (connection_id,)).fetchall()
    return {row[0]: row[1] for row in rows}


def mark_local_read(db_path, connection_id: str, thread_id: str, updated_at: str, read_at: str) -> None:
    with closing(connect(db_path)) as db, db:
        db.execute(
            "INSERT INTO github_local_read (connection_id,thread_id,last_seen_updated_at,read_at) VALUES(?,?,?,?) "
            "ON CONFLICT(connection_id,thread_id) DO UPDATE SET "
            "last_seen_updated_at=excluded.last_seen_updated_at,read_at=excluded.read_at",
            (connection_id, thread_id, updated_at, read_at))


def is_locally_read(reads: dict[str, str], item: dict) -> bool:
    """线程更新晚于已读记录版本时自动回到本地未读。"""
    seen = reads.get(str(item.get("id")))
    return seen is not None and seen >= item.get("updated_at", "")


def preference(db_path, connection_id: str, repo_id: int) -> dict | None:
    with closing(connect(db_path)) as db:
        row = db.execute("SELECT * FROM github_repo_preferences WHERE connection_id=? AND repo_id=?",
                         (connection_id, repo_id)).fetchone()
    return dict(row) if row else None


def put_preference(db_path, connection_id: str, repo_id: int, full_name: str, is_private: bool,
                   *, tracked: bool | None = None, tags: list[str] | None = None,
                   note: str | None = None, anonymous_count: int = 0) -> dict | None:
    """整行 upsert；未给出的字段沿用已有行。返回 RepoPreferences 视图，超 12 上限返回 None。

    配额检查（账号 tracked=1 + 匿名追踪）与写入在同一个 BEGIN IMMEDIATE 事务里，并发 PUT 不会双双放行。
    """
    with closing(connect(db_path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT * FROM github_repo_preferences WHERE connection_id=? AND repo_id=?",
                         (connection_id, repo_id)).fetchone()
        current = dict(row) if row else {}
        values = {"tracked": int(tracked if tracked is not None else current.get("tracked", 0)),
                  "tags_json": json.dumps(tags if tags is not None else json.loads(current.get("tags_json", "[]")),
                                          ensure_ascii=False),
                  "note": note if note is not None else current.get("note", "")}
        if values["tracked"] and not current.get("tracked"):
            total = db.execute("SELECT count(*) FROM github_repo_preferences "
                               "WHERE connection_id=? AND tracked=1", (connection_id,)).fetchone()[0]
            if total + anonymous_count >= TRACKING_CAP:
                return None
        db.execute(
            "INSERT INTO github_repo_preferences "
            "(connection_id,repo_id,full_name,is_private,tracked,tags_json,note) VALUES(?,?,?,?,?,?,?) "
            "ON CONFLICT(connection_id,repo_id) DO UPDATE SET full_name=excluded.full_name," 
            "is_private=excluded.is_private,tracked=excluded.tracked,tags_json=excluded.tags_json,note=excluded.note",
            (connection_id, repo_id, full_name, int(is_private), values["tracked"], values["tags_json"],
             values["note"]))
    return {"repo_id": repo_id, "full_name": full_name, "is_private": bool(is_private),
            "tracked": bool(values["tracked"]), "tags": json.loads(values["tags_json"]),
            "note": values["note"]}
