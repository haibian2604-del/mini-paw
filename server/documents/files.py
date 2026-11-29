import json
import os
import stat
import subprocess
import sys
from contextlib import contextmanager
from pathlib import Path
from typing import Literal, TypedDict

MAX_BYTES = 10 * 1024 * 1024
MAX_CHARS = 4000
PDF_TIMEOUT = 5
PDF_WORKER = Path(__file__).with_name("pdf_worker.py")

MESSAGES = {
    "invalid_name": "请选择资料目录中的 PDF 或 Markdown 文件",
    "source_unreadable": "文件不存在或无法读取",
    "source_too_large": "文件大小超过 10 MiB",
    "invalid_utf8": "Markdown 文件不是有效的 UTF-8 文本",
    "pdf_invalid": "PDF 损坏或无法解析",
    "pdf_encrypted": "PDF 已加密",
    "pdf_no_text": "PDF 没有可提取的文字，可能是扫描件",
    "pdf_too_many_pages": "PDF 超过 100 页",
    "pdf_resource_limit": "PDF 超出解析资源限制",
    "pdf_timeout": "PDF 解析超时",
}


class Source(TypedDict):
    name: str
    format: Literal["pdf", "md"]
    updated_at: float
    size: int


class SourceExcerpt(TypedDict):
    source_id: str
    name: str
    text: str
    truncated: bool


class SourceError(Exception):
    def __init__(self, code: str, name: str | None = None):
        self.code = code
        self.message = f"{name}：{MESSAGES[code]}" if name else MESSAGES[code]
        super().__init__(self.message)


@contextmanager
def open_directory(root: Path):
    directory = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        yield directory
    finally:
        os.close(directory)


def source_format(name: str) -> Literal["pdf", "md"]:
    if any(character in name for character in ("/", "\\", "\0")):
        raise SourceError("invalid_name")
    try:
        name.encode("utf-8")
    except UnicodeEncodeError:
        raise SourceError("invalid_name") from None
    match Path(name).suffix.lower():
        case ".pdf":
            return "pdf"
        case ".md":
            return "md"
        case _:
            raise SourceError("invalid_name")


def source_metadata(directory: int, name: str) -> Source:
    format_name = source_format(name)
    info = os.stat(name, dir_fd=directory, follow_symlinks=False)
    if not stat.S_ISREG(info.st_mode) or not os.access(name, os.R_OK, dir_fd=directory):
        raise SourceError("source_unreadable", name)
    return {"name": name, "format": format_name, "updated_at": info.st_mtime, "size": info.st_size}


def list_sources(root: Path) -> list[Source]:
    items: list[Source] = []
    try:
        with open_directory(root) as directory:
            for name in sorted(os.listdir(directory), key=lambda value: (value.casefold(), value)):
                try:
                    items.append(source_metadata(directory, name))
                except (OSError, SourceError):
                    continue
    except OSError:
        raise SourceError("source_unreadable") from None
    return items


def resolve_source(root: Path, name: str) -> Source:
    try:
        with open_directory(root) as directory:
            return source_metadata(directory, name)
    except OSError:
        raise SourceError("source_unreadable", name) from None


def read_source(directory: int, name: str) -> bytes:
    # Nonblocking open prevents a swapped-in FIFO from stalling the request.
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    with os.fdopen(fd, "rb") as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise SourceError("source_unreadable", name)
        if info.st_size > MAX_BYTES:
            raise SourceError("source_too_large", name)
        data = file.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise SourceError("source_too_large", name)
        return data


def extract_pdf(data: bytes, name: str, limit: int = MAX_CHARS) -> str:
    try:
        result = subprocess.run(
            [sys.executable, str(PDF_WORKER), str(limit)],
            input=data,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=PDF_TIMEOUT,
        )
    except subprocess.TimeoutExpired:
        raise SourceError("pdf_timeout", name) from None
    if result.returncode:
        raise SourceError("pdf_resource_limit" if result.returncode < 0 else "pdf_invalid", name)
    payload = json.loads(result.stdout)
    if "error" in payload:
        raise SourceError(payload["error"], name)
    return payload["text"]


def preview_sources(root: Path, names: list[str]) -> list[SourceExcerpt]:
    items: list[SourceExcerpt] = []
    try:
        with open_directory(root) as directory:
            for number, name in enumerate(names, start=1):
                try:
                    source = source_metadata(directory, name)
                    data = read_source(directory, name)
                except OSError:
                    raise SourceError("source_unreadable", name) from None

                if source["format"] == "pdf":
                    text = extract_pdf(data, name)
                else:
                    try:
                        text = data.decode("utf-8-sig")
                    except UnicodeDecodeError:
                        raise SourceError("invalid_utf8", name) from None
                items.append({
                    "source_id": f"S{number}",
                    "name": name,
                    "text": text[:MAX_CHARS],
                    "truncated": len(text) > MAX_CHARS,
                })
    except OSError:
        raise SourceError("source_unreadable") from None
    return items


CHUNK_TEXT_LIMIT = MAX_CHARS * 16


def chunks_from_text(text: str, limit: int = CHUNK_TEXT_LIMIT) -> dict:
    """把全文切成 ≤MAX_CHARS 的片段；空片段跳过，超限以 truncated 标记。"""
    bounded = text[:limit]
    chunks = [
        {"index": offset // MAX_CHARS + 1, "text": piece, "characters": len(piece)}
        for offset in range(0, len(bounded), MAX_CHARS)
        if (piece := bounded[offset:offset + MAX_CHARS]).strip()
    ]
    return {"items": chunks, "truncated": len(text) > limit}


def source_chunks(root: Path, name: str) -> dict:
    format_name = source_format(name)
    try:
        with open_directory(root) as directory:
            data = read_source(directory, name)
    except OSError:
        raise SourceError("source_unreadable", name) from None
    if format_name == "pdf":
        text = extract_pdf(data, name, CHUNK_TEXT_LIMIT)
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise SourceError("invalid_utf8", name) from None
    return chunks_from_text(text)
