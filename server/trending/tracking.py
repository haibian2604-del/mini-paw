"""Local subscriptions and read-only public GitHub requests."""
import asyncio
import base64
import json
from contextlib import closing

import httpx
from fastapi import APIRouter, HTTPException, Path, Request

from server.briefs.repository import now
from server.github import connection
from server.storage.db import connect

TRACKING_CAP = 12

router = APIRouter(prefix="/api/github-tracking")

Owner = Path(pattern=r"^[A-Za-z0-9][A-Za-z0-9-]{0,38}$")
Repo = Path(pattern=r"^[A-Za-z0-9_.-]{1,100}$")


def repo_name(owner: str, repo: str) -> str:
    if repo in (".", ".."):
        raise HTTPException(422, "仓库名称无效")
    return f"{owner}/{repo}"


def subscriptions(request: Request) -> list[str]:
    with closing(connect(request.app.state.db_path)) as db:
        return [row[0] for row in db.execute("SELECT repo FROM github_tracking ORDER BY created_at DESC,repo")]


@router.get("")
def index(request: Request):
    return {"items": subscriptions(request)}


@router.put("/{owner}/{repo}")
def follow(request: Request, owner: str = Owner, repo: str = Repo):
    name = repo_name(owner, repo)
    db_path = request.app.state.db_path
    connected = connection.get(db_path) is not None
    with closing(connect(db_path)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM github_tracking WHERE repo=?", (name,)).fetchone():
            total = db.execute("SELECT count(*) FROM github_tracking").fetchone()[0]
            if connected:  # 已连接账号：匿名列表与账号偏好共用 12 个名额
                total += db.execute("SELECT count(*) FROM github_repo_preferences WHERE tracked=1").fetchone()[0]
            if total >= TRACKING_CAP:
                raise HTTPException(409, "最多追踪 12 个仓库")
            db.execute("INSERT INTO github_tracking VALUES(?,?)", (name, now()))
    return {"ok": True}


@router.delete("/{owner}/{repo}")
def unfollow(request: Request, owner: str = Owner, repo: str = Repo):
    with closing(connect(request.app.state.db_path)) as db, db:
        db.execute("DELETE FROM github_tracking WHERE repo=?", (repo_name(owner, repo),))
    return {"ok": True}


async def github(client: httpx.AsyncClient, path: str):
    try:
        async with asyncio.timeout(8), client.stream("GET", path) as response:
            response.raise_for_status()
            data = bytearray()
            async for chunk in response.aiter_bytes():
                data.extend(chunk)
                if len(data) > 1024 * 1024:
                    raise ValueError("response too large")
            return json.loads(data)
    except (httpx.HTTPError, TimeoutError, ValueError):
        raise HTTPException(502, "GitHub 公开资料暂不可用或已达到访问限额") from None


@router.get("/{owner}/{repo}/readme")
async def readme(owner: str = Owner, repo: str = Repo):
    name = repo_name(owner, repo)
    async with httpx.AsyncClient(base_url="https://api.github.com") as client:
        data = await github(client, f"/repos/{name}/readme")
    if not isinstance(data, dict) or data.get("encoding") != "base64" or not isinstance(data.get("content"), str):
        raise HTTPException(502, "GitHub 未提供可读 README")
    try:
        text = base64.b64decode(data["content"]).decode("utf-8", errors="replace")
    except ValueError:
        raise HTTPException(502, "README 编码无效") from None
    return {"text": text[:2400]}


@router.get("/activity")
async def activity(request: Request):
    semaphore = asyncio.Semaphore(6)
    async with httpx.AsyncClient(base_url="https://api.github.com") as client:
        async def read(name: str, kind: str):
            async with semaphore:
                try:
                    data = await github(client, f"/repos/{name}/{kind}?per_page=3")
                except HTTPException:
                    return [], {"repo": name, "kind": kind}
            if not isinstance(data, list):
                return [], {"repo": name, "kind": kind}
            items = []
            for entry in data:
                try:
                    if kind == "releases":
                        title, date, key = entry["name"] or entry["tag_name"], entry["published_at"], str(entry["id"])
                        url = f"https://github.com/{name}/releases"
                    else:
                        key = entry["sha"]
                        title = entry["commit"]["message"].splitlines()[0]
                        date = entry["commit"]["committer"]["date"]
                        if len(key) != 40 or any(char not in "0123456789abcdef" for char in key):
                            continue
                        url = f"https://github.com/{name}/commit/{key}"
                    if isinstance(title, str) and isinstance(date, str):
                        items.append({"id": f"{name}:{kind}:{key}", "repo": name, "kind": kind,
                                      "title": title[:300], "date": date, "url": url})
                except (KeyError, TypeError, IndexError, AttributeError):
                    continue
            return items, None

        results = await asyncio.gather(*(read(name, kind) for name in subscriptions(request)
                                         for kind in ("releases", "commits")))
    return {"items": sorted((item for items, _ in results for item in items), key=lambda item: item["date"], reverse=True),
            "failed": [failure for _, failure in results if failure]}
