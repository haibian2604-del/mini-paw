import { expect, test } from "vitest";
import type {
  ActivityItem, GithubConnection, GithubTestResult, IssueItem, ListEnvelope, NotificationItem,
  RepoItem, RepoPreferences, StarItem,
} from "./api";
import {
  SYNC_INTERVAL_MS, cooldownSeconds, createAutoSync, createConnectionForm, createGithubView,
  defaultFilters, formatRelative, parseViewParam, shouldAutoSync,
  type AutoSyncDeps, type GithubDeps,
} from "./githubView";

const NOW = Date.parse("2026-11-26T12:00:00Z");
const account = { id: 1, login: "octo-paw", avatar_url: "https://avatars.githubusercontent.com/u/1" };
const capabilities = { notifications: true, private_repos: true };

const activeConnection = (): GithubConnection => ({
  id: "c1", user: account, state: "active", capabilities, configured: true, cleanup_pending: false,
  last_sync_at: "2026-11-26T11:55:00Z",
});

function envelope<T>(items: T[], extra: Partial<ListEnvelope<T>> = {}): ListEnvelope<T> {
  return {
    items, checked_at: "2026-11-26T11:00:00Z", stale: false, partial: false,
    next_page: null, next_allowed_at: null, error: null, ...extra,
  };
}

const notif = (id: string, extra: Partial<NotificationItem> = {}): NotificationItem => ({
  id, title: `通知 ${id}`, kind: "issue", reason: "mention", unread: true,
  updated_at: "2026-11-26T10:00:00Z", html_url: "https://github.com/o/r/issues/1",
  repo: "o/r", repo_url: "https://github.com/o/r", local_read: false, ...extra,
});

const issue = (title: string): IssueItem => ({
  id: 1, number: 1, title, state: "open", html_url: "https://github.com/o/r/issues/1",
  repo: "o/r", repo_url: null, updated_at: "2026-11-26T09:00:00Z", created_at: "2026-11-26T08:00:00Z",
  user: "octo-paw", pull: false, draft: false,
});

const repo = (full_name: string, extra: Partial<RepoItem> = {}): RepoItem => ({
  id: 7, full_name, private: false, description: "", language: "Rust", stars: 3, archived: false,
  html_url: `https://github.com/${full_name}`, updated_at: "2026-11-26T07:00:00Z", pushed_at: null,
  tracked_local: false, ...extra,
});

function fail(message: string, extra: Record<string, unknown> = {}): never {
  throw Object.assign(new Error(message), extra);
}

function baseDeps(): GithubDeps {
  return {
    getConnection: async () => activeConnection(),
    testConnection: async () => ({ user: account, capabilities, warnings: [] }) satisfies GithubTestResult,
    saveConnection: async () => activeConnection(),
    deleteConnection: async () => null,
    cleanup: async () => null,
    summary: async () => ({ local_unread_count: 2, assigned_issue_count: 1, review_requested_count: 3, partial: false, checked_at: "2026-11-26T11:00:00Z", stale: false }),
    sync: async () => ({ updated: [], failed: [], next_allowed_at: null }),
    list: async () => envelope([]),
    markLocalRead: async () => null,
    putPreferences: async (_id, body) => ({
      repo_id: 7, full_name: "o/r", is_private: false, tracked: body.tracked ?? true,
      tags: body.tags ?? [], note: body.note ?? "",
    }) satisfies RepoPreferences,
    collect: async () => null,
    untrackAnonymous: async () => null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((done, stop) => { resolve = done; reject = stop; });
  return { promise, resolve, reject };
}

function fakeTimers() {
  let clock = 0;
  let tasks: { at: number; fn: () => void }[] = [];
  return {
    timers: {
      set(fn: () => void, ms: number) {
        const task = { at: clock + ms, fn };
        tasks.push(task);
        return task;
      },
      clear(handle: unknown) { tasks = tasks.filter((task) => task !== handle); },
    },
    advance(ms: number) {
      clock += ms;
      const due = tasks.filter((task) => task.at <= clock);
      tasks = tasks.filter((task) => task.at > clock);
      due.forEach((task) => task.fn());
    },
    get pending() { return tasks.length; },
  };
}

test("view param parsing clamps unknown values to overview", () => {
  expect(parseViewParam(undefined)).toBe("overview");
  expect(parseViewParam("")).toBe("overview");
  expect(parseViewParam("notifications")).toBe("notifications");
  expect(parseViewParam("stars")).toBe("stars");
  expect(parseViewParam("settings")).toBe("overview");
});

test("time helpers and default filters", () => {
  expect(SYNC_INTERVAL_MS).toBe(300_000);
  expect(defaultFilters()).toEqual({
    repos: { affiliation: "all" },
    notifications: { local_read: "all" },
    issues: { filter: "assigned", state: "open", repo: "" },
    pulls: { filter: "review_requested", state: "open", repo: "" },
  });
  expect(shouldAutoSync(null, NOW)).toBe(true);
  expect(shouldAutoSync("2026-11-26T11:59:00Z", NOW)).toBe(false);
  expect(shouldAutoSync("2026-11-26T11:54:59Z", NOW)).toBe(true);
  expect(shouldAutoSync("垃圾", NOW)).toBe(true);
  expect(cooldownSeconds(null, NOW)).toBe(0);
  expect(cooldownSeconds("2026-11-26T12:00:30Z", NOW)).toBe(30);
  expect(cooldownSeconds("2026-11-26T11:59:00Z", NOW)).toBe(0);
  expect(cooldownSeconds("垃圾", NOW)).toBe(0);
  expect(formatRelative(null, NOW)).toBe("尚未同步");
  expect(formatRelative("2026-11-26T11:59:40Z", NOW)).toBe("刚刚");
  expect(formatRelative("2026-11-26T11:30:00Z", NOW)).toBe("30 分钟前");
  expect(formatRelative("2026-11-26T06:00:00Z", NOW)).toBe("6 小时前");
  expect(formatRelative("2026-11-20T12:00:00Z", NOW)).toBe("6 天前");
  expect(formatRelative("2026-10-01T12:00:00Z", NOW)).toMatch(/^2026\//);
  expect(formatRelative("垃圾", NOW)).toBe("—");
});

test("init loads the connection plus the overview lists and summary", async () => {
  const asked: string[] = [];
  const deps = baseDeps();
  deps.list = async (resource) => { asked.push(resource); return envelope([notif("n1")]); };
  const c = createGithubView(deps, () => {});
  await c.init("overview");
  expect(c.view().ready).toBe(true);
  expect(c.view().connection?.state).toBe("active");
  expect(c.view().summary?.local_unread_count).toBe(2);
  expect(asked).toEqual(expect.arrayContaining(["notifications", "issues", "pulls", "activity"]));
  expect(asked).toHaveLength(4);
});

test("setView loads a view once and revisits reuse the cache", async () => {
  const asked: string[] = [];
  const deps = baseDeps();
  deps.list = async (resource) => { asked.push(resource); return envelope([]); };
  const c = createGithubView(deps, () => {});
  await c.init("overview");
  asked.length = 0;
  await c.setView("repos");
  expect(asked).toEqual(["repos"]);
  await c.setView("repos");
  expect(asked).toEqual(["repos"]);
  await c.setView("overview");
  expect(asked).toEqual(["repos"]);
});

test("changing a filter issues a new request and discards the previous response", async () => {
  const assigned = deferred<ListEnvelope<IssueItem>>();
  const asked: Record<string, string>[] = [];
  const deps = baseDeps();
  deps.list = (_resource, params) => {
    asked.push(params);
    return params.filter === "created" ? Promise.resolve(envelope([issue("created-1")])) : assigned.promise;
  };
  const c = createGithubView(deps, () => {});
  const booting = c.init("issues");
  await Promise.resolve();
  expect(c.view().lists.issues.loading).toBe(true);
  await c.setFilter("issues", { filter: "created" });
  expect(asked.map((params) => params.filter)).toEqual(["assigned", "created"]);
  expect(c.view().lists.issues.items.map((item) => (item as IssueItem).title)).toEqual(["created-1"]);
  assigned.resolve(envelope([issue("assigned-1")]));
  await booting;
  expect(c.view().lists.issues.items.map((item) => (item as IssueItem).title)).toEqual(["created-1"]);
});

test("a failed list request keeps the previous items and surfaces the error with cooldown", async () => {
  const deps = baseDeps();
  deps.list = async () => envelope([notif("kept")]);
  const c = createGithubView(deps, () => {});
  await c.init("notifications");
  deps.list = async () => fail("GitHub 暂时不可用，且没有可用缓存。", { nextAllowedAt: "2026-11-26T12:01:00Z" });
  await c.setFilter("notifications", { local_read: "unread" });
  const list = c.view().lists.notifications;
  expect(list.items.map((item) => (item as NotificationItem).id)).toEqual(["kept"]);
  expect(list.error).toBe("GitHub 暂时不可用，且没有可用缓存。");
  expect(list.nextAllowedAt).toBe("2026-11-26T12:01:00Z");
});

test("stars accumulate across pages and refresh syncs the last page without collapsing", async () => {
  const pages: Record<number, string[]> = { 1: ["p1"], 2: ["p2"] };
  const syncPages: number[] = [];
  const deps = baseDeps();
  deps.list = (_resource, _params, page) =>
    Promise.resolve(envelope((pages[page] ?? []).map((tag) => repo(`o/${tag}`)), { next_page: page < 2 ? page + 1 : null }));
  deps.sync = async (body) => {
    syncPages.push(body.page);
    return { updated: [], failed: [], next_allowed_at: null };
  };
  const c = createGithubView(deps, () => {});
  await c.init("stars");
  expect(c.view().lists.stars.items.map((item) => (item as RepoItem).full_name)).toEqual(["o/p1"]);
  await c.loadMoreStars();
  expect(syncPages).toEqual([2]);
  expect(c.view().lists.stars.items.map((item) => (item as RepoItem).full_name)).toEqual(["o/p1", "o/p2"]);
  expect(c.view().lists.stars.nextPage).toBeNull();
  await c.loadMoreStars();
  expect(syncPages).toEqual([2]);
  await c.syncView();
  expect(syncPages).toEqual([2, 2]);  // 刷新同步的是当前最后一页，而不是回到第 1 页
  expect(c.view().lists.stars.items.map((item) => (item as RepoItem).full_name)).toEqual(["o/p1", "o/p2"]);
});

test("refreshing the last stars page drops stars removed upstream and keeps older pages", async () => {
  const pages: Record<number, string[]> = { 1: ["p1"], 2: ["p2a", "p2b"] };
  const deps = baseDeps();
  deps.list = (_resource, _params, page) =>
    Promise.resolve(envelope((pages[page] ?? []).map((tag) => repo(`o/${tag}`)), { next_page: page < 2 ? page + 1 : null }));
  let syncs = 0;
  deps.sync = async () => {
    syncs += 1;
    if (syncs === 2) pages[2] = ["p2b"];  // 刷新时上游已取消收藏 o/p2a，第 2 页窗口只剩 p2b
    return { updated: ["stars"], failed: [], next_allowed_at: null };
  };
  const c = createGithubView(deps, () => {});
  await c.init("stars");
  await c.loadMoreStars();
  expect(c.view().lists.stars.items.map((item) => (item as RepoItem).full_name)).toEqual(["o/p1", "o/p2a", "o/p2b"]);
  await c.syncView();
  expect(c.view().lists.stars.items.map((item) => (item as RepoItem).full_name)).toEqual(["o/p1", "o/p2b"]);
});

test("manual refresh reloads the view; a 429 arms the cooldown without wiping items", async () => {
  const deps = baseDeps();
  const loads: string[] = [];
  deps.list = async (resource) => { loads.push(resource); return envelope([notif("n1")]); };
  let attempts = 0;
  deps.sync = async () => {
    attempts += 1;
    if (attempts === 1) fail("GitHub 请求过于频繁，请稍后重试。", { nextAllowedAt: "2026-11-26T12:05:00Z" });
    return { updated: ["notifications"], failed: [], next_allowed_at: null };
  };
  const c = createGithubView(deps, () => {});
  await c.init("notifications");
  const before = loads.length;
  await c.syncView();
  expect(c.view().error).toBe("GitHub 请求过于频繁，请稍后重试。");
  expect(c.view().cooldown).toBe("2026-11-26T12:05:00Z");
  expect(cooldownSeconds(c.view().cooldown, NOW)).toBe(300);
  expect(c.view().syncing).toBe(false);
  expect(c.view().lists.notifications.items.map((item) => (item as NotificationItem).id)).toEqual(["n1"]);
  await c.syncView();
  expect(c.view().error).toBeUndefined();
  expect(c.view().lastResult?.updated.length).toBe(1);
  expect(loads.length).toBe(before + 2);
});

test("local read: PUT carries updated_at, success flips the badge, 409 asks for a refresh", async () => {
  const deps = baseDeps();
  const puts: [string, string][] = [];
  deps.list = async (resource) => resource === "notifications"
    ? envelope([notif("t1"), notif("t2", { local_read: true })])
    : envelope([]);
  deps.markLocalRead = async (id, updatedAt) => { puts.push([id, updatedAt]); };
  const c = createGithubView(deps, () => {});
  await c.init("notifications");
  await c.markRead(c.view().lists.notifications.items[0] as NotificationItem);
  expect(puts).toEqual([["t1", "2026-11-26T10:00:00Z"]]);
  expect((c.view().lists.notifications.items[0] as NotificationItem).local_read).toBe(true);
  deps.markLocalRead = async () => fail("通知已更新，请刷新后重试。", { code: "github_notification_stale" });
  await c.markRead(c.view().lists.notifications.items[0] as NotificationItem);
  expect(c.view().lists.notifications.error).toBe("通知已更新，请刷新后重试。");
  expect(c.view().lists.notifications.items).toHaveLength(2);
});

test("tracking toggle: 409 surfaces the limit message; anonymous rows untrack publicly", async () => {
  const deps = baseDeps();
  const calls: string[] = [];
  deps.list = async (resource) => resource === "repos"
    ? envelope([repo("o/owned", { id: 7 }), repo("o/anon", { id: undefined, tracked_local: true })])
    : envelope([]);
  deps.putPreferences = async (_id, body) => {
    calls.push(`pref:${body.tracked}`);
    if (body.tracked) fail("重点仓库最多 12 个，请先取消一个。", { code: "github_tracking_limit" });
    return { repo_id: 7, full_name: "o/owned", is_private: false, tracked: false, tags: [], note: "" };
  };
  deps.untrackAnonymous = async (name) => { calls.push(`anon:${name}`); };
  const c = createGithubView(deps, () => {});
  await c.init("repos");
  const [owned, anon] = c.view().lists.repos.items as RepoItem[];
  await c.toggleTracked(owned, true);
  expect(c.view().error).toBe("重点仓库最多 12 个，请先取消一个。");
  await c.toggleTracked(owned, false);
  expect(calls).toContain("pref:false");
  expect((c.view().lists.repos.items[0] as RepoItem).tracked_local).toBe(false);
  await c.toggleTracked(anon, false);
  expect(calls).toContain("anon:o/anon");
  expect((c.view().lists.repos.items[1] as RepoItem).tracked_local).toBe(false);
});

test("an untracked anonymous row never issues a DELETE", async () => {
  const deps = baseDeps();
  const calls: string[] = [];
  deps.list = async (resource) => resource === "repos"
    ? envelope([repo("o/anon", { id: undefined, tracked_local: false })])
    : envelope([]);
  deps.untrackAnonymous = async (name) => { calls.push(name); };
  const c = createGithubView(deps, () => {});
  await c.init("repos");
  await c.toggleTracked(c.view().lists.repos.items[0] as RepoItem, true);
  expect(calls).toEqual([]);
  expect(c.view().error).toBeTruthy();
});

test("stars metadata validates tags client-side, saves via preferences, and collects", async () => {
  const deps = baseDeps();
  deps.list = async (resource) => resource === "stars" ? envelope([repo("o/starred")]) : envelope([]);
  const puts: Record<string, unknown>[] = [];
  deps.putPreferences = async (_id, body) => {
    puts.push(body);
    return { repo_id: 7, full_name: "o/starred", is_private: false, tracked: false, tags: body.tags ?? [], note: body.note ?? "" };
  };
  const c = createGithubView(deps, () => {});
  await c.init("stars");
  const star = c.view().lists.stars.items[0] as StarItem;
  await c.saveStarsMeta(star, Array.from({ length: 11 }, (_, at) => `t${at}`), "");
  expect(puts).toEqual([]);
  expect(c.view().error).toContain("标签最多 10 个");
  await c.saveStarsMeta(star, ["ci", "rust"], "用于发布检查");
  expect(puts).toEqual([{ tags: ["ci", "rust"], note: "用于发布检查" }]);
  const saved = c.view().lists.stars.items[0] as StarItem;
  expect(saved.tags).toEqual(["ci", "rust"]);
  expect(saved.note).toBe("用于发布检查");
  expect(c.view().notice).toBe("已保存标签与备注。");
  await c.collectStar(star);
  expect(c.view().notice).toBe("已加入收藏。");
});

test("token form: test keeps the field, save clears it and refreshes the connection", async () => {
  const calls: string[] = [];
  const form = createConnectionForm({
    test: async (token) => {
      calls.push(`test:${token}`);
      return { user: account, capabilities, warnings: ["令牌缺少 repo 权限，无法访问私有仓库。"] };
    },
    save: async (token) => { calls.push(`save:${token}`); return activeConnection(); },
    done: async () => { calls.push("done"); },
  }, () => {});
  form.setToken(" ghp_abc ");
  await form.submitTest();
  expect(form.view().result?.user.login).toBe("octo-paw");
  expect(form.view().result?.warnings).toEqual(["令牌缺少 repo 权限，无法访问私有仓库。"]);
  expect(form.view().token).toBe(" ghp_abc ");
  expect(calls).toEqual(["test:ghp_abc"]);
  await form.submitSave();
  expect(calls).toEqual(["test:ghp_abc", "save:ghp_abc", "done"]);
  expect(form.view().token).toBe("");
  expect(form.view().result).toBeUndefined();
});

test("token form surfaces the server message and clears the token after a failed save", async () => {
  const form = createConnectionForm({
    test: async () => ({ user: account, capabilities, warnings: [] }),
    save: async () => fail("令牌无效或已过期，请重新生成并授权。"),
    done: async () => {},
  }, () => {});
  form.setToken("ghp_old");
  await form.submitSave();
  expect(form.view().error).toBe("令牌无效或已过期，请重新生成并授权。");
  expect(form.view().token).toBe("");
  form.setToken("ghp_next");
  form.reset();
  expect(form.view()).toEqual({ token: "", testing: false, saving: false });
});

test("saving a token through the page connects it and clears the form", async () => {
  const deps = baseDeps();
  let saved = false;
  deps.getConnection = async () => (saved ? activeConnection() : null);
  deps.saveConnection = async () => { saved = true; return activeConnection(); };
  const c = createGithubView(deps, () => {});
  await c.init("overview");
  expect(c.view().connection).toBeNull();
  c.form.setToken("ghp_new");
  await c.form.submitSave();
  expect(c.view().connection?.user.login).toBe("octo-paw");
  expect(c.view().form.token).toBe("");
});

test("disconnect with pending keychain cleanup keeps a retry until cleanup succeeds", async () => {
  const deps = baseDeps();
  let disconnected = false;
  deps.getConnection = async () => (disconnected ? null : activeConnection());
  deps.deleteConnection = async () => { disconnected = true; fail("钥匙串凭据尚未清理，请稍后重试。", { cleanupPending: true }); };
  const cleanups: number[] = [];
  deps.cleanup = async () => {
    cleanups.push(1);
    if (cleanups.length === 1) fail("钥匙串凭据尚未清理，请稍后重试。", { cleanupPending: true });  // 503
  };
  const c = createGithubView(deps, () => {});
  await c.init("overview");
  await c.disconnect();
  expect(c.view().connection).toBeNull();  // 服务端此时返回 null 连接
  expect(c.view().cleanupPending).toBe(true);
  await c.cleanupRetry();
  expect(c.view().cleanupPending).toBe(true);  // 503 → 保持待清理
  await c.cleanupRetry();
  expect(c.view().cleanupPending).toBe(false);  // 204 → 清除
  expect(c.view().notice).toBe("钥匙串残留已清理。");
});

test("a forbidden connection loads no lists", async () => {
  const deps = baseDeps();
  deps.getConnection = async () => ({ ...activeConnection(), state: "forbidden" });
  const asked: string[] = [];
  deps.list = async (resource) => { asked.push(resource); return envelope([]); };
  const c = createGithubView(deps, () => {});
  await c.init("repos");
  expect(asked).toEqual([]);
  expect(c.view().connection?.state).toBe("forbidden");
});

test("auto sync runs when stale, idles while fresh, and pauses while hidden", async () => {
  const clock = fakeTimers();
  let visible = true;
  let stale = true;
  const changes: ((visible: boolean) => void)[] = [];
  const runs: number[] = [];
  const deps: AutoSyncDeps = {
    visible: () => visible,
    listen: (change) => {
      changes.push(change);
      return () => {
        const at = changes.indexOf(change);
        if (at >= 0) changes.splice(at, 1);
      };
    },
    stale: () => stale,
    run: async () => { runs.push(runs.length + 1); stale = false; },
    timers: clock.timers,
  };
  const stop = createAutoSync(deps)();
  expect(runs).toEqual([1]);
  expect(clock.pending).toBe(1);
  clock.advance(SYNC_INTERVAL_MS);
  expect(runs).toEqual([1]);
  stale = true;
  clock.advance(SYNC_INTERVAL_MS);
  expect(runs).toEqual([1, 2]);
  visible = false;
  changes.forEach((change) => change(false));
  expect(clock.pending).toBe(0);
  stale = true;
  clock.advance(SYNC_INTERVAL_MS * 5);
  expect(runs).toEqual([1, 2]);
  visible = true;
  changes.forEach((change) => change(true));
  expect(runs).toEqual([1, 2, 3]);
  expect(clock.pending).toBe(1);
  stop();
  expect(clock.pending).toBe(0);
  stale = true;
  clock.advance(SYNC_INTERVAL_MS);
  expect(runs).toEqual([1, 2, 3]);
});
