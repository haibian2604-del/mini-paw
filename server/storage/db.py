import sqlite3
from contextlib import closing
from pathlib import Path

MIGRATIONS = Path(__file__).with_name("migrations")


def connect(db_path: Path) -> sqlite3.Connection:
    connection = sqlite3.connect(db_path)
    connection.execute("PRAGMA foreign_keys = ON")
    connection.row_factory = sqlite3.Row
    return connection


def migrate(db_path: Path) -> None:
    with closing(connect(db_path)) as connection, connection:
        current = connection.execute("PRAGMA user_version").fetchone()[0]
        migrations = sorted(MIGRATIONS.glob("[0-9][0-9][0-9]_*.sql"))
        for migration in migrations:
            version = int(migration.name.split("_", 1)[0])
            if version <= current:
                continue
            if version != current + 1:
                raise ValueError("Missing database migration")
            sql = migration.read_text(encoding="utf-8")
            connection.executescript(
                f"BEGIN IMMEDIATE;\n{sql}\nPRAGMA user_version = {version};\nCOMMIT;"
            )
            current = version
