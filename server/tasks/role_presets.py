import json
import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from server.briefs.repository import now
from server.storage.db import connect

KEYS = "id,name,instructions,created_at,updated_at,tag,icon,is_default AS isDefault,boundary,skill_ids"


def public_role(row):
    return {**dict(row), "isDefault": bool(row["isDefault"]), "skill_ids": json.loads(row["skill_ids"])}


def validate_skills(connection, skill_ids):
    if len(skill_ids) != len(set(skill_ids)):
        raise ValueError("绑定 Skills 不可重复")
    for id in skill_ids:
        if connection.execute("SELECT 1 FROM skills WHERE id=?", (id,)).fetchone() is None:
            raise ValueError("绑定 Skill 已不存在，请重新选择")


class PresetExists(Exception):
    """名称与已有预设重复，由唯一约束判定。"""


def list_presets(db_path: Path) -> list[dict]:
    with closing(connect(db_path)) as connection:
        rows = connection.execute(
            f"SELECT {KEYS} FROM task_role_presets ORDER BY created_at DESC, id DESC"
        ).fetchall()
    return [public_role(row) for row in rows]


def create_preset(db_path: Path, name: str, instructions: str, tag: str = "", is_default: bool = False, icon: str = "", boundary: str = "", skill_ids: list[str] | None = None) -> dict:
    id = str(uuid4())
    timestamp = now()
    with closing(connect(db_path)) as connection, connection:
        try:
            validate_skills(connection, skill_ids or [])
            if is_default:
                connection.execute("UPDATE task_role_presets SET is_default=0 WHERE is_default=1")
            connection.execute(
                "INSERT INTO task_role_presets (id,name,instructions,created_at,updated_at,tag,icon,is_default,boundary,skill_ids) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (id, name, instructions, timestamp, timestamp, tag, icon, is_default, boundary, json.dumps(skill_ids or [])),
            )
        except sqlite3.IntegrityError as exc:
            raise PresetExists from exc
    return get_preset(db_path, id)


def get_preset(db_path: Path, id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute(f"SELECT {KEYS} FROM task_role_presets WHERE id=?", (id,)).fetchone()
    return public_role(row) if row else None


def update_preset(db_path: Path, id: str, name: str, instructions: str, tag: str | None = None, is_default: bool | None = None, icon: str | None = None, boundary: str | None = None, skill_ids: list[str] | None = None) -> dict | None:
    """ID 不存在时返回 None；改名与其他预设重名时抛 PresetExists。"""
    with closing(connect(db_path)) as connection, connection:
        try:
            connection.execute("BEGIN IMMEDIATE")
            if connection.execute("SELECT 1 FROM task_role_presets WHERE id=?", (id,)).fetchone() is None:
                return None
            if skill_ids is not None:
                validate_skills(connection, skill_ids)
            if is_default:
                connection.execute("UPDATE task_role_presets SET is_default=0 WHERE is_default=1 AND id!=?", (id,))
            cursor = connection.execute(
                "UPDATE task_role_presets SET name=?,instructions=?,updated_at=?,tag=COALESCE(?,tag),icon=COALESCE(?,icon),is_default=COALESCE(?,is_default),boundary=COALESCE(?,boundary),skill_ids=COALESCE(?,skill_ids) WHERE id=?",
                (name, instructions, now(), tag, icon, is_default, boundary, None if skill_ids is None else json.dumps(skill_ids), id),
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
