"""Agent 文件变更建议：解析最终输出末尾的结构化变更块，写候选文件与待确认行；
确认后逐条应用为新建/修改版本或移入回收站，按幂等键重放原结果。"""

import json
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from server.briefs.repository import now
from server.documents.catalog import name_taken
from server.documents.files import SourceError
from server.documents.repository import get_document
from server.documents.versions import (
    active_text, document_fingerprint, read_version, version_fingerprint, write_candidate,
)
from server.storage.db import connect

BLOCK_MARKER = "```mini-paw-file-changes"
INVALID_NOTE = "已忽略 {count} 条无效的文件变更建议。"
CONVERTED_NOTE = "（原修改建议因未确认完整正文，已转为新建草稿）"
DRAFT_SUFFIX = "-修订草稿.md"
SKIP_CONFLICT = "目标文件夹已有同名资料。"
SKIP_STALE = "所选资料已变动，请重新确认。"
SKIP_TRASHED = "资料已在回收站。"
SKIP_MISSING = "候选版本文件缺失，请重新执行任务。"
SKIP_GONE = "资料不存在。"
MAX_NAME = 120
ITEM_KEYS = ("id", "operation", "document_id", "file_name", "reason", "status")


class ChangeInvalid(Exception):
    """提交的变更不属于该任务的待确认集合。"""


def split_block(text: str) -> tuple[str, dict | None]:
    """拆出结尾的变更围栏块：返回可见正文与解析出的 JSON（无块、围栏未闭合或 JSON 损坏时为 None）。"""
    before, sep, tail = text.rpartition(BLOCK_MARKER)
    if not sep:
        return text.rstrip(), None
    body, fence, _ = tail.rpartition("```")
    if not fence:
        return text.rstrip(), None
    try:
        payload = json.loads(body.strip())
    except ValueError:
        return before.rstrip(), None
    return before.rstrip(), payload if isinstance(payload, dict) else None


def record_proposals(db_path: Path, source_dir: Path, versions_dir: Path, task: dict,
                     sources: list[dict], final_text: str) -> str:
    """工作目录任务完成时解析最终输出：有效建议落待确认行（候选文件先落盘），无效条目丢弃并在结果中注明。
    返回应保存的任务结果文本。"""
    visible, payload = split_block(final_text)
    entries = payload.get("changes") if isinstance(payload, dict) else None
    if not isinstance(entries, list) or not entries:
        return visible
    confirmed = {source["document_id"]: source for source in sources}
    for source in sources:  # 真实模型只见 S1 式编号：别名与 UUID 双键索引；歧义别名置 None 永不命中
        alias = source.get("source_id")
        if not alias or alias == source["document_id"]:
            continue
        if alias not in confirmed:
            confirmed[alias] = source
        elif confirmed[alias] is not None and confirmed[alias]["document_id"] != source["document_id"]:
            confirmed[alias] = None
    accepted, invalid = [], 0
    proposed_names: set[str] = set()
    for entry in entries:
        change = _validate(db_path, source_dir, versions_dir, confirmed, entry)
        if change is None:
            invalid += 1
            continue
        if change["operation"] == "create_md":
            if change["file_name"] in proposed_names:  # 同批同名新建只保留第一条
                invalid += 1
                continue
            proposed_names.add(change["file_name"])
        # 修改建议的候选文件直接落在最终版本路径（{document_id}/{version_id}.md），应用时无需移动；新建还没有文档，先放 pending。
        if change["content"] is None:  # trash 没有候选文件
            change["candidate_key"] = None
        else:
            change["candidate_key"] = (f"{change['document_id']}/{uuid4()}.md" if change["document_id"]
                                        else f"pending/{change['id']}.md")
            try:
                write_candidate(versions_dir, change["candidate_key"], change.pop("content"))
            except OSError:
                invalid += 1
                continue
        accepted.append(change)
    if accepted:
        with closing(connect(db_path)) as connection, connection:
            connection.executemany(
                "INSERT INTO task_file_changes (id,task_id,operation,document_id,file_name,base_fingerprint,"
                "candidate_key,status,reason,idempotency_key,created_at) "
                "VALUES (:id,:task_id,:operation,:document_id,:file_name,:base_fingerprint,"
                ":candidate_key,'pending',:reason,NULL,:created_at)",
                [change | {"task_id": task["id"]} for change in accepted])
    if not invalid:
        return visible
    return f"{visible}\n\n{INVALID_NOTE.format(count=invalid)}"


def _validate(db_path: Path, source_dir: Path, versions_dir: Path, confirmed: dict, entry) -> dict | None:
    """单条建议校验：类型、范围（仅限已确认资料）、新建文件名安全性；仅片段修改转为修订草稿。"""
    if not isinstance(entry, dict):
        return None
    operation = entry.get("operation")
    reason = entry["reason"].strip()[:500] if isinstance(entry.get("reason"), str) else ""
    content = entry.get("content")
    if operation == "create_md":
        name = entry.get("file_name")
        if not _safe_name(name) or not isinstance(content, str) or not content:
            return None
        return _row("create_md", None, name, None, content, reason)
    if operation in ("modify_md", "trash"):
        fragment = confirmed.get(entry.get("document_id"))
        if fragment is None:
            return None
        document = get_document(db_path, fragment["document_id"])
        if document is None:
            return None
        fingerprint = document_fingerprint(document, db_path=db_path, source_dir=source_dir, versions_dir=versions_dir)
        if operation == "trash":
            return _row("trash", document["id"], fragment["name"], fingerprint, None, reason)
        # PDF 只支持回收；新建与修改仅限 Markdown。
        if document["relative_path"].lower().endswith(".pdf") or not isinstance(content, str) or not content:
            return None
        full = active_text(document, db_path=db_path, source_dir=source_dir, versions_dir=versions_dir)
        if len(fragment["text"]) >= len(full):  # 确认片段覆盖全文才允许修改
            return _row("modify_md", document["id"], fragment["name"], fingerprint, content, reason)
        stem = fragment["name"].removesuffix(".md")
        return _row("create_md", None, f"{stem}{DRAFT_SUFFIX}", None, content, CONVERTED_NOTE + reason)
    return None


def _safe_name(name) -> bool:
    """新建文件名必须是安全的单一路径段：无分隔符、无 ..、非亮点开头、.md 结尾、≤120 字符。"""
    if not isinstance(name, str) or not name.strip() or len(name) > MAX_NAME or name != name.strip():
        return False
    if name.startswith(".") or ".." in name or any(character in name for character in ("/", "\\", "\0")):
        return False
    return name.lower().endswith(".md")


def _row(operation: str, document_id: str | None, file_name: str, base_fingerprint: str | None,
         content: str | None, reason: str) -> dict:
    return {"id": str(uuid4()), "operation": operation, "document_id": document_id, "file_name": file_name,
            "base_fingerprint": base_fingerprint, "content": content, "reason": reason, "created_at": now()}


def _item(change: dict) -> dict:
    return {key: change[key] for key in ITEM_KEYS}


def list_changes(db_path: Path, source_dir: Path, versions_dir: Path, task_id: str) -> dict:
    with closing(connect(db_path)) as connection:
        rows = [dict(row) for row in connection.execute(
            "SELECT * FROM task_file_changes WHERE task_id=? ORDER BY created_at,id", (task_id,)).fetchall()]
    counts = {"pending": 0, "applied": 0}
    items = []
    for change in rows:
        if change["status"] in counts:
            counts[change["status"]] += 1
        item = _item(change)
        if change["operation"] == "modify_md":
            diff = _diff(db_path, source_dir, versions_dir, change)
            if diff is not None:
                item["diff"] = diff
        items.append(item)
    return {"items": items, "batch": counts}


def _diff(db_path: Path, source_dir: Path, versions_dir: Path, change: dict) -> dict | None:
    """修改建议的差异：before 为当前活跃内容，after 为候选版本内容。"""
    document = get_document(db_path, change["document_id"])
    if document is None or not change["candidate_key"]:
        return None
    try:
        return {"before": active_text(document, db_path=db_path, source_dir=source_dir, versions_dir=versions_dir),
                "after": read_version(versions_dir, change["candidate_key"])}
    except (OSError, SourceError):
        return None


def apply_changes(db_path: Path, source_dir: Path, versions_dir: Path, task: dict,
                  idempotency_key: str, change_ids: list[str]) -> dict:
    """逐条独立应用：任一变更失败只让它保持待处理，其余照常；同幂等键重放返回原结果。"""
    with closing(connect(db_path)) as connection:
        replayed = [dict(row) for row in connection.execute(
            "SELECT * FROM task_file_changes WHERE task_id=? AND idempotency_key=? AND status='applied' "
            "ORDER BY created_at,id", (task["id"], idempotency_key)).fetchall()]
    if replayed:
        return {"applied": [_item(change) for change in replayed], "skipped": [], "duplicate": True}
    marks = ",".join("?" * len(change_ids))
    with closing(connect(db_path)) as connection:
        rows = [dict(row) for row in connection.execute(
            f"SELECT * FROM task_file_changes WHERE task_id=? AND status='pending' AND id IN ({marks}) "
            "ORDER BY created_at,id", (task["id"], *change_ids)).fetchall()]
    if len(rows) != len(set(change_ids)):
        raise ChangeInvalid
    # 预检统一以批次开始时的资料状态为基准：同一批次内先应用的变更不影响后续复核。
    skipped: dict[str, str] = {}
    for change in rows:
        reason = _check(db_path, source_dir, versions_dir, task, change)
        if reason:
            skipped[change["id"]] = reason
    applied = []
    for change in rows:
        if change["id"] in skipped:
            continue
        if _apply_one(db_path, versions_dir, task["folder_id"], change, idempotency_key):
            applied.append(_item(change))
    return {"applied": applied, "skipped": [{"id": id, "reason": reason} for id, reason in skipped.items()]}


def _check(db_path: Path, source_dir: Path, versions_dir: Path, task: dict, change: dict) -> str | None:
    if change["operation"] == "create_md":
        with closing(connect(db_path)) as connection:
            if name_taken(connection, task["folder_id"], change["file_name"]):
                return SKIP_CONFLICT
    else:
        document = get_document(db_path, change["document_id"])
        if document is None:
            return SKIP_GONE
        if document["trashed_at"] is not None:
            return SKIP_TRASHED
        if document_fingerprint(document, db_path=db_path, source_dir=source_dir,
                                versions_dir=versions_dir) != (change["base_fingerprint"] or ""):
            return SKIP_STALE
    if change["candidate_key"] and not (versions_dir / change["candidate_key"]).is_file():
        return SKIP_MISSING
    return None


def _apply_one(db_path: Path, versions_dir: Path, task_folder: str, change: dict, idempotency_key: str) -> bool:
    """事务内先原子认领（pending→applying，并发同键请求只有一个成功），再写文件、版本行与状态；
    认领失败说明该变更已被并发请求应用，本轮不重复产生效果。"""
    stamp = now()
    if change["operation"] == "create_md":
        document_id, version_id = str(uuid4()), str(uuid4())
        content = read_version(versions_dir, change["candidate_key"])
        storage_key = f"{document_id}/{version_id}.md"
        write_candidate(versions_dir, storage_key, content)
        with closing(connect(db_path)) as connection, connection:
            if not _claim(connection, change):
                return False
            connection.execute(
                "INSERT INTO documents (id,relative_path,tags,folder_id,display_name) VALUES (?,?,'[]',?,?)",
                (document_id, f".agent/{document_id}.md", task_folder, change["file_name"]))
            connection.execute(
                "INSERT INTO document_versions (id,document_id,fingerprint,storage_key,created_at) VALUES (?,?,?,?,?)",
                (version_id, document_id, version_fingerprint(content), storage_key, stamp))
            connection.execute("UPDATE documents SET active_version_id=? WHERE id=?", (version_id, document_id))
            change["document_id"] = document_id  # 幂等重放依赖行内持久化的 document_id
            _mark_applied(connection, change, idempotency_key, stamp)
        return True
    elif change["operation"] == "modify_md":
        content = read_version(versions_dir, change["candidate_key"])
        # 候选文件已按最终路径预写，版本 ID 即路径 stem。
        version_id = Path(change["candidate_key"]).stem
        with closing(connect(db_path)) as connection, connection:
            if not _claim(connection, change):
                return False
            connection.execute(
                "INSERT INTO document_versions (id,document_id,fingerprint,storage_key,created_at) VALUES (?,?,?,?,?)",
                (version_id, change["document_id"], version_fingerprint(content), change["candidate_key"], stamp))
            connection.execute("UPDATE documents SET active_version_id=? WHERE id=?",
                               (version_id, change["document_id"]))
            _mark_applied(connection, change, idempotency_key, stamp)
        return True
    else:
        with closing(connect(db_path)) as connection, connection:
            if not _claim(connection, change):
                return False
            connection.execute("UPDATE documents SET trashed_at=? WHERE id=?", (stamp, change["document_id"]))
            _mark_applied(connection, change, idempotency_key, stamp)
        return True


def _claim(connection, change: dict) -> bool:
    return connection.execute(
        "UPDATE task_file_changes SET status='applying' WHERE id=? AND status='pending'", (change["id"],)).rowcount > 0


def _mark_applied(connection, change: dict, idempotency_key: str, stamp: str) -> None:
    connection.execute(
        "UPDATE task_file_changes SET status='applied',idempotency_key=?,applied_at=?,document_id=? WHERE id=?",
        (idempotency_key, stamp, change["document_id"], change["id"]))
