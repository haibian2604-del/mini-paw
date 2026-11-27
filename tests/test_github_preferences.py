"""本地已读、仓库偏好与匿名追踪兼容：线程版本、12 个上限、去重视图与解绑清理。"""

import threading
from concurrent.futures import ThreadPoolExecutor

from test_github_sync import (BASE, NOW, ORIGIN, issue_item, link, notification, ok, repo_item,
                              rows, settings, sync, track, ws)

URL1 = "https://api.github.com/repos/octocat/hello/issues/1"
URL2 = "https://api.github.com/repos/octocat/hello/issues/2"
ORIGIN_HEADER = {"Origin": ORIGIN}


def test_duplicate_mark_read_is_idempotent_and_never_touches_upstream(ws):
    ws.upstream.on("/notifications", ok([notification(1, "Issue", URL1)]))
    ws.sync("notifications")
    old = sync.iso(NOW - 86400)
    sent = len(ws.upstream.requests)

    assert ws.client.put(f"{BASE}/notifications/1/local-read", json={"updated_at": old}).status_code == 204
    ws.clock.advance(30)
    assert ws.client.put(f"{BASE}/notifications/1/local-read", json={"updated_at": old}).status_code == 204
    assert len(ws.upstream.requests) == sent  # 本地已读不发上游请求
    assert rows(ws.db, "SELECT thread_id,last_seen_updated_at,read_at FROM github_local_read") == [
        ("1", old, sync.iso(NOW + 30))]


def test_thread_update_resurfaces_unread(ws):
    ws.upstream.on("/notifications", ok([notification(1, "Issue", URL1)]))
    ws.sync("notifications")
    old = sync.iso(NOW - 86400)
    assert ws.client.put(f"{BASE}/notifications/1/local-read", json={"updated_at": old}).status_code == 204

    ws.clock.advance(300)  # 越过通知轮询冷却，让同步真正回源
    fresh = sync.iso(NOW + 300)
    ws.upstream.on("/notifications", ok([notification(1, "Issue", URL1, updated_at=fresh)]))
    ws.sync("notifications")
    items = ws.client.get(f"{BASE}/notifications").json()["items"]
    assert items[0]["local_read"] is False  # 更新晚于已读记录 → 回到本地未读
    assert ws.client.get(f"{BASE}/summary").json()["local_unread_count"] == 1

    assert ws.client.put(f"{BASE}/notifications/1/local-read", json={"updated_at": old}).status_code == 409
    assert rows(ws.db, "SELECT last_seen_updated_at FROM github_local_read") == [(old,)]  # 旧版本不覆写
    assert ws.client.put(f"{BASE}/notifications/1/local-read", json={"updated_at": fresh}).status_code == 204
    assert ws.client.get(f"{BASE}/summary").json()["local_unread_count"] == 0


def test_forged_and_unknown_threads_are_rejected(ws):
    ws.upstream.on("/notifications", ok([notification(1, "Issue", URL1)]))
    ws.sync("notifications")
    body = ws.client.put(f"{BASE}/notifications/1/local-read",
                         json={"updated_at": sync.iso(NOW - 2 * 86400)})
    assert body.status_code == 409 and body.json()["error"]["code"] == "github_notification_stale"
    body = ws.client.put(f"{BASE}/notifications/999/local-read", json={"updated_at": sync.iso(NOW)})
    assert body.status_code == 404 and body.json()["error"]["code"] == "github_notification_not_found"
    assert rows(ws.db, "SELECT count(*) FROM github_local_read") == [(0,)]


def test_notification_filters_use_local_state(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.upstream.on("/notifications", ok([notification(1, "Issue", URL1),
                                         notification(2, "Issue", URL2, updated_at=sync.iso(NOW - 2 * 86400))]))
    ws.sync("repos")
    ws.sync("notifications")
    assert ws.client.put(f"{BASE}/notifications/1/local-read",
                         json={"updated_at": sync.iso(NOW - 86400)}).status_code == 204
    items = ws.client.get(f"{BASE}/notifications").json()["items"]
    assert [(item["id"], item["local_read"], item["unread"]) for item in items] == [("1", True, True),
                                                                                    ("2", False, True)]
    assert [item["id"] for item in ws.client.get(f"{BASE}/notifications?local_read=read").json()["items"]] == ["1"]
    assert [item["id"] for item in ws.client.get(f"{BASE}/notifications?local_read=unread").json()["items"]] == ["2"]
    ws.upstream.on("/repos/octocat/hello/notifications",
                   ok([notification(1, "Issue", URL1), notification(2, "Issue", URL2)]))
    ws.sync("notifications", {"repo": "octocat/hello"})
    # 仓库过滤与 _repo_allowed 一样大小写不敏感：参数先归一到授权列表的拼写再查缓存
    assert [item["id"] for item in ws.client.get(f"{BASE}/notifications?repo=OCTOCAT/HELLO").json()["items"]] == ["1", "2"]


def test_summary_reflects_local_read_and_open_state(ws):
    ws.upstream.on("/notifications", ok([notification(1, "Issue", URL1), notification(2, "Issue", URL2)]))
    ws.upstream.on("/search/issues", ok({"total_count": 2, "incomplete_results": False,
                                         "items": [issue_item(5), issue_item(6, state="closed")]}),
                    ok({"total_count": 1, "incomplete_results": False, "items": [issue_item(9)]}))
    ws.sync("notifications")
    ws.sync("issues", {"filter": "assigned"})
    ws.sync("pulls", {"filter": "review_requested"})
    assert ws.client.get(f"{BASE}/summary").json() == {
        "local_unread_count": 2, "assigned_issue_count": 1, "review_requested_count": 1,
        "partial": False, "checked_at": sync.iso(NOW), "stale": False}
    assert ws.client.put(f"{BASE}/notifications/1/local-read",
                         json={"updated_at": sync.iso(NOW - 86400)}).status_code == 204
    assert ws.client.get(f"{BASE}/summary").json()["local_unread_count"] == 1


def test_summary_dedupes_threads_cached_in_multiple_pages(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.upstream.on("/notifications", ok([notification(1, "Issue", URL1), notification(2, "Issue", URL2)]))
    ws.sync("repos")
    ws.upstream.on("/repos/octocat/hello/notifications",
                   ok([notification(1, "Issue", URL1), notification(2, "Issue", URL2)]))
    ws.sync("notifications")
    ws.sync("notifications", {"repo": "octocat/hello"})  # 同一线程出现在两个缓存页
    assert ws.client.get(f"{BASE}/summary").json()["local_unread_count"] == 2  # 按通知线程去重


def test_preference_validation_and_partial_update(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.sync("repos")
    path = f"{BASE}/repos/1/preferences"
    assert ws.client.put(path, json={"tags": [f"t{i}" for i in range(11)]}).status_code == 422
    assert ws.client.put(path, json={"tags": ["x" * 41]}).status_code == 422
    assert ws.client.put(path, json={"note": "n" * 2001}).status_code == 422
    assert ws.client.put(f"{BASE}/repos/99/preferences", json={"note": "x"}).status_code == 404
    assert rows(ws.db, "SELECT count(*) FROM github_repo_preferences") == [(0,)]

    body = ws.client.put(path, json={"tracked": True, "tags": [" a ", "b", "a", ""]}).json()
    assert body == {"repo_id": 1, "full_name": "octocat/hello", "is_private": False,
                    "tracked": True, "tags": ["a", "b"], "note": ""}  # 去重保留首个
    body = ws.client.put(path, json={"note": "稍后处理"}).json()  # 缺省字段保留现值
    assert (body["tracked"], body["tags"], body["note"]) == (True, ["a", "b"], "稍后处理")


def test_tracked_cap_counts_both_lists_and_frees_slots(ws):
    ws.upstream.on("/user/repos", ok([repo_item(i, f"octocat/r{i}") for i in range(1, 13)]))
    assert ws.sync("repos")["updated"] == ["repos"]
    tracking = "/api/github-tracking"
    for i in range(1, 8):  # 7 个匿名
        assert ws.client.put(f"{tracking}/anon/a{i}", headers=ORIGIN_HEADER).status_code == 200
    for i in range(1, 6):  # 5 个账号侧 → 合计 12
        assert ws.client.put(f"{BASE}/repos/{i}/preferences", json={"tracked": True}).status_code == 200
    body = ws.client.put(f"{BASE}/repos/12/preferences", json={"tracked": True})
    assert body.status_code == 409 and body.json()["error"]["code"] == "github_tracking_limit"
    assert ws.client.put(f"{tracking}/anon/a1", headers=ORIGIN_HEADER).status_code == 200  # 幂等仍放行
    assert ws.client.delete(f"{tracking}/anon/a1", headers=ORIGIN_HEADER).status_code == 200
    assert ws.client.put(f"{BASE}/repos/12/preferences", json={"tracked": True}).status_code == 200
    assert ws.client.put(f"{BASE}/repos/5/preferences", json={"tracked": False}).status_code == 200
    assert ws.client.put(f"{BASE}/repos/5/preferences", json={"tracked": True}).status_code == 200
    assert ws.client.put(f"{tracking}/anon/a8", headers=ORIGIN_HEADER).status_code == 409
    assert rows(ws.db, "SELECT count(*) FROM github_tracking") == [(6,)]  # 账号侧标记不写匿名列表


def test_concurrent_tracked_puts_respect_the_cap(ws):
    """两个线程同时把不同仓库标记 tracked：配额检查与写入必须原子，总数不能越过 12。"""
    ws.upstream.on("/user/repos", ok([repo_item(12, "octocat/race"), repo_item(13, "octocat/tie")]))
    ws.sync("repos")
    for i in range(1, 12):  # 先占 11 个名额
        track(ws, i, f"octocat/r{i}")
    barrier = threading.Barrier(2)

    def put(repo_id):
        barrier.wait()
        return ws.client.put(f"{BASE}/repos/{repo_id}/preferences", json={"tracked": True})

    with ThreadPoolExecutor(2) as pool:
        codes = sorted(r.status_code for r in pool.map(put, (12, 13)))
    assert codes == [200, 409]
    assert rows(ws.db, "SELECT count(*) FROM github_repo_preferences WHERE tracked=1") == [(12,)]


def test_repos_view_merges_anonymous_tracking_and_dedups(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/both"), repo_item(2, "octocat/solo")]))
    assert ws.sync("repos")["updated"] == ["repos"]
    before = rows(ws.db, "SELECT items_json FROM github_cache_pages")
    assert ws.client.put("/api/github-tracking/octocat/both", headers=ORIGIN_HEADER).status_code == 200
    assert ws.client.put("/api/github-tracking/anon/only", headers=ORIGIN_HEADER).status_code == 200
    assert ws.client.put(f"{BASE}/repos/2/preferences", json={"tracked": True}).status_code == 200

    body = ws.client.get(f"{BASE}/repos").json()
    by_name = {item["full_name"]: item for item in body["items"]}
    assert len(body["items"]) == 3  # 两侧都追踪的仓库只有一行
    assert by_name["octocat/both"]["tracked_local"] is True
    assert by_name["octocat/solo"]["tracked_local"] is True
    assert by_name["anon/only"]["tracked_local"] is True
    assert rows(ws.db, "SELECT items_json FROM github_cache_pages") == before  # 视图合并不改缓存行


def test_unfollow_anonymous_keeps_account_preferences(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.sync("repos")
    assert ws.client.put(f"{BASE}/repos/1/preferences", json={"tracked": True, "note": "备注"}).status_code == 200
    assert ws.client.put("/api/github-tracking/anon/other", headers=ORIGIN_HEADER).status_code == 200
    assert ws.client.delete("/api/github-tracking/anon/other", headers=ORIGIN_HEADER).status_code == 200
    assert rows(ws.db, "SELECT tracked,note FROM github_repo_preferences") == [(1, "备注")]


def test_stars_view_merges_saved_preferences_for_a_fresh_client(ws):
    """刷新后标签/备注/追踪仍回显：GET /stars 在视图层并入偏好行，不改缓存。"""
    ws.upstream.on("/user/repos", ok([repo_item(5, "octocat/starred")]))
    ws.upstream.on("/user/starred", ok([repo_item(5, "octocat/starred")]))
    ws.sync("repos")
    ws.sync("stars")
    assert ws.client.put(f"{BASE}/repos/5/preferences",
                         json={"tracked": True, "tags": ["调研"], "note": "稍后读"}).status_code == 200
    before = rows(ws.db, "SELECT items_json FROM github_cache_pages WHERE resource='stars'")

    # 全新客户端（内存偏好为空）直接 GET，也必须看到已保存的本地元数据
    item = ws.client.get(f"{BASE}/stars").json()["items"][0]
    assert (item["tags"], item["note"], item["tracked_local"]) == (["调研"], "稍后读", True)
    assert rows(ws.db, "SELECT items_json FROM github_cache_pages WHERE resource='stars'") == before


def test_star_sync_never_writes_preference_rows(ws):
    page2 = link("https://api.github.com/user/starred?page=2&per_page=50")
    ws.upstream.on("/user/starred", ok([repo_item(5, "octocat/starred")], Link=page2))
    ws.sync("stars")
    ws.upstream.on("/user/starred", ok([]))
    ws.sync("stars", page=2)  # 第二页缺席：Star 行保持未知状态，偏好表不因此增删
    assert ws.client.get(f"{BASE}/stars").json()["items"]
    assert rows(ws.db, "SELECT count(*) FROM github_repo_preferences") == [(0,)]


def test_disconnect_clears_private_state_and_keeps_public(ws):
    ws.upstream.on("/user/repos", ok([repo_item(1, "octocat/hello")]))
    ws.upstream.on("/notifications", ok([notification(7, "Issue", URL1)]))
    ws.sync("repos")
    ws.sync("notifications")
    assert ws.client.put(f"{BASE}/repos/1/preferences",
                         json={"tracked": True, "tags": ["x"], "note": "n"}).status_code == 200
    assert ws.client.put(f"{BASE}/notifications/7/local-read",
                         json={"updated_at": sync.iso(NOW - 86400)}).status_code == 204
    assert ws.client.put("/api/github-tracking/pub/repo", headers=ORIGIN_HEADER).status_code == 200
    bookmark = {"title": "octocat/hello", "url": "https://github.com/octocat/hello", "source": "GitHub"}
    key = ws.client.put("/api/collections", headers=ORIGIN_HEADER, json=bookmark).json()["key"]

    assert ws.client.delete(f"{BASE}/connection").status_code == 204
    assert rows(ws.db, "SELECT count(*) FROM github_repo_preferences") == [(0,)]
    assert rows(ws.db, "SELECT count(*) FROM github_local_read") == [(0,)]
    assert rows(ws.db, "SELECT repo FROM github_tracking") == [("pub/repo",)]  # 匿名追踪保留
    assert [item["key"] for item in ws.client.get("/api/collections").json()["items"]] == [key]  # 收藏保留
