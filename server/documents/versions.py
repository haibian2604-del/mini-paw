"""统一活跃版本读取与版本指纹。应用管理的版本文件存放于 data_dir/versions/{document_id}/{version_id}.md，
storage_key 为相对 versions 根的路径；旧资料（无活跃版本）始终读本机原文件，行为逐字节一致。"""

import hashlib
from contextlib import closing
from pathlib import Path

from server.documents.files import (
    CHUNK_TEXT_LIMIT, SourceError, chunks_from_text, extract_pdf, open_directory, read_source, resolve_source,
    source_format,
)
from server.storage.db import connect

PENDING_DIR = "pending"


def fragment_fingerprint(document_id: str, stamp, text: str) -> str:
    """片段指纹：资料 ID、版本标识（旧资料为源文件 mtime）与首块正文共同决定。"""
    return hashlib.sha256(f"{document_id}|{stamp}|{text}".encode()).hexdigest()[:32]


def version_fingerprint(content: str) -> str:
    return hashlib.sha256(content.encode()).hexdigest()[:32]


def active_version(db_path: Path, document: dict) -> dict | None:
    if not document.get("active_version_id"):
        return None
    with closing(connect(db_path)) as connection:
        row = connection.execute(
            "SELECT id, fingerprint, storage_key FROM document_versions WHERE id=? AND document_id=?",
            (document["active_version_id"], document["id"])).fetchone()
    return dict(row) if row else None


def write_candidate(versions_dir: Path, key: str, content: str) -> None:
    """写入版本/候选文件（先写文件、后动数据库的顺序由调用方保证；失败留下的孤儿文件无害）。"""
    path = versions_dir / key
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")


def read_version(versions_dir: Path, key: str) -> str:
    return (versions_dir / key).read_text(encoding="utf-8-sig")


def _full_source_text(source_dir: Path, name: str) -> str:
    """本机原文件全文（现有读取器：Markdown 解码、PDF 提取），不可读抛 SourceError。"""
    format_name = source_format(name)
    try:
        with open_directory(source_dir) as directory:
            data = read_source(directory, name)
        if format_name == "pdf":
            return extract_pdf(data, name, CHUNK_TEXT_LIMIT)
        return data.decode("utf-8-sig")
    except OSError:
        raise SourceError("source_unreadable", name) from None
    except UnicodeDecodeError:
        raise SourceError("invalid_utf8", name) from None


def active_text(document: dict, *, db_path: Path, source_dir: Path, versions_dir: Path) -> str:
    """统一活跃版本读取：有活跃版本读应用管理的版本文件，否则读本机原文件全文。"""
    version = active_version(db_path, document)
    if version is not None:
        return read_version(versions_dir, version["storage_key"])
    return _full_source_text(source_dir, document["relative_path"])


def document_fragment(document: dict, *, db_path: Path, source_dir: Path, versions_dir: Path) -> tuple:
    """活跃内容的首块片段与其版本标识（旧资料为源文件 mtime，版本化为版本内容指纹）；不可读抛 SourceError。"""
    version = active_version(db_path, document)
    if version is not None:
        stamp = version["fingerprint"]
    else:
        stamp = resolve_source(source_dir, document["relative_path"])["updated_at"]
    chunks = chunks_from_text(active_text(document, db_path=db_path, source_dir=source_dir,
                                          versions_dir=versions_dir))["items"]
    return stamp, (chunks[0]["text"] if chunks else "")


def document_fingerprint(document: dict, *, db_path: Path, source_dir: Path, versions_dir: Path) -> str:
    """当前活跃内容的指纹：提议的 base_fingerprint 与应用复核共用同一方案。"""
    version = active_version(db_path, document)
    if version is not None:
        return version["fingerprint"]
    stamp, text = document_fragment(document, db_path=db_path, source_dir=source_dir, versions_dir=versions_dir)
    return fragment_fingerprint(document["id"], stamp, text)
