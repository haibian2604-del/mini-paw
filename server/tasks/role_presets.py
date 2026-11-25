import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from server.briefs.repository import now
from server.storage.db import connect

KEYS = "id,name,instructions,created_at,updated_at,tag,icon,is_default AS isDefault"


class PresetExists(Exception):
    """名称与已有预设重复，由唯一约束判定。"""


def list_presets(db_path: Path) -> list[dict]:
    with closing(connect(db_path)) as connection:
        rows = connection.execute(
            f"SELECT {KEYS} FROM task_role_presets ORDER BY created_at DESC, id DESC"
        ).fetchall()
    return [{**dict(row), "isDefault": bool(row["isDefault"])} for row in rows]


def create_preset(db_path: Path, name: str, instructions: str, tag: str = "", is_default: bool = False, icon: str = "") -> dict:
    id = str(uuid4())
    timestamp = now()
    with closing(connect(db_path)) as connection, connection:
        try:
            if is_default:
                connection.execute("UPDATE task_role_presets SET is_default=0 WHERE is_default=1")
            connection.execute(
                "INSERT INTO task_role_presets (id,name,instructions,created_at,updated_at,tag,icon,is_default) VALUES (?,?,?,?,?,?,?,?)",
                (id, name, instructions, timestamp, timestamp, tag, icon, is_default),
            )
        except sqlite3.IntegrityError as exc:
            raise PresetExists from exc
    return get_preset(db_path, id)


def get_preset(db_path: Path, id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute(f"SELECT {KEYS} FROM task_role_presets WHERE id=?", (id,)).fetchone()
    return {**dict(row), "isDefault": bool(row["isDefault"])} if row else None


def update_preset(db_path: Path, id: str, name: str, instructions: str, tag: str | None = None, is_default: bool | None = None, icon: str | None = None) -> dict | None:
    """ID 不存在时返回 None；改名与其他预设重名时抛 PresetExists。"""
    with closing(connect(db_path)) as connection, connection:
        try:
            connection.execute("BEGIN IMMEDIATE")
            if connection.execute("SELECT 1 FROM task_role_presets WHERE id=?", (id,)).fetchone() is None:
                return None
            if is_default:
                connection.execute("UPDATE task_role_presets SET is_default=0 WHERE is_default=1 AND id!=?", (id,))
            cursor = connection.execute(
                "UPDATE task_role_presets SET name=?,instructions=?,updated_at=?,tag=COALESCE(?,tag),icon=COALESCE(?,icon),is_default=COALESCE(?,is_default) WHERE id=?",
                (name, instructions, now(), tag, icon, is_default, id),
            )
        except sqlite3.IntegrityError as exc:
            raise PresetExists from exc
        if cursor.rowcount == 0:
            return None
    return get_preset(db_path, id)


def delete_preset(db_path: Path, id: str) -> bool:
    with closing(connect(db_path)) as connection, connection:
        cursor = connection.execute("DELETE FROM task_role_presets WHERE id=?", (id,))
    return cursor.rowcount > 0
