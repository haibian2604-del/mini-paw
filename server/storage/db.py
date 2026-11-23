import sqlite3
import shutil
from datetime import datetime, timezone
from uuid import uuid4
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
        pending = [file for file in migrations if int(file.name.split("_", 1)[0]) > current]
        if current and pending:
            backup_name = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S") + "-" + uuid4().hex
            backups = db_path.parent / "backups"
            temporary = backups / (".pending-" + backup_name)
            temporary.mkdir(parents=True)
            try:
                with sqlite3.connect(temporary / db_path.name) as backup:
                    connection.backup(backup)
                snapshots = db_path.parent / "resumes"
                if snapshots.is_dir():
                    shutil.copytree(snapshots, temporary / "resumes", symlinks=True)
                temporary.rename(backups / backup_name)
            except BaseException:
                shutil.rmtree(temporary)
                raise
        for migration in pending:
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
