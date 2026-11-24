import json
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from server.briefs.repository import now
from server.storage.db import connect


def normalize_tags(tags: list[str]) -> list[str]:
    unique: list[str] = []
    for tag in tags:
        tag = tag.strip()
        if tag and tag not in unique:
            unique.append(tag)
    return unique[:10]


def _prompt(row) -> dict:
    prompt = dict(row)
    prompt["pinned"] = bool(prompt["pinned"])
    prompt["tags"] = json.loads(prompt.pop("tags_json"))
    return prompt


def create_prompt(db_path: Path, name: str, content: str, tags: list[str]) -> dict:
    id = str(uuid4())
    timestamp = now()
    normalized = normalize_tags(tags)
    with closing(connect(db_path)) as connection, connection:
        connection.execute(
            "INSERT INTO prompt_templates (id,name,content,tags_json,created_at,updated_at) VALUES (?,?,?,?,?,?)",
            (id, name, content, json.dumps(normalized, ensure_ascii=False), timestamp, timestamp),
        )
    return {"id": id, "name": name, "content": content, "tags": normalized,
            "created_at": timestamp, "updated_at": timestamp, "pinned": False}


def list_prompts(db_path: Path, q: str | None = None) -> list[dict]:
    with closing(connect(db_path)) as connection:
        if q:
            rows = connection.execute(
                "SELECT * FROM prompt_templates WHERE name LIKE ? OR content LIKE ? OR tags_json LIKE ? ORDER BY pinned DESC, updated_at DESC, id DESC",
                (f"%{q}%", f"%{q}%", f"%{q}%"),
            ).fetchall()
        else:
            rows = connection.execute(
                "SELECT * FROM prompt_templates ORDER BY pinned DESC, updated_at DESC, id DESC"
            ).fetchall()
    return [_prompt(row) for row in rows]


def get_prompt(db_path: Path, prompt_id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute("SELECT * FROM prompt_templates WHERE id=?", (prompt_id,)).fetchone()
    return _prompt(row) if row else None


def update_prompt(
    db_path: Path, prompt_id: str, *,
    name: str | None = None, content: str | None = None, tags: list[str] | None = None,
    pinned: bool | None = None,
) -> dict | None:
    assignments, params = [], []
    if name is not None:
        assignments.append("name=?")
        params.append(name)
    if content is not None:
        assignments.append("content=?")
        params.append(content)
    if tags is not None:
        assignments.append("tags_json=?")
        params.append(json.dumps(normalize_tags(tags), ensure_ascii=False))
    if pinned is not None:
        assignments.append("pinned=?")
        params.append(int(pinned))
    if not assignments:
        return get_prompt(db_path, prompt_id)
    params.extend([now(), prompt_id])
    with closing(connect(db_path)) as connection, connection:
        cursor = connection.execute(
            f"UPDATE prompt_templates SET {','.join(assignments)},updated_at=? WHERE id=?", params
        )
        if cursor.rowcount == 0:
            return None
    return get_prompt(db_path, prompt_id)


def delete_prompt(db_path: Path, prompt_id: str) -> bool:
    with closing(connect(db_path)) as connection, connection:
        cursor = connection.execute("DELETE FROM prompt_templates WHERE id=?", (prompt_id,))
    return cursor.rowcount > 0
