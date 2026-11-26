import yaml

STR = "tag:yaml.org,2002:str"
MAP = "tag:yaml.org,2002:map"
NULL = "tag:yaml.org,2002:null"
ANCHOR = "头部不支持锚点（&）和别名（*），请改写为普通文本。"
NOT_MAPPING = "文件头部必须是 name、description 的键值映射。"
NESTED = "头部的键和值必须是文本，不能使用列表或嵌套结构。"
MULTI_DOCUMENT = "文件包含多个 YAML 文档。"
KNOWN_KEYS = ("name", "description")
COLLECTION_START = (yaml.events.SequenceStartEvent, yaml.events.MappingStartEvent)
COLLECTION_END = (yaml.events.SequenceEndEvent, yaml.events.MappingEndEvent)


class SkillMarkdownError(ValueError):
    """文件不符合 SKILL.md 约定；str(exc) 是面向用户的中文说明。"""


def parse_skill_markdown(text: str) -> tuple[str, str, str, list[str]]:
    """返回 (name, description, body, warnings)。正文逐字保留，只去掉结尾分隔符后紧随的一个换行。"""
    source, body = _split(text.removeprefix("\ufeff").replace("\r\n", "\n"))
    fields = _header(source)
    missing = [key for key in KNOWN_KEYS if key not in fields]
    if missing:
        raise SkillMarkdownError(f"文件头部缺少 {' 和 '.join(missing)}。")
    warnings = [f"已忽略头部中不支持的键「{key}」。" for key in fields if key not in KNOWN_KEYS]
    return fields["name"], fields["description"], body, warnings


def render_skill_markdown(skill: dict) -> str:
    """只写 name、description 两个键，正文原样接在一个空行之后。"""
    header = yaml.safe_dump({"name": skill["name"], "description": skill["description"]}, allow_unicode=True, sort_keys=False)
    return f"---\n{header}---\n\n{skill['body']}"


def _split(text: str) -> tuple[str, str]:
    """按行切出 (头部 YAML, 正文)：首行必须是 ---，其后第一行恰为 --- 或 ... 的行结束头部。"""
    lines = text.split("\n")
    if lines[0] != "---":
        raise SkillMarkdownError("文件开头缺少「---」YAML 头部分隔符。")
    for index, line in enumerate(lines[1:], 1):
        if line in ("---", "..."):
            return "\n".join(lines[1:index]) + "\n", "\n".join(lines[index + 1:]).removeprefix("\n")
    raise SkillMarkdownError("YAML 头部未闭合，缺少结尾的「---」。")


def _header(source: str) -> dict[str, str]:
    """只接受一层「键: 文本」映射：逐事件检查、不构造对象，锚点、别名、标签、嵌套与重复键一律报错。"""
    loader = None  # 构造时 Reader 就会因控制字符抛 ReaderError，所以构造也要在 try 内
    fields: dict[str, str] = {}
    pending: str | None = None  # 根映射中正在等待取值的键
    depth = 0  # 根映射开始后为 1；嵌套集合在开始事件处即报错
    documents = 0  # 只允许一个 YAML 文档：U+2028、NEL 会被当成换行，其后的 --- 会开启第二个文档
    try:
        loader = yaml.SafeLoader(source)
        while loader.check_event():
            event = loader.get_event()
            if isinstance(event, yaml.events.DocumentStartEvent):
                documents += 1
                if documents > 1:
                    raise SkillMarkdownError(MULTI_DOCUMENT)
            label = "的键" if pending is None else f"「{pending}」"
            if isinstance(event, yaml.events.AliasEvent) or getattr(event, "anchor", None):
                raise SkillMarkdownError(ANCHOR)
            if isinstance(event, COLLECTION_START):
                if event.tag not in (None, MAP):
                    raise SkillMarkdownError(f"头部{label}不支持 YAML 标签。")
                if depth or not isinstance(event, yaml.events.MappingStartEvent):
                    raise SkillMarkdownError(NESTED if depth else NOT_MAPPING)
                depth = 1
            elif isinstance(event, COLLECTION_END):
                depth = 0
            elif isinstance(event, yaml.events.ScalarEvent):
                if not depth:
                    raise SkillMarkdownError(NOT_MAPPING)
                # 显式标签原样保留在事件上；未加引号的普通标量按 SafeLoader 规则解析类型。
                tag = event.tag or loader.resolve(yaml.ScalarNode, event.value, event.implicit)
                if tag == NULL:
                    raise SkillMarkdownError(f"头部{label}缺少值。")
                if tag != STR:
                    hint = "不支持 YAML 标签" if event.tag else "请给值加引号"
                    raise SkillMarkdownError(f"头部{label}必须是文本，{hint}。")
                if pending is None:
                    if event.value in fields:
                        raise SkillMarkdownError(f"头部重复定义了「{event.value}」。")
                    pending = event.value
                else:
                    fields[pending] = event.value
                    pending = None
    except yaml.YAMLError as exc:
        mark = getattr(exc, "problem_mark", None)
        raise SkillMarkdownError(f"头部不是合法的 YAML（第 {mark.line + 2} 行）。" if mark else "头部不是合法的 YAML。") from exc
    finally:
        if loader is not None:
            loader.dispose()
    if not fields:
        raise SkillMarkdownError(NOT_MAPPING)
    return fields
