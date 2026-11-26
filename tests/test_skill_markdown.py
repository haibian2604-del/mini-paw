from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.skills.markdown import SkillMarkdownError, parse_skill_markdown, render_skill_markdown
from server.storage.db import connect

ORIGIN = "http://127.0.0.1:8000"
BASE = "/api/skills"
PREVIEW = f"{BASE}/import/preview"
SKILL = {"name": "简历与 JD 对照", "description": "逐条比对：岗位要求与「简历」证据。", "body": "## 步骤\n1. 拆解 JD\n"}
FILE = "---\nname: 简历与 JD 对照\ndescription: 逐条比对：岗位要求与「简历」证据。\n---\n\n## 步骤\n1. 拆解 JD\n"
CONFLICT = {"error": {"code": "skill_exists", "message": "Skill 名称已存在。"}}
MAX_BYTES = 64 * 1024
BODY = "  缩进行的 Markdown\n```python\nprint('---')\n```\n---\n本身也是分隔符的一行  \n"


def prepare(tmp_path):
    (tmp_path / "source").mkdir()
    (tmp_path / "data").mkdir()
    settings = Settings(source_dir=tmp_path / "source", data_dir=tmp_path / "data")
    return settings, settings.data_dir / "mini-paw.sqlite3"


def client_for(settings):
    return TestClient(create_app(settings), base_url=ORIGIN, headers={"Origin": ORIGIN})


def stored(db):
    with closing(connect(db)) as connection:
        return [tuple(row) for row in connection.execute(
            "SELECT id,name,description,body,created_at,updated_at FROM skills WHERE id NOT LIKE '00000000-%' ORDER BY rowid")]


def test_parse_reads_header_and_body():
    assert parse_skill_markdown(FILE) == (SKILL["name"], SKILL["description"], SKILL["body"], [])


@pytest.mark.parametrize("content", [
    pytest.param("\ufeff" + FILE, id="BOM"),
    pytest.param(FILE.replace("\n", "\r\n"), id="CRLF"),
    pytest.param("\ufeff" + FILE.replace("\n", "\r\n"), id="BOM+CRLF"),
    pytest.param(FILE.replace("\n---\n\n", "\n...\n\n"), id="... closes header"),
    pytest.param("---\n# 注释\nname: 简历与 JD 对照\n\ndescription: 逐条比对：岗位要求与「简历」证据。\n\n---\n\n## 步骤\n1. 拆解 JD\n", id="blank lines"),
])
def test_parse_accepts_bom_crlf_and_alternate_delimiter(content):
    assert parse_skill_markdown(content)[:3] == (SKILL["name"], SKILL["description"], SKILL["body"])


@pytest.mark.parametrize("header, expected", [
    pytest.param("description: >\n  第一行\n  第二行\n", "第一行 第二行\n", id="folded"),
    pytest.param("description: |-\n  第一行\n    缩进保留\n", "第一行\n  缩进保留", id="literal"),
    pytest.param('description: "逐条比对：岗位\\n要求"\n', "逐条比对：岗位\n要求", id="double quoted escape"),
])
def test_parse_keeps_multiline_description(header, expected):
    assert parse_skill_markdown(f"---\nname: 简历\n{header}---\n正文")[1] == expected


@pytest.mark.parametrize("separator, expected", [
    pytest.param("---\n", BODY, id="no blank line"),
    pytest.param("---\n\n", BODY, id="one blank line"),
    pytest.param("---\n\n\n", "\n" + BODY, id="extra blank line kept"),
])
def test_parse_keeps_body_verbatim_after_closing_delimiter(separator, expected):
    assert parse_skill_markdown(f"---\nname: 简历\ndescription: 用途\n{separator}{BODY}")[2] == expected


def test_parse_lists_unknown_keys_as_warnings():
    name, description, body, warnings = parse_skill_markdown("---\nname: 简历\ndescription: 用途\nlicense: MIT\nallowed-tools: Bash\n---\n正文")
    assert (name, description, body) == ("简历", "用途", "正文")
    assert warnings == ["已忽略头部中不支持的键「license」。", "已忽略头部中不支持的键「allowed-tools」。"]


@pytest.mark.parametrize("content, problem", [
    pytest.param("", "头部", id="empty file"),
    pytest.param("name: 简历\n---\n正文", "头部", id="no leading delimiter"),
    pytest.param("---\nname: 简历", "未闭合", id="unclosed"),
    pytest.param("---\n- name: 简历\n---\n正文", "键值映射", id="sequence root"),
    pytest.param("---\n简历\n---\n正文", "键值映射", id="scalar root"),
    pytest.param("---\ndescription: 用途\n---\n正文", "缺少 name", id="missing name"),
    pytest.param("---\nname: 简历\n---\n正文", "缺少 description", id="missing description"),
    pytest.param("---\nname: 简历\nname: 诊断\ndescription: 用途\n---\n正文", "重复", id="duplicate key"),
    pytest.param("---\nname: 123\ndescription: 用途\n---\n正文", "「name」必须是文本", id="int value"),
    pytest.param("---\nname: 简历\ndescription: true\n---\n正文", "「description」必须是文本", id="bool value"),
    pytest.param("---\nname: [简历, 诊断]\ndescription: 用途\n---\n正文", "列表", id="list value"),
    pytest.param("---\nname: 简历\ndescription: 用途\nmeta:\n  tool: Bash\n---\n正文", "嵌套", id="mapping value"),
    pytest.param("---\nname:\ndescription: 用途\n---\n正文", "「name」缺少值", id="empty value"),
    pytest.param("---\n123: 简历\ndescription: 用途\n---\n正文", "键必须是文本", id="int key"),
    pytest.param("---\nname: &n 简历\ndescription: *n\n---\n正文", "锚点", id="anchor and alias"),
    pytest.param("---\nname: 简历\ndescription: *missing\n---\n正文", "别名", id="undefined alias"),
    pytest.param("---\nname: !!python/object:os.system 简历\ndescription: 用途\n---\n正文", "标签", id="object tag"),
    pytest.param("---\nname: !custom 简历\ndescription: 用途\n---\n正文", "标签", id="custom tag"),
    pytest.param("---\n!!python/object:os.system\nname: 简历\ndescription: 用途\n---\n正文", "标签", id="tagged root mapping"),
    pytest.param("---\nname: 简历\ndescription: 用途: 多余的冒号\n---\n正文", "不是合法的 YAML", id="illegal yaml"),
    pytest.param("---\nname: 简历\ndescription: '未闭合的引号\n---\n正文", "不是合法的 YAML", id="unterminated quote"),
    pytest.param("---\nname: 简历\n\tdescription: 用途\n---\n正文", "不是合法的 YAML（第 3 行）", id="tab indentation names the line"),
    pytest.param("---\nname: 简历\ndescription: 用途\x00\n---\n正文", "不是合法的 YAML", id="control character"),
    pytest.param("---\nname: a\u2028---\ndescription: b\n---\n正文", "多个 YAML 文档", id="multiple documents"),
])
def test_parse_rejects_invalid_headers(content, problem):
    with pytest.raises(SkillMarkdownError, match=problem):
        parse_skill_markdown(content)


def test_render_writes_only_name_description_and_verbatim_body():
    skill = SKILL | {"body": BODY}
    assert render_skill_markdown(skill) == "---\nname: 简历与 JD 对照\ndescription: 逐条比对：岗位要求与「简历」证据。\n---\n\n" + BODY
    assert "license" not in render_skill_markdown(skill | {"license": "MIT"})


@pytest.mark.parametrize("value", [
    "a: b",
    "含 '单引号' 与 \"双引号\"",
    "  两端空白  ",
    "第一行  \n  第二行缩进",
    "- 看起来像列表",
    "#注释",
    "123",
    "true",
    "null",
    "~",
    "2026-01-01",
    "尾随空格 ",
    "反斜杠 \\ 和\t制表符",
    "% @ ` ! & * 开头",
    "结尾冒号:",
    "<<",
    "\u2028 行分隔符与\x85 换行",
    "很长的说明 " * 20 + "双  空格  结尾",
])
def test_render_then_parse_round_trips(value):
    name, description, body, warnings = parse_skill_markdown(render_skill_markdown({"name": "简历", "description": value, "body": "正文"}))
    assert (name, description, body, warnings) == ("简历", value, "正文", [])


def test_preview_parses_without_writing(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        client.post(BASE, json=SKILL | {"name": "既有记录"})
        before = stored(db)
        response = client.post(PREVIEW, json={"content": "\ufeff" + FILE.replace("\n", "\r\n").replace("证据。", "证据。\r\nlicense: MIT")})
        assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
        assert response.json() == {"skill": SKILL, "warnings": ["已忽略头部中不支持的键「license」。"], "conflict": None}
        assert stored(db) == before


def test_preview_reports_conflict_by_stripped_name_without_writing(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        existing = client.post(BASE, json=SKILL).json()
        before = stored(db)
        quoted = FILE.replace("name: 简历与 JD 对照", 'name: "  简历与 JD 对照  "')
        assert client.post(PREVIEW, json={"content": quoted}).json() == {"skill": SKILL, "warnings": [], "conflict": {"id": existing["id"], "name": SKILL["name"]}}
        assert client.post(PREVIEW, json={"content": FILE.replace("简历与 JD 对照", "简历诊断")}).json()["conflict"] is None
        assert stored(db) == before


def test_preview_rejects_invalid_files_with_422_and_writes_nothing(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        before = stored(db)
        for content, problem in (("", "头部"), ("---\nname: 简历", "未闭合"), ("---\nname: 简历\nname: 诊断\ndescription: 用途\n---\n正文", "重复"),
                                 (FILE.replace("证据。", "证据。\nmetadata:\n  tool: Bash"), "嵌套"), ("---\nname: 简历\ndescription: 用途\n---\n", "正文"),
                                 ("---\nname: 简历\ndescription: 用途\n---\n" + "字" * 12001, "正文"),
                                 ("---\nname: 简历\ndescription: 用途\x00\n---\n正文", "不是合法的 YAML"),
                                 ("---\nname: a\u2028---\ndescription: b\n---\n正文", "多个 YAML 文档")):
            response = client.post(PREVIEW, json={"content": content})
            assert response.status_code == 422 and response.headers["cache-control"] == "no-store", content
            assert (response.json()["error"]["code"], problem in response.json()["error"]["message"]) == ("http_422", True), content
        assert stored(db) == before


def test_preview_checks_utf8_and_byte_size_before_parsing(tmp_path):
    settings, db = prepare(tmp_path)
    prefix, suffix = "---\nname: 简历\ndescription: 用途\n# ", "\n---\n\n正文"
    filler = "字" * ((MAX_BYTES - len((prefix + suffix).encode())) // 3)
    limit = prefix + filler + "a" * (MAX_BYTES - len((prefix + filler + suffix).encode())) + suffix
    assert len(limit.encode()) == MAX_BYTES
    too_large = {"error": {"code": "skill_file_too_large", "message": "文件超过 64 KiB 上限。"}}
    with client_for(settings) as client:
        response = client.post(PREVIEW, json={"content": limit})
        assert response.status_code == 200 and response.json()["skill"]["body"] == "正文"
        assert response.headers["cache-control"] == "no-store"
        for content in (limit + "a", "#" * (MAX_BYTES + 1)):  # 超限文件即使是非法 YAML 也先报大小
            response = client.post(PREVIEW, json={"content": content})
            assert response.status_code == 413 and response.json() == too_large and response.headers["cache-control"] == "no-store"
        # JSON 转义的孤立代理项能被解码成 str，但无法编码为 UTF-8
        response = client.post(PREVIEW, content=b'{"content": "\\ud800"}', headers={"content-type": "application/json"})
        assert response.status_code == 422 and response.json() == {"error": {"code": "http_422", "message": "文件不是有效的 UTF-8 文本。"}}
    assert stored(db) == []


def test_confirmed_import_overwrites_only_its_target_and_keeps_content_on_conflict(tmp_path):
    settings, db = prepare(tmp_path)
    with client_for(settings) as client:
        existing = client.post(BASE, json=SKILL | {"body": "旧正文"}).json()  # 与文件同名
        other = client.post(BASE, json=SKILL | {"name": "简历诊断"}).json()
        previewed = client.post(PREVIEW, json={"content": FILE}).json()
        assert previewed["conflict"] == {"id": existing["id"], "name": SKILL["name"]}
        # 覆盖只作用于明确选中的记录：指向其他记录时名称已被占用 → 409，两条记录都保持原样
        response = client.put(f"{BASE}/{other['id']}", json=previewed["skill"])
        assert response.status_code == 409 and response.json() == CONFLICT
        assert client.get(f"{BASE}/{other['id']}").json() == other
        assert client.get(f"{BASE}/{existing['id']}").json() == existing
        # 另存：改名后新建
        saved = client.post(BASE, json=previewed["skill"] | {"name": "简历与 JD 对照（副本）"})
        assert saved.status_code == 201 and saved.json()["body"] == SKILL["body"]
        # 覆盖冲突记录本身
        overwritten = client.put(f"{BASE}/{existing['id']}", json=previewed["skill"])
        assert overwritten.status_code == 200
        assert overwritten.json() | {"updated_at": existing["updated_at"]} == existing | {"body": SKILL["body"]}
        assert client.get(f"{BASE}/{other['id']}").json() == other
    assert [row[1:4] for row in stored(db)] == [
        (SKILL["name"], SKILL["description"], SKILL["body"]), ("简历诊断", SKILL["description"], SKILL["body"]),
        ("简历与 JD 对照（副本）", SKILL["description"], SKILL["body"])]


def test_export_headers_and_round_trip_through_preview(tmp_path):
    settings, db = prepare(tmp_path)
    skill = {"name": "简历: 「对照」", "description": "第一行: 带冒号  \n  第二行 \"引号\" 与 '单引号'", "body": BODY}
    with client_for(settings) as client:
        created = client.post(BASE, json=skill | {"body": BODY.replace("\n", "\r\n")})
        assert created.status_code == 201
        expected = created.json()
        response = client.get(f"{BASE}/{expected['id']}/export")
        assert response.status_code == 200
        assert response.headers["content-type"] == "text/markdown; charset=utf-8"
        assert response.headers["content-disposition"] == 'attachment; filename="SKILL.md"'
        assert response.headers["cache-control"] == "no-store"
        assert "\r" not in response.text and response.text.startswith("---\nname: ") and response.text.endswith("---\n\n" + BODY)
        previewed = client.post(PREVIEW, json={"content": response.text}).json()
        assert previewed == {"skill": {key: expected[key] for key in SKILL}, "warnings": [], "conflict": {"id": expected["id"], "name": expected["name"]}}
        missing, malformed = f"{BASE}/{'0' * 8}-0000-4000-8000-000000000000", f"{BASE}/not-a-uuid/export"
        responses = [client.get(missing + "/export"), client.get(malformed)]
        assert [response.status_code for response in responses] == [404, 422]
        assert [response.json()["error"] for response in responses] == (
            [{"code": "http_404", "message": "找不到该 Skill"}, {"code": "http_422", "message": "Skill 标识不合法"}])
        assert all(response.headers["cache-control"] == "no-store" for response in responses)
