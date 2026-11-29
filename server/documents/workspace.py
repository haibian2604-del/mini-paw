"""Agent 工作目录：范围解析、本机关键词推荐与确认片段的版本校验。云模型只收到用户确认的片段。"""

import hashlib
import re
from contextlib import closing
from pathlib import Path

from server.documents.files import MAX_CHARS, SourceError, resolve_source, source_chunks
from server.documents.folders import ROOT_ID, descendants
from server.storage.db import connect

STALE_MESSAGE = "所选资料已变动，请重新确认。"
MAX_FRAGMENTS = 4


class WorkspaceStale(Exception):
    """确认的片段已失效：资料被编辑、移出范围或进入回收站。"""


def scope_ids(connection, folder_id: str, include_descendants: bool) -> set[str]:
    ids = {folder_id}
    if include_descendants:
        ids |= descendants(connection, folder_id)
    return ids


def scoped_documents(db_path: Path, folder_id: str, include_descendants: bool) -> dict[str, dict]:
    """范围内未进回收站的资料；folder_id 为 NULL 的历史资料按根目录处理。"""
    with closing(connect(db_path)) as connection:
        ids = scope_ids(connection, folder_id, include_descendants)
        marks = ",".join("?" * len(ids))
        condition = " OR folder_id IS NULL" if ROOT_ID in ids else ""
        rows = connection.execute(
            f"SELECT * FROM documents WHERE trashed_at IS NULL AND (folder_id IN ({marks}){condition})",
            sorted(ids),
        ).fetchall()
    return {row["id"]: dict(row) for row in rows}


def document_fragment(root: Path, relative_path: str) -> tuple[float, str]:
    """当前文件版本（mtime）与首块片段文本；不可读或解析失败抛 SourceError。"""
    source = resolve_source(root, relative_path)
    chunks = source_chunks(root, relative_path)["items"]
    return source["updated_at"], (chunks[0]["text"] if chunks else "")


def fragment_fingerprint(document_id: str, updated_at: float, text: str) -> str:
    return hashlib.sha256(f"{document_id}|{updated_at}|{text}".encode()).hexdigest()[:32]


def _terms(goal: str) -> set[str]:
    lowered = goal.casefold()
    terms = set(re.findall(r"[a-z0-9][a-z0-9_.\-]+", lowered))
    for run in re.findall(r"[\u4e00-\u9fff]{2,}", lowered):
        terms.update(run[index:index + 2] for index in range(len(run) - 1))
    return terms


def suggest_fragments(db_path: Path, root: Path, folder_id: str, include_descendants: bool, goal: str) -> dict:
    """本机关键词匹配：目标词与（显示名/路径 + 现有提取片段）的重合度排序，最多 4 份、每份 ≤4000 字符。"""
    terms = _terms(goal)
    if not terms:
        return {"fragments": [], "total_matched": 0, "truncated": False}
    matches: list[tuple[int, str, dict, str]] = []
    for document in scoped_documents(db_path, folder_id, include_descendants).values():
        try:
            stamp, text = document_fragment(root, document["relative_path"])
        except SourceError:
            continue  # 不可读资料排除
        if not text:
            continue
        name = document["display_name"] or document["relative_path"]
        haystack = f"{name}\n{document['relative_path']}\n{text}".casefold()
        score = sum(1 for term in terms if term in haystack)
        if score:
            matches.append((score, document["relative_path"], document, stamp, text))
    # ponytail: 全量 O(文档数×词数) 扫描，本机资料量级足够；分词倒排索引等匹配变慢后再加。
    matches.sort(key=lambda item: (-item[0], item[1]))
    fragments = []
    for index, (_, _, document, stamp, text) in enumerate(matches[:MAX_FRAGMENTS], start=1):
        fragments.append({
            "source_id": f"S{index}",
            "document_id": document["id"],
            "document_name": document["display_name"] or document["relative_path"],
            "text": text[:MAX_CHARS],
            "fingerprint": fragment_fingerprint(document["id"], stamp, text[:MAX_CHARS]),
        })
    return {"fragments": fragments, "total_matched": len(matches), "truncated": len(matches) > MAX_FRAGMENTS}


def validate_confirmed(db_path: Path, root: Path, folder_id: str, include_descendants: bool,
                       fragments: list[dict]) -> list[dict]:
    """逐条复核确认片段（在范围内、未进回收站、可读且版本指纹一致）；全部通过返回补充名称的片段，任一失效抛 WorkspaceStale。"""
    documents = scoped_documents(db_path, folder_id, include_descendants)
    enriched = []
    for fragment in fragments:
        document = documents.get(fragment["document_id"])
        if document is None:
            raise WorkspaceStale
        try:
            stamp, text = document_fragment(root, document["relative_path"])
        except SourceError:
            raise WorkspaceStale from None
        text = text[:MAX_CHARS]
        if not text or fragment_fingerprint(document["id"], stamp, text) != fragment["fingerprint"]:
            raise WorkspaceStale
        enriched.append({**fragment, "name": document["display_name"] or document["relative_path"],
                         "text": text})  # 以服务端复读的正文为准，不信客户端文本
    return enriched
