"""GitHub 缓存与仓库偏好：缓存页按 (connection_id, resource, query_key, page) 隔离的薄仓储。

items_json 固定 json.dumps(ensure_ascii=False, sort_keys=True)，便于比较与复用。
"""

import json
from contextlib import closing

from server.storage.db import connect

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


def put_page(db_path, connection_id: str, resource: str, query_key: str, page: int, **fields) -> None:
    """整行 upsert；未给出的字段沿用已有行（首次写入取默认值），不传 items 时保留旧正文。"""
    current = dict(get_page(db_path, connection_id, resource, query_key, page) or {})
    current.pop("items", None)
    current.setdefault("items_json", "[]")
    merged = {column: current.get(column) for column in COLUMNS}
    merged["partial"] = merged["partial"] or 0
    for column, value in fields.items():
        if column == "items":
            merged["items_json"] = json.dumps(value, ensure_ascii=False, sort_keys=True)
        else:
            merged[column] = value
    with closing(connect(db_path)) as db, db:
        db.execute(
            "INSERT INTO github_cache_pages (connection_id,resource,query_key,page," + ",".join(COLUMNS) + ") "
            "VALUES (?,?,?,?," + ",".join("?" * len(COLUMNS)) + ") "
            "ON CONFLICT(connection_id,resource,query_key,page) DO UPDATE SET " +
            ",".join(f"{column}=excluded.{column}" for column in COLUMNS),
            (connection_id, resource, query_key, page, *[merged[column] for column in COLUMNS]))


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


def tracked_repos(db_path, connection_id: str) -> list[dict]:
    with closing(connect(db_path)) as db:
        rows = db.execute(
            "SELECT repo_id,full_name,is_private FROM github_repo_preferences "
            "WHERE connection_id=? AND tracked=1 ORDER BY repo_id", (connection_id,)).fetchall()
    return [dict(row) for row in rows]


def cache_counts(db_path, connection_id: str) -> dict[str, dict]:
    """各资源的轻量汇总（不含 items 正文），供列表跨页聚合与 summary 使用。"""
    counts: dict[str, dict] = {}
    with closing(connect(db_path)) as db:
        rows = db.execute(
            "SELECT resource, partial, error_code, checked_at FROM github_cache_pages WHERE connection_id=?",
            (connection_id,)).fetchall()
    for row in rows:
        entry = counts.setdefault(row["resource"], {"pages": 0, "partial": False, "error": None, "checked_at": None})
        entry["pages"] += 1
        entry["partial"] = entry["partial"] or bool(row["partial"])
        entry["error"] = entry["error"] or row["error_code"]
        if row["checked_at"] and (entry["checked_at"] is None or row["checked_at"] > entry["checked_at"]):
            entry["checked_at"] = row["checked_at"]
    return counts
