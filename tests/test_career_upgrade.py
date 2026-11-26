import sqlite3
from contextlib import closing
from pathlib import Path

import pytest

from server.storage import db


def test_upgrade_preserves_briefs_and_creates_backup(tmp_path):
    path = tmp_path / "mini-paw.sqlite3"
    with sqlite3.connect(path) as connection:
        connection.executescript(Path("server/storage/migrations/001_briefs.sql").read_text())
        connection.execute("PRAGMA user_version=1")
        connection.execute(
            "INSERT INTO brief_runs (id,topic,status,sources,model_id,result_markdown,created_at) VALUES ('old','topic','completed','[]','test','historic body','2026-11-22')"
        )
    db.migrate(path)
    db.migrate(path)
    with closing(db.connect(path)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 17
        assert connection.execute("SELECT result_markdown FROM brief_runs").fetchone()[0] == "historic body"
    backups = list((tmp_path / "backups").glob("*/mini-paw.sqlite3"))
    assert len(backups) == 1
    with sqlite3.connect(backups[0]) as backup:
        assert backup.execute("PRAGMA user_version").fetchone()[0] == 1
        assert backup.execute("SELECT result_markdown FROM brief_runs").fetchone()[0] == "historic body"


def test_failed_upgrade_can_retry_without_partial_schema(tmp_path, monkeypatch):
    path = tmp_path / "mini-paw.sqlite3"
    with sqlite3.connect(path) as connection:
        connection.executescript(Path("server/storage/migrations/001_briefs.sql").read_text())
        connection.execute("PRAGMA user_version=1")
    migrations = tmp_path / "migrations"
    migrations.mkdir()
    bad = migrations / "002_fail.sql"
    bad.write_text("CREATE TABLE partial(id TEXT); INVALID SQL;")
    monkeypatch.setattr(db, "MIGRATIONS", migrations)
    with pytest.raises(sqlite3.OperationalError):
        db.migrate(path)
    with closing(db.connect(path)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 1
        assert connection.execute("SELECT name FROM sqlite_master WHERE name='partial'").fetchone() is None
    bad.write_text("CREATE TABLE partial(id TEXT);")
    db.migrate(path)
    with closing(db.connect(path)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 2


def test_failed_snapshot_backup_is_not_published(tmp_path, monkeypatch):
    path = tmp_path / "mini-paw.sqlite3"
    with sqlite3.connect(path) as connection:
        connection.executescript(Path("server/storage/migrations/001_briefs.sql").read_text())
        connection.execute("PRAGMA user_version=1")
    (tmp_path / "resumes").mkdir()
    def fail(*args, **kwargs):
        raise OSError("disk full")
    monkeypatch.setattr(db.shutil, "copytree", fail)
    with pytest.raises(OSError):
        db.migrate(path)
    assert list((tmp_path / "backups").iterdir()) == []
    with sqlite3.connect(path) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 1
