"""GitHub 官方查询同步：白名单路径、条件请求、同账号串行与相同请求合并、按 connection_id 隔离回写。

写库前一律重读连接行比较 id：解绑、换号或换令牌后旧请求不得回填。时间统一走注入的 clock
（默认 time.time，既用于时间戳也用于 60 秒预算），便于测试确定性。
"""

import asyncio
import re
import time
from contextlib import closing
from datetime import datetime, timezone
from urllib.parse import urlencode, urlsplit

from starlette.concurrency import run_in_threadpool

from server.github import connection, credentials, repository
from server.github.client import GitHubClient, GitHubError, parse_link
from server.storage.db import connect

WINDOW_DAYS = 30
PAGE_SIZE = 50
SEARCH_PAGE_LIMIT = 1000  # GitHub 搜索最多访问 1000 条
PER_REPO = 3
CLOSED_PRS = 100
POLL_FLOOR = 300  # 通知轮询下限，也是连续失败退避的基数
BACKOFF_CAP = 900
RATE_FLOOR = 60  # 限流未给明确时限时的最小等待

COOLING = "github_cooling_down"
BUDGET_EXCEEDED = "budget_exceeded"
CONNECTION_CHANGED = "connection_changed"
NOT_FOUND = "not_found"
REAUTH = "github_reauth_required"
FORBIDDEN = "github_forbidden"

RESOURCES = ("overview", "repos", "notifications", "issues", "pulls", "stars", "activity")
SEARCH = frozenset({"issues", "pulls"})
ISSUE_FILTERS = {"created": "author", "assigned": "assignee", "mentioned": "mentions"}
PULL_FILTERS = {"created": "author", "review_requested": "review-requested"}
AFFILIATIONS = {"all": "owner,collaborator,organization_member", "owner": "owner",
                "collaborator": "collaborator", "organization_member": "organization_member"}
STATES = ("open", "closed", "all")

# 资源 → 合法筛选键（None 表示自由文本，由路由另行校验）
FILTERS = {
    "overview": {},
    "repos": {"affiliation": tuple(AFFILIATIONS)},
    "notifications": {"repo": None, "local_read": ("all", "unread", "read")},
    "issues": {"filter": tuple(ISSUE_FILTERS), "state": STATES, "repo": None},
    "pulls": {"filter": tuple(PULL_FILTERS), "state": STATES, "repo": None},
    "stars": {},
    "activity": {},
}
DEFAULTS = {
    "repos": {"affiliation": "all"},
    "issues": {"filter": "assigned", "state": "open"},
    "pulls": {"filter": "review_requested", "state": "open"},
}
# 参与上游请求与 query_key 的筛选键；local_read 只影响本地已读过滤，不建新行
CACHE_FILTERS = {"notifications": ("repo",), "issues": ("filter", "state", "repo"),
                 "pulls": ("filter", "state", "repo"), "repos": ("affiliation",)}

_FULL_NAME = re.compile(r"[A-Za-z0-9._-]+/[A-Za-z0-9._-]+")
_SHA = re.compile(r"[0-9a-f]{7,40}")

# ponytail: 进程内单例。单用户单账号，key 数量有界，不做回收
_LOCKS: dict[tuple, asyncio.Lock] = {}
_INFLIGHT: dict[tuple, asyncio.Task] = {}
_FAILURES: dict[tuple, int] = {}


class ConnectionChanged(Exception):
    """同步过程中连接被解绑或替换，回写中止。"""


def iso(ts: float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


def epoch(value) -> float | None:
    try:
        return datetime.fromisoformat(str(value)).timestamp()
    except (TypeError, ValueError):
        return None


def normalise(resource: str, flt: dict | None) -> dict:
    """只保留影响上游结果的筛选键并补齐默认值；local_read 等本地筛选不进缓存键。"""
    supplied = {key: value for key, value in (flt or {}).items() if value not in (None, "")}
    keys, defaults = CACHE_FILTERS.get(resource, ()), DEFAULTS.get(resource, {})
    return {key: supplied.get(key, defaults.get(key)) for key in keys if key in supplied or key in defaults}


def query_key(resource: str, flt: dict | None) -> str:
    """规范化查询键：排序后 URL 编码，不同筛选绝不共用缓存行。"""
    return urlencode(sorted(normalise(resource, flt).items())) or "default"


def _repo_key(repo_id: int, kind: str) -> str:
    return f"repo:{repo_id}/{kind}"


def _text(value) -> str:
    return value if isinstance(value, str) else ""


def _count(value) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _dict(value) -> dict:
    return value if isinstance(value, dict) else {}


def _github_url(value: str) -> str | None:
    """外链只放行 https://github.com/…；其它主机一律丢弃。"""
    parts = urlsplit(value) if isinstance(value, str) else None
    if parts is None or parts.scheme != "https" or parts.hostname != "github.com":
        return None
    if parts.username or parts.password or "@" in parts.netloc:
        return None
    return value


def _repo_url(full_name: str) -> str | None:
    return "https://github.com/" + full_name if _FULL_NAME.fullmatch(full_name) else None


def _repo_name_from_api(url: str) -> str:
    """`/repos/{o}/{r}` 形式的 API 地址 → owner/repo；不合法返回空串。"""
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.hostname != "api.github.com":
        return ""
    match = re.fullmatch(r"/repos/([^/]+)/([^/]+)", parts.path)
    name = f"{match[1]}/{match[2]}" if match else ""
    return name if _FULL_NAME.fullmatch(name) else ""


def _in_window(value: str, cutoff: float) -> bool:
    at = epoch(value)
    return at is not None and at >= cutoff


def _window(clock) -> tuple[float, str]:
    cutoff = clock() - WINDOW_DAYS * 86400
    return cutoff, iso(cutoff)


# ---------- 上游条目 → 缓存条目 ----------

def subject_url(api_url: str, full_name: str) -> str | None:
    """通知 subject.url → html_url：纯后端推导，不额外回源；无法识别时退回仓库页。"""
    base = _repo_url(full_name)
    if base is None:
        return None
    parts = urlsplit(api_url)
    if parts.scheme != "https" or parts.hostname != "api.github.com":
        return base
    match = re.fullmatch(r"/repos/([^/]+)/([^/]+)/(issues|pulls|commits)/(.+)", parts.path)
    if match is None or f"{match[1]}/{match[2]}".lower() != full_name.lower():
        return base
    kind, rest = match[3], match[4]
    if kind == "issues" and rest.isdigit():
        return f"{base}/issues/{rest}"
    if kind == "pulls" and rest.isdigit():
        return f"{base}/pull/{rest}"
    if kind == "commits" and _SHA.fullmatch(rest):
        return f"{base}/commit/{rest}"
    return base


def _notification(raw, cutoff: float) -> dict | None:
    if not isinstance(raw, dict):
        return None
    thread = raw.get("id")
    if not isinstance(thread, str) and _count(thread) is None:
        return None
    subject, repo = _dict(raw.get("subject")), _dict(raw.get("repository"))
    full_name, updated_at = _text(repo.get("full_name")), _text(raw.get("updated_at"))
    if not _in_window(updated_at, cutoff):
        return None
    html_url = subject_url(_text(subject.get("url")), full_name)
    if html_url is None:
        return None
    return {"id": str(thread), "title": _text(subject.get("title")), "kind": _text(subject.get("type")).lower(),
            "reason": _text(raw.get("reason")), "unread": bool(raw.get("unread")),
            "updated_at": updated_at, "html_url": html_url, "repo": full_name,
            "repo_url": _repo_url(full_name)}


def _issue(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    number = _count(raw.get("number"))
    if number is None:
        return None
    full_name = _repo_name_from_api(_text(raw.get("repository_url")))
    base = _repo_url(full_name)
    suffix = f"/pull/{number}" if raw.get("pull_request") else f"/issues/{number}"
    html_url = _github_url(_text(raw.get("html_url"))) or (base + suffix if base else None)
    if html_url is None:
        return None
    return {"id": _count(raw.get("id")) or number, "number": number, "title": _text(raw.get("title")),
            "state": _text(raw.get("state")), "html_url": html_url, "repo": full_name, "repo_url": base,
            "updated_at": _text(raw.get("updated_at")), "created_at": _text(raw.get("created_at")),
            "user": _text(_dict(raw.get("user")).get("login")),
            "pull": bool(raw.get("pull_request")), "draft": bool(raw.get("draft"))}


def _repo(raw) -> dict | None:
    if not isinstance(raw, dict):
        return None
    repo_id, full_name = _count(raw.get("id")), _text(raw.get("full_name"))
    base = _repo_url(full_name)
    if repo_id is None or base is None:
        return None
    return {"id": repo_id, "full_name": full_name, "private": bool(raw.get("private")),
            "description": _text(raw.get("description")), "language": _text(raw.get("language")),
            "stars": _count(raw.get("stargazers_count")) or 0, "archived": bool(raw.get("archived")),
            "html_url": _github_url(_text(raw.get("html_url"))) or base,
            "updated_at": _text(raw.get("updated_at")), "pushed_at": _text(raw.get("pushed_at"))}


def _activity(item: dict, repo: dict) -> dict:
    return {**item, "repo_id": repo["repo_id"], "repo": repo["full_name"], "repo_url": repo["repo_url"]}


def _commit(raw, repo, cutoff) -> dict | None:
    if not isinstance(raw, dict):
        return None
    commit, sha = _dict(raw.get("commit")), _text(raw.get("sha"))
    at = _text(_dict(commit.get("committer")).get("date")) or _text(_dict(commit.get("author")).get("date"))
    if not _SHA.fullmatch(sha) or not _in_window(at, cutoff):
        return None
    message = _text(commit.get("message"))
    return _activity({"kind": "commit", "remote_id": sha, "title": message.splitlines()[0] if message else "",
                      "url": _github_url(_text(raw.get("html_url"))) or f"{repo['repo_url']}/commit/{sha}",
                      "at": at}, repo)


def _release(raw, repo, cutoff) -> dict | None:
    if not isinstance(raw, dict) or _count(raw.get("id")) is None:
        return None
    at = _text(raw.get("published_at")) or _text(raw.get("created_at"))
    if not _in_window(at, cutoff):
        return None
    tag = _text(raw.get("tag_name"))
    return _activity({"kind": "release", "remote_id": str(_count(raw.get("id"))),
                      "title": _text(raw.get("name")) or tag, "at": at,
                      "url": _github_url(_text(raw.get("html_url"))) or f"{repo['repo_url']}/releases/tag/{tag}"},
                     repo)


def _merged_pull(raw, repo, cutoff) -> dict | None:
    if not isinstance(raw, dict) or _count(raw.get("number")) is None:
        return None
    number, merged_at = _count(raw.get("number")), _text(raw.get("merged_at"))
    if not merged_at or not _in_window(merged_at, cutoff):
        return None
    return _activity({"kind": "merged_pr", "remote_id": str(number), "title": _text(raw.get("title")),
                      "url": _github_url(_text(raw.get("html_url"))) or f"{repo['repo_url']}/pull/{number}",
                      "at": merged_at}, repo)


ACTIVITY = {"commits": _commit, "releases": _release, "pulls": _merged_pull}


# ---------- 分区构造 ----------

def _part(name: str, resource: str, key: str, page: int, path: str, params: dict, **extra) -> dict:
    return {"name": name, "resource": resource, "query_key": key, "page": page, "path": path,
            "params": params, **extra}


def _notifications(flt: dict, page: int, clock) -> dict:
    _cutoff, since = _window(clock)
    repo = flt.get("repo")
    return _part("notifications", "notifications", query_key("notifications", flt), page,
                 f"/repos/{repo}/notifications" if repo else "/notifications",
                 {"all": "true", "since": since, "per_page": PAGE_SIZE, "page": page})


def _search(resource: str, flt: dict, page: int, login: str) -> dict:
    field = (ISSUE_FILTERS if resource == "issues" else PULL_FILTERS)[flt["filter"]]
    terms = ["is:issue" if resource == "issues" else "is:pr", f"{field}:{login}"]
    if flt.get("state", "open") != "all":
        terms.append(f"state:{flt.get('state', 'open')}")
    if flt.get("repo"):
        terms.append(f"repo:{flt['repo']}")
    params = {"q": " ".join(terms), "sort": "created" if resource == "issues" else "updated",
              "order": "desc", "per_page": PAGE_SIZE, "page": page}
    return _part(resource, resource, query_key(resource, flt), page, "/search/issues", params)


def _repos(flt: dict, page: int) -> dict:
    params = {"affiliation": AFFILIATIONS[flt["affiliation"]], "visibility": "all",
              "sort": "updated", "per_page": PAGE_SIZE, "page": page}
    return _part("repos", "repos", query_key("repos", flt), page, "/user/repos", params)


def _stars(page: int) -> dict:
    params = {"sort": "created", "direction": "desc", "per_page": PAGE_SIZE, "page": page}
    return _part("stars", "stars", query_key("stars", {}), page, "/user/starred", params)


def _activity_parts(db_path, row) -> list[dict]:
    parts = []
    for repo in repository.tracked_repos(db_path, row["id"]):
        full_name, repo_id = repo["full_name"], repo["repo_id"]
        if _repo_url(full_name) is None:
            continue
        target = {"repo": {"repo_id": repo_id, "full_name": full_name, "repo_url": _repo_url(full_name)}}
        parts.append(_part(f"activity:{full_name}", "activity", _repo_key(repo_id, "commits"), 1,
                           f"/repos/{full_name}/commits", {"per_page": PER_REPO}, kind="commits", **target))
        parts.append(_part(f"activity:{full_name}", "activity", _repo_key(repo_id, "releases"), 1,
                           f"/repos/{full_name}/releases", {"per_page": PER_REPO}, kind="releases", **target))
        parts.append(_part(f"activity:{full_name}", "activity", _repo_key(repo_id, "pulls"), 1,
                           f"/repos/{full_name}/pulls", {"state": "closed", "sort": "updated",
                                                         "direction": "desc", "per_page": CLOSED_PRS},
                           kind="pulls", **target))
    return parts


def partitions(db_path, row, resource: str, flt: dict, page: int, clock) -> list[dict]:
    if resource == "overview":
        return [_notifications({}, 1, clock),
                _search("pulls", {"filter": "review_requested", "state": "open"}, 1, row["login"]),
                _search("issues", {"filter": "assigned", "state": "open"}, 1, row["login"]),
                *_activity_parts(db_path, row)]
    if resource == "repos":
        return [_repos(flt, page)]
    if resource == "notifications":
        return [_notifications(flt, page, clock)]
    if resource in SEARCH:
        return [_search(resource, flt, page, row["login"])]
    if resource == "stars":
        return [_stars(page)]
    return _activity_parts(db_path, row)


# ---------- 写库：每次都重读连接行核对 id ----------

def _current(db_path, connection_id: str):
    current = connection.get(db_path)
    return current if current is not None and current["id"] == connection_id else None


def _put(db_path, connection_id: str, part: dict, **fields) -> bool:
    # 连接核对与写入同一事务（put_page verify_connection），消除「核对后解绑」的孤儿行竞态。
    return repository.put_page(db_path, connection_id, part["resource"], part["query_key"], part["page"],
                               verify_connection=True, **fields)


def _state(db_path, connection_id: str, state: str, clock) -> bool:
    if _current(db_path, connection_id) is None:
        return False
    with closing(connect(db_path)) as db, db:
        db.execute("UPDATE github_connection SET state=?, updated_at=? WHERE id=?",
                   (state, iso(clock()), connection_id))
    return True


def _touched(db_path, connection_id: str, clock) -> bool:
    if _current(db_path, connection_id) is None:
        return False
    with closing(connect(db_path)) as db, db:
        db.execute("UPDATE github_connection SET last_sync_at=? WHERE id=?", (iso(clock()), connection_id))
    return True


def _dropped(db_path, connection_id: str, part: dict) -> bool:
    if _current(db_path, connection_id) is None:
        return False
    repository.delete_pages(db_path, connection_id, "activity", part["query_key"].rsplit("/", 1)[0])
    return True


# ---------- 请求：按账号串行、相同请求合并 ----------

def _lock(loop, connection_id: str) -> asyncio.Lock:
    key = (id(loop), connection_id)  # 锁绑定事件循环，测试里每个 asyncio.run 各一把
    lock = _LOCKS.get(key)
    if lock is None:
        lock = _LOCKS[key] = asyncio.Lock()
    return lock


def _finished(key: tuple, done: asyncio.Task) -> None:
    _INFLIGHT.pop(key, None)
    if not done.cancelled():
        done.exception()  # 取回异常，避免「未取回的任务异常」告警


async def _request(db_path, row, token, part, headers, transport, clock):
    key = (row["id"], part["path"], tuple(sorted(part["params"].items())), tuple(sorted(headers.items())))
    task = _INFLIGHT.get(key)
    if task is None:
        async def send():
            async with _lock(asyncio.get_running_loop(), row["id"]):
                try:
                    return await GitHubClient(token, transport, clock=clock).request(
                        "GET", part["path"], headers=headers, **part["params"])
                except GitHubError as exc:
                    # 相同合并请求只记账一次；所有等待者共享同一份失败结果
                    return _failed(db_path, row, part, exc, clock)
        task = asyncio.ensure_future(send())
        _INFLIGHT[key] = task
        task.add_done_callback(lambda done: _finished(key, done))
    return await asyncio.shield(task)


def _cooldown(part: dict, headers, clock) -> str | None:
    """通知的轮询冷却：max(300 秒, X-Poll-Interval)。"""
    if part["resource"] != "notifications":
        return None
    value = headers.get("X-Poll-Interval", "").strip()
    return iso(clock() + max(POLL_FLOOR, int(value) if value.isdigit() else 0))


def _list(data) -> list:
    if not isinstance(data, list):
        raise GitHubError(502, "github_invalid_response", "GitHub 返回了无法识别的数据。")
    return data


def _next_page(part: dict, link, search: bool) -> int | None:
    if link.next is None:
        return None
    value = dict(link.next[1]).get("page", "")
    page = int(value) if value.isdigit() else part["page"] + 1
    if search and page * PAGE_SIZE > SEARCH_PAGE_LIMIT:
        return None  # 搜索最多 1000 条
    return page


def _parse(part: dict, reply, cutoff: float) -> tuple[list[dict], bool, int | None]:
    resource, link = part["resource"], parse_link(reply.headers)
    if resource == "notifications":
        items = [item for item in (_notification(raw, cutoff) for raw in _list(reply.data)) if item]
        return items, link.rejected, _next_page(part, link, search=False)
    if resource in SEARCH:
        if not isinstance(reply.data, dict):
            raise GitHubError(502, "github_invalid_response", "GitHub 返回了无法识别的数据。")
        items = [item for item in (_issue(raw) for raw in _list(reply.data.get("items"))) if item]
        partial = bool(reply.data.get("incomplete_results")) or link.rejected
        return items, partial, _next_page(part, link, search=True)
    if resource in ("repos", "stars"):
        items = [item for item in (_repo(raw) for raw in _list(reply.data)) if item]
        return items, link.rejected, _next_page(part, link, search=False)
    repo, parser = part["repo"], ACTIVITY[part["kind"]]
    items = [item for item in (parser(raw, repo, cutoff) for raw in _list(reply.data)) if item]
    if part["kind"] == "pulls":
        items = sorted(items, key=lambda item: item["at"], reverse=True)[:PER_REPO]
        return items, link.next is not None or link.rejected, None  # 还有后续 closed PR 页或链接被拒 → 部分结果
    return items, False, None


async def _fetch(db_path, row, part, cached, token, transport, clock) -> dict:
    headers = {}
    if cached:
        if cached.get("etag"):
            headers["If-None-Match"] = cached["etag"]
        if cached.get("last_modified"):
            headers["If-Modified-Since"] = cached["last_modified"]
    reply = await _request(db_path, row, token, part, headers, transport, clock)
    if isinstance(reply, dict):  # 失败结果已由合并请求的共享任务记账
        return reply
    now, cutoff = clock(), _window(clock)[0]
    allowed = _cooldown(part, reply.headers, clock)
    if reply.status == 304:  # 未变更：保留正文，只刷新成功检查时间
        fields = {"checked_at": iso(now), "attempted_at": iso(now), "error_code": None,
                  "next_allowed_at": allowed}
    else:
        items, partial, next_page = _parse(part, reply, cutoff)
        fields = {"items": items, "etag": reply.headers.get("ETag"),
                  "last_modified": reply.headers.get("Last-Modified"), "checked_at": iso(now),
                  "attempted_at": iso(now), "next_page": next_page, "partial": partial,
                  "error_code": None, "next_allowed_at": allowed}
    if not _put(db_path, row["id"], part, **fields):
        raise ConnectionChanged
    _FAILURES.pop((row["id"], part["resource"], part["query_key"]), None)
    return {"next_allowed_at": allowed}


def _delay(connection_id: str, part: dict, exc: GitHubError) -> float:
    """限流按上游给的时间；其它失败按连续失败次数指数退避（60s 起，封顶 15 分钟）。"""
    key = (connection_id, part["resource"], part["query_key"])
    count = _FAILURES[key] = _FAILURES.get(key, 0) + 1
    if exc.status == 429:
        return float(exc.retry_after if exc.retry_after is not None else RATE_FLOOR)
    return float(min(BACKOFF_CAP, RATE_FLOOR * 2 ** (count - 1)))


def _failed(db_path, row, part, exc: GitHubError, clock) -> dict:
    connection_id = row["id"]
    if exc.status == 401:
        _state(db_path, connection_id, "reauth_required", clock)
    elif exc.status == 403:
        _state(db_path, connection_id, "forbidden", clock)
    if exc.status == 404 and part.get("repo") is not None:  # 单个仓库不可用：只清它自己的动态
        if not _dropped(db_path, connection_id, part):
            return {"error": CONNECTION_CHANGED}
        return {"error": NOT_FOUND}
    delay = None if exc.status in (401, 403) else _delay(connection_id, part, exc)
    fields = {"attempted_at": iso(clock()), "error_code": exc.code}
    if delay is not None:
        fields["next_allowed_at"] = iso(clock() + delay)
    if not _put(db_path, connection_id, part, **fields):
        return {"error": CONNECTION_CHANGED}
    return {"error": exc.code, "next_allowed_at": fields.get("next_allowed_at")}


async def _partition(db_path, row, part, token, transport, clock) -> dict:
    cached = repository.get_page(db_path, row["id"], part["resource"], part["query_key"], part["page"])
    upcoming = epoch(cached["next_allowed_at"]) if cached and cached["next_allowed_at"] else None
    if upcoming is not None and upcoming > clock():  # 冷却中：不发上游请求
        return {"error": COOLING, "next_allowed_at": cached["next_allowed_at"]}
    try:
        return await _fetch(db_path, row, part, cached, token, transport, clock)
    except ConnectionChanged:
        return {"error": CONNECTION_CHANGED}


def _report(part: dict, code: str, next_allowed_at: str | None = None) -> dict:
    entry = {"resource": part["name"], "error": code}
    if part.get("repo") is not None:
        entry["repo"] = part["repo"]["full_name"]
    if next_allowed_at:
        entry["next_allowed_at"] = next_allowed_at
    return entry


async def _token(keychain, row):
    backend = keychain() if callable(keychain) else keychain
    return await run_in_threadpool(credentials.read, backend, row["keychain_ref"])


async def sync(db_path, keychain, resource: str, filter: dict | None, page: int = 1, *,
               transport=None, clock=None, budget: float = 60.0) -> dict:
    """执行一次有边界的同步：返回 {updated, failed, next_allowed_at}，失败分区保留旧缓存。"""
    if resource not in RESOURCES:
        raise ValueError(f"未知资源: {resource}")
    clock = clock or time.time
    row = connection.get(db_path)
    if row is None:
        raise connection.NotConnected("尚未连接 GitHub 账号。")
    parts = partitions(db_path, row, resource, normalise(resource, filter), page, clock)
    if row["state"] != "active":  # 已标记失效：不再回源，直接报授权状态
        code = REAUTH if row["state"] == "reauth_required" else FORBIDDEN
        return {"updated": [], "failed": [_report(part, code) for part in parts], "next_allowed_at": None}
    token = await _token(keychain, row)
    if token is None:
        _state(db_path, row["id"], "reauth_required", clock)
        return {"updated": [], "failed": [_report(part, REAUTH) for part in parts], "next_allowed_at": None}

    deadline = clock() + budget
    updated, failed, upcoming = [], [], []
    changed, gone = False, set()
    for part in parts:
        name = part["repo"]["full_name"] if part.get("repo") else None
        if name in gone:  # 同一仓库已经 404，剩下的请求不再发
            continue
        if changed or clock() >= deadline:
            failed.append(_report(part, CONNECTION_CHANGED if changed else BUDGET_EXCEEDED))
            continue
        try:
            async with asyncio.timeout(max(0.001, deadline - clock())):
                outcome = await _partition(db_path, row, part, token, transport, clock)
        except TimeoutError:  # 预算耗尽：保留旧缓存，记录待更新分区
            failed.append(_report(part, BUDGET_EXCEEDED))
            continue
        if outcome.get("error") == CONNECTION_CHANGED:
            changed = True
        if outcome.get("error") == NOT_FOUND and name:
            gone.add(name)
        if outcome.get("error"):
            failed.append(_report(part, outcome["error"], outcome.get("next_allowed_at")))
        elif part["name"] not in updated:  # activity 同仓库三个 kind 同名，只报一次
            updated.append(part["name"])
            _touched(db_path, row["id"], clock)
        if outcome.get("next_allowed_at"):
            upcoming.append(outcome["next_allowed_at"])
    return {"updated": updated, "failed": failed,
            "next_allowed_at": min(upcoming) if upcoming else None}
