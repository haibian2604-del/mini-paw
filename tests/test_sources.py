import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

from server.app import create_app
from server.config import Settings

ORIGIN = "http://127.0.0.1:8000"


def write_pdf(path: Path, *, text: bool = False, pages: int = 1, encrypted: bool = False):
    writer = PdfWriter()
    for _ in range(pages):
        page = writer.add_blank_page(width=200, height=200)
        if text:
            page[NameObject("/Resources")] = DictionaryObject({
                NameObject("/Font"): DictionaryObject({
                    NameObject("/F1"): DictionaryObject({
                        NameObject("/Type"): NameObject("/Font"),
                        NameObject("/Subtype"): NameObject("/Type1"),
                        NameObject("/BaseFont"): NameObject("/Helvetica"),
                    })
                })
            })
            content = DecodedStreamObject()
            content.set_data(b"BT /F1 12 Tf 20 100 Td (Acceptance PDF) Tj ET")
            page.replace_contents(content)
    if encrypted:
        writer.encrypt("private")
    writer.write(path)


@pytest.fixture
def workspace(tmp_path):
    source = tmp_path / "sources"
    source.mkdir()
    settings = Settings(source_dir=source, data_dir=tmp_path / "data")
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        yield source, client


def preview(client, names):
    return client.post("/api/sources/preview", json={"names": names}, headers={"Origin": ORIGIN})


def test_previews_pdf_and_markdown_in_selection_order(workspace):
    source, client = workspace
    pdf = source / "fixture.pdf"
    markdown = source / "资料.md"
    write_pdf(pdf, text=True)
    markdown.write_text("甲" * 4001, encoding="utf-8")
    (source / "ignored.txt").touch()
    (source / "directory.md").mkdir()
    (source / "alias.pdf").symlink_to(pdf)
    assert client.get("/api/sources").json() == {
        "items": [{"name": pdf.name, "format": "pdf", "updated_at": pdf.stat().st_mtime, "size": pdf.stat().st_size}, {"name": markdown.name, "format": "md", "updated_at": markdown.stat().st_mtime, "size": markdown.stat().st_size}]
    }
    response = preview(client, [markdown.name, pdf.name])
    assert response.status_code == 200
    assert response.json()["items"] == [
        {"name": markdown.name, "source_id": "S1", "text": "甲" * 4000, "truncated": True},
        {"name": pdf.name, "source_id": "S2", "text": "Acceptance PDF", "truncated": False},
    ]
    assert markdown.read_text(encoding="utf-8") == "甲" * 4001


@pytest.mark.parametrize("names", [[], ["a.md"] * 2, [f"{index}.md" for index in range(5)]])
def test_rejects_invalid_selection(workspace, names):
    _, client = workspace
    assert preview(client, names).status_code == 422


def test_source_boundary_and_parse_errors(workspace):
    source, client = workspace
    outside = source.parent / "outside.md"
    outside.write_text("outside", encoding="utf-8")
    (source / "alias.md").symlink_to(outside)
    (source / "directory.md").mkdir()
    (source / "unreadable.md").touch(mode=0o000)
    os.mkfifo(source / "pipe.md")
    (source / "invalid.md").write_bytes(b"\xff")
    with (source / "large.md").open("wb") as file:
        file.truncate(10 * 1024 * 1024 + 1)
    (source / "broken.pdf").write_bytes(b"not PDF")
    write_pdf(source / "scan.pdf")
    write_pdf(source / "private.pdf", encrypted=True)
    write_pdf(source / "long.pdf", pages=101)
    cases = {
        "../outside.md": "invalid_name",
        str(outside): "invalid_name",
        "alias.md": "source_unreadable",
        "directory.md": "source_unreadable",
        "unreadable.md": "source_unreadable",
        "pipe.md": "source_unreadable",
        "invalid.md": "invalid_utf8",
        "large.md": "source_too_large",
        "broken.pdf": "pdf_invalid",
        "scan.pdf": "pdf_no_text",
        "private.pdf": "pdf_encrypted",
        "long.pdf": "pdf_too_many_pages",
    }
    for name, code in cases.items():
        response = preview(client, [name])
        assert response.status_code == 422
        assert response.json()["error"]["code"] == code
        assert str(source.parent) not in response.text
    assert "unreadable.md" not in client.get("/api/sources").text
    assert preview(client, ["scan.pdf"]).json()["error"]["message"].startswith("scan.pdf")


def test_pdf_timeout_reaps_worker(workspace, tmp_path, monkeypatch):
    from server.documents import files

    source, client = workspace
    (source / "slow.pdf").touch()
    (source / "next.md").write_text("next", encoding="utf-8")
    marker = tmp_path / "pid"
    worker = tmp_path / "worker.py"
    worker.write_text(
        f"import os, time\nfrom pathlib import Path\nPath({str(marker)!r}).write_text(str(os.getpid()))\ntime.sleep(30)\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(files, "PDF_WORKER", worker)
    monkeypatch.setattr(files, "PDF_TIMEOUT", 1)
    response = preview(client, ["slow.pdf"])
    assert response.json()["error"]["code"] == "pdf_timeout"
    with pytest.raises(ProcessLookupError):
        os.kill(int(marker.read_text()), 0)
    assert preview(client, ["next.md"]).json()["items"][0]["text"] == "next"


def test_pdf_decoded_stream_limit(workspace):
    source, client = workspace
    path = source / "compressed.pdf"
    write_pdf(path, text=True)
    writer = PdfWriter(clone_from=path)
    content = DecodedStreamObject()
    content.set_data(b" " * (10 * 1024 * 1024 + 1))
    writer.pages[0].replace_contents(content.flate_encode())
    writer.write(path)
    assert path.stat().st_size < 100_000
    response = preview(client, [path.name])
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "pdf_resource_limit"


def test_dashboard_import_is_exclusive_and_validated(workspace):
    source, client = workspace
    def upload(name, content):
        return client.post("/api/sources/import", params={"name": name}, content=content,
                           headers={"Origin": ORIGIN, "Content-Type": "application/octet-stream"})
    assert upload("note.md", b"# hello").status_code == 200
    assert (source / "note.md").read_bytes() == b"# hello"
    assert upload("note.md", b"replacement").status_code == 409
    assert (source / "note.md").read_bytes() == b"# hello"
    for name, content in [("../escape.md", b"x"), ("bad.exe", b"x"),
                          ("bad.md", b"\xff"), ("bad.pdf", b"not pdf")]:
        assert upload(name, content).status_code in (400, 422)
    assert upload("large.md", b"a" * (10 * 1024 * 1024 + 1)).status_code == 413
    assert upload("valid.md", b"a" * (129 * 1024)).status_code == 200
    assert not (source / "large.md").exists()


def test_verified_archive_exposes_later_chunks_without_changing_legacy_preview(workspace):
    root, client = workspace
    (root / "long.md").write_text("甲" * 4000 + "后半部分")
    (root / "empty.md").write_text("   ")
    headers = {"Origin": ORIGIN}
    response = client.post("/api/documents?verify_chunks=true", headers=headers, json={"relative_path": "long.md"})
    assert response.status_code == 200
    id = response.json()["id"]
    result = client.get(f"/api/documents/{id}/chunks").json()
    assert result["items"][1] == {"index": 2, "text": "后半部分", "characters": 4}
    assert preview(client, ["long.md"]).json()["items"][0]["truncated"]
    assert client.post("/api/documents?verify_chunks=true", headers=headers, json={"relative_path": "empty.md"}).status_code == 422
    assert len(client.get("/api/documents").json()["items"]) == 1
