import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from server.briefs.repository import now
from server.storage.db import connect

KEYS = "id,name,instructions,created_at,updated_at"


class PresetExists(Exception):
    """名称与已有预设重复，由唯一约束判定。"""


def list_presets(db_path: Path) -> list[dict]:
    with closing(connect(db_path)) as connection:
        rows = connection.execute(
            f"SELECT {KEYS} FROM task_role_presets ORDER BY created_at DESC, id DESC"
        ).fetchall()
    return [dict(row) for row in rows]


def create_preset(db_path: Path, name: str, instructions: str) -> dict:
    id = str(uuid4())
    timestamp = now()
    with closing(connect(db_path)) as connection, connection:
        try:
            connection.execute(
                "INSERT INTO task_role_presets (id,name,instructions,created_at,updated_at) VALUES (?,?,?,?,?)",
                (id, name, instructions, timestamp, timestamp),
            )
        except sqlite3.IntegrityError as exc:
            raise PresetExists from exc
    return {"id": id, "name": name, "instructions": instructions, "created_at": timestamp, "updated_at": timestamp}


def get_preset(db_path: Path, id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute(f"SELECT {KEYS} FROM task_role_presets WHERE id=?", (id,)).fetchone()
    return dict(row) if row else None


def update_preset(db_path: Path, id: str, name: str, instructions: str) -> dict | None:
    """ID 不存在时返回 None；改名与其他预设重名时抛 PresetExists。"""
    with closing(connect(db_path)) as connection, connection:
        try:
            cursor = connection.execute(
                "UPDATE task_role_presets SET name=?,instructions=?,updated_at=? WHERE id=?",
                (name, instructions, now(), id),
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
