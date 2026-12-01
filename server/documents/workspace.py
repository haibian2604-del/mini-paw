"""Agent 工作目录：一级范围解析、本机关键词推荐与确认片段的版本校验。云模型只收到用户确认的片段。"""

import re
from contextlib import closing
from pathlib import Path

from server.documents.files import MAX_CHARS, SourceError
from server.documents.versions import document_fragment, fragment_fingerprint
from server.storage.db import connect

STALE_MESSAGE = "所选资料已变动，请重新确认。"
MAX_FRAGMENTS = 4


class WorkspaceStale(Exception):
    """确认的片段已失效：资料被编辑、移出范围或进入回收站。"""


def scoped_documents(db_path: Path, folder_id: str) -> dict[str, dict]:
    """一级范围内未进回收站的资料：只看直属该文件夹的资料，不做递归。"""
    with closing(connect(db_path)) as connection:
        rows = connection.execute(
            "SELECT * FROM documents WHERE trashed_at IS NULL AND folder_id=?", (folder_id,)).fetchall()
    return {row["id"]: dict(row) for row in rows}


def _terms(goal: str) -> set[str]:
    lowered = goal.casefold()
    terms = set(re.findall(r"[a-z0-9][a-z0-9_.\-]+", lowered))
    for run in re.findall(r"[\u4e00-\u9fff]{2,}", lowered):
        terms.update(run[index:index + 2] for index in range(len(run) - 1))
    return terms


def suggest_fragments(db_path: Path, root: Path, versions_dir: Path, folder_id: str, goal: str) -> dict:
    """本机关键词匹配：目标词与（显示名/路径 + 现有提取片段）的重合度排序，最多 4 份、每份 ≤4000 字符。"""
    terms = _terms(goal)
    if not terms:
        return {"fragments": [], "total_matched": 0, "truncated": False}
    matches: list[tuple[int, str, dict, str]] = []
    for document in scoped_documents(db_path, folder_id).values():
        try:
            stamp, text = document_fragment(document, db_path=db_path, source_dir=root, versions_dir=versions_dir)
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


def validate_confirmed(db_path: Path, root: Path, versions_dir: Path, folder_id: str,
                       fragments: list[dict]) -> list[dict]:
    """逐条复核确认片段（在一级范围内、未进回收站、可读且版本指纹一致）；全部通过返回补充名称的片段，任一失效抛 WorkspaceStale。"""
    documents = scoped_documents(db_path, folder_id)
    enriched = []
    for fragment in fragments:
        document = documents.get(fragment["document_id"])
        if document is None:
            raise WorkspaceStale
        try:
            stamp, text = document_fragment(document, db_path=db_path, source_dir=root, versions_dir=versions_dir)
        except SourceError:
            raise WorkspaceStale from None
        text = text[:MAX_CHARS]
        if not text or fragment_fingerprint(document["id"], stamp, text) != fragment["fingerprint"]:
            raise WorkspaceStale
        enriched.append({**fragment, "name": document["display_name"] or document["relative_path"],
                         "text": text})  # 以服务端复读的正文为准，不信客户端文本
    return enriched
