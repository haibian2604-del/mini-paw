import sqlite3
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from server.briefs.repository import now
from server.storage.db import connect

KEYS = "id,name,description,body,created_at,updated_at"


class SkillExists(Exception):
    """名称与已有 Skill 重复，由唯一约束判定。"""


def list_skills(db_path: Path) -> list[dict]:
    with closing(connect(db_path)) as connection:
        rows = connection.execute(f"SELECT {KEYS} FROM skills ORDER BY updated_at DESC, id DESC").fetchall()
    return [dict(row) for row in rows]


def create_skill(db_path: Path, name: str, description: str, body: str) -> dict:
    id = str(uuid4())
    timestamp = now()
    with closing(connect(db_path)) as connection, connection:
        try:
            connection.execute(
                "INSERT INTO skills (id,name,description,body,created_at,updated_at) VALUES (?,?,?,?,?,?)",
                (id, name, description, body, timestamp, timestamp),
            )
        except sqlite3.IntegrityError as exc:
            raise SkillExists from exc
    return get_skill(db_path, id)


def get_skill(db_path: Path, id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute(f"SELECT {KEYS} FROM skills WHERE id=?", (id,)).fetchone()
    return dict(row) if row else None


def update_skill(db_path: Path, id: str, name: str, description: str, body: str) -> dict | None:
    """ID 不存在时返回 None；改名与其他 Skill 重名时抛 SkillExists。"""
    with closing(connect(db_path)) as connection, connection:
        try:
            cursor = connection.execute(
                "UPDATE skills SET name=?,description=?,body=?,updated_at=? WHERE id=?",
                (name, description, body, now(), id),
            )
        except sqlite3.IntegrityError as exc:
            raise SkillExists from exc
        if cursor.rowcount == 0:
            return None
    return get_skill(db_path, id)


def delete_skill(db_path: Path, id: str) -> bool:
    with closing(connect(db_path)) as connection, connection:
        cursor = connection.execute("DELETE FROM skills WHERE id=?", (id,))
    return cursor.rowcount > 0
