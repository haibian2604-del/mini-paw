import json
from contextlib import closing
from pathlib import Path

from server.storage.db import connect


def decode_document(row) -> dict:
    document = dict(row)
    document["tags"] = json.loads(document["tags"])
    return document


def get_document(db_path: Path, id: str) -> dict | None:
    with closing(connect(db_path)) as connection:
        row = connection.execute("SELECT * FROM documents WHERE id=?", (id,)).fetchone()
    return decode_document(row) if row else None
