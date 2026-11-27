import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import type {
  ActivityItem, GithubConnection, GithubSummary, IssueItem, ListEnvelope, NotificationItem, RepoItem, StarItem,
} from "./api";
import {
  exampleActivity, exampleConnection, exampleIssues, exampleNotifications, examplePulls,
  exampleRepos, exampleStars, exampleSummary,
} from "./examples";
import type { GithubDeps } from "./githubView";
import { createGithubView } from "./githubView";
import { GithubPage, GithubSurface } from "./GithubPage";
import { PlatformCard, PlatformsPage } from "./GithubConnection";

// SSR 不跑 useEffect 但会跑 useMemo：预览零请求只能靠「控制器是否被构建」来证明，fetch spy 永远不会被触发。
vi.mock("./githubView", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./githubView")>();
  return {
    ...actual,
    createGithubView: vi.fn(actual.createGithubView),
    createConnectionForm: vi.fn(actual.createConnectionForm),
    createAutoSync: vi.fn(actual.createAutoSync),
  };
});
const createView = vi.mocked(createGithubView);
const createForm = vi.mocked((await import("./githubView")).createConnectionForm);
const createSync = vi.mocked((await import("./githubView")).createAutoSync);
beforeEach(() => {
  createView.mockClear();
  createForm.mockClear();
  createSync.mockClear();
});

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

const repo = (full_name: string, extra: Partial<RepoItem> = {}): RepoItem => ({
  id: 7, full_name, private: false, description: "", language: "Rust", stars: 3, archived: false,
  html_url: `https://github.com/${full_name}`, updated_at: "2026-11-26T07:00:00Z", pushed_at: null,
  tracked_local: false, ...extra,
});

const issue = (title: string, extra: Partial<IssueItem> = {}): IssueItem => ({
  id: 1, number: 1, title, state: "open", html_url: "https://github.com/o/r/issues/1",
  repo: "o/r", repo_url: null, updated_at: "2026-11-26T09:00:00Z", created_at: "2026-11-26T08:00:00Z",
  user: "octo-paw", pull: false, draft: false, ...extra,
});

const activity = (kind: ActivityItem["kind"], title: string): ActivityItem => ({
  kind, remote_id: "abc", title, url: "https://github.com/o/r/commits/abc",
  at: "2026-11-26T07:00:00Z", repo: "o/r", repo_url: "https://github.com/o/r",
});

function fail(message: string, extra: Record<string, unknown> = {}): never {
  throw Object.assign(new Error(message), extra);
}

function baseDeps(): GithubDeps {
  return {
    getConnection: async () => activeConnection(),
    testConnection: async () => ({ user: account, capabilities, warnings: [] }),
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
    }),
    collect: async () => null,
    untrackAnonymous: async () => null,
  };
}

async function live(overrides: Partial<GithubDeps> = {}, view: "overview" | "repos" | "notifications" | "issues" | "pulls" | "stars" = "overview") {
  const deps = { ...baseDeps(), ...overrides };
  const c = createGithubView(deps, () => {});
  await c.init(view);
  return { c, deps };
}

const html = (element: React.ReactElement) => renderToStaticMarkup(element);
const buttons = (markup: string) => [...markup.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)]
  .map((match) => ({ attrs: match[1], label: match[2].replace(/<[^>]+>/g, "").trim() }));
const disabledButtons = (markup: string) => buttons(markup)
  // 去掉 class 里的 disabled:* 变体类名，只认真正的 disabled 属性
  .filter(({ attrs }) => attrs.replace(/class="[^"]*"/g, "").includes("disabled"))
  .map(({ label }) => label);
const hrefs = (markup: string) => [...markup.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
const DISCLOSURE = "同步仅读取 GitHub 数据；本地已读与收藏保存在本机，不会写回 GitHub。";

test("preview renders example data, never builds the live controllers, and disables mutations", () => {
  const markup = html(<GithubPage preview />);
  expect(createView).not.toHaveBeenCalled();
  expect(createForm).not.toHaveBeenCalled();
  expect(createSync).not.toHaveBeenCalled();
  expect(markup).toContain(DISCLOSURE);
  expect(markup).toContain(exampleConnection.user.login);
  expect(markup).toContain(exampleNotifications.items[0].title);
  expect(markup).toContain(String(exampleSummary.local_unread_count));
  expect(markup).toContain(exampleActivity.items[0].title);
  for (const view of ["repos", "notifications", "issues", "pulls", "stars"]) {
    expect(hrefs(markup)).toContain(`#/connections/github?view=${view}`);
  }
  const disabled = disabledButtons(markup);
  expect(disabled).toContain("刷新");
  expect(disabled).toContain("解绑");
  expect(disabled).toContain("标为已读");
  expect(disabled).toContain("更换令牌");
});

test("live page builds the controller once and starts on the connection status", () => {
  const markup = html(<GithubPage preview={false} />);
  expect(createView).toHaveBeenCalledTimes(1);
  expect(markup).toContain("正在读取连接状态");
});

test("not connected shows the token form and never echoes a token", async () => {
  const { c } = await live({ getConnection: async () => null });
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toMatch(/type="password"/);
  expect(markup).toContain("保存并连接");
  expect(disabledButtons(markup)).toContain("保存并连接"); // 令牌为空时保存禁用
  expect(buttons(markup).map(({ label }) => label)).toContain("测试");
  expect(markup).not.toContain('value="ghp');
  expect(markup).toContain(DISCLOSURE);
});

test("reauth required shows the reconnect banner plus the form", async () => {
  const { c } = await live({ getConnection: async () => ({ ...activeConnection(), state: "reauth_required" }) });
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toMatch(/role="alert"[^>]*>[\s\S]*?GitHub 令牌已失效，请重新连接。/);
  expect(markup).toMatch(/type="password"/);
});

test("forbidden shows the scope banner instead of items and loads nothing", async () => {
  const loads: string[] = [];
  const { c } = await live({
    getConnection: async () => ({ ...activeConnection(), state: "forbidden" }),
    list: async (resource) => { loads.push(resource); return envelope([]); },
  }, "repos");
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(loads).toEqual([]);
  expect(markup).toMatch(/role="alert"[^>]*>[\s\S]*?部分资源无权限，请检查令牌 scope 或 SSO 授权。/);
  expect(markup).not.toContain("重点追踪");
  expect(markup).toContain("更换令牌");
});

test("connected card shows account, capabilities and sync time", async () => {
  const { c } = await live({}, "repos");
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toContain("@octo-paw");
  expect(markup).toContain("通知 已授权");
  expect(markup).toContain("私有仓库 已授权");
  expect(markup).toContain("已连接");
  expect(buttons(markup).map(({ label }) => label)).toEqual(expect.arrayContaining(["更换令牌", "解绑"]));
});

test("cleanup pending after a failed disconnect renders the retry button while disconnected", async () => {
  const { c } = await live({
    getConnection: async () => null,
    deleteConnection: async () => fail("钥匙串凭据尚未清理，请稍后重试。", { cleanupPending: true }),
  });
  await c.disconnect();
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toContain("钥匙串凭据尚未清理");
  expect(buttons(markup).map(({ label }) => label)).toContain("重试清理钥匙串残留");
});

 test("notifications show dual read badges, reason, GitHub-only links and a mark-read button", async () => {
  const { c } = await live({
    list: async (resource) => resource === "notifications"
      ? envelope([
        notif("t1"),
        notif("t2", { unread: false, local_read: true, html_url: "https://evil.example/t2", title: "外站通知" }),
      ])
      : envelope([]),
  }, "notifications");
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toContain("GitHub 未读");
  expect(markup).toContain("本地未读");
  expect(markup).toContain("本地已读");
  expect(markup).toContain("提到我");
  expect(markup).toContain('rel="noreferrer"');
  expect(hrefs(markup)).toContain("https://github.com/o/r/issues/1");
  expect(hrefs(markup)).not.toContain("https://evil.example/t2");
  expect(markup).toContain("外站通知");
  expect(buttons(markup).map(({ label }) => label)).toContain("标为已读");
});

test("tabs mark the active view and expose all six views", async () => {
  const { c } = await live({}, "notifications");
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toMatch(/aria-label="GitHub 视图"/);
  const current = [...markup.matchAll(/href="#\/connections\/github\?view=([a-z]+)"[^>]* aria-current="page"/g)].map((match) => match[1]);
  expect(current).toEqual(["notifications"]);
  for (const view of ["overview", "repos", "notifications", "issues", "pulls", "stars"]) {
    expect(hrefs(markup)).toContain(`#/connections/github?view=${view}`);
  }
});

test("repos table shows privacy, local tracking and update time with a toggle per row", async () => {
  const { c } = await live({
    list: async (resource) => resource === "repos"
      ? envelope([repo("o/private", { private: true, tracked_local: true }), repo("o/anon", { id: undefined })])
      : envelope([]),
  }, "repos");
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toContain("<table");
  expect(markup).toContain("私有");
  expect(markup).toContain("本地关注");
  expect(markup).toMatch(/<time dateTime="2026-11-26T07:00:00Z">/);
  expect(buttons(markup).map(({ label }) => label)).toContain("取消追踪");
  expect(buttons(markup).map(({ label }) => label)).toContain("重点追踪");
});

test("issues view renders filter selects and the state switch", async () => {
  const { c } = await live({
    list: async (resource) => resource === "issues" ? envelope([issue("崩溃修复")]) : envelope([]),
  }, "issues");
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toMatch(/aria-label="Issue 筛选"/);
  expect(markup).toMatch(/aria-label="仓库"/);
  expect(markup).toMatch(/aria-label="状态"/);
  const pressed = buttons(markup).filter(({ attrs }) => attrs.includes('aria-pressed="true"')).map(({ label }) => label);
  expect(pressed).toEqual(["未关闭"]);
  expect(markup).toContain("分配给我"); // 默认筛选显示在下拉触发器上
  expect(markup).toContain("崩溃修复");
});

test("PR badge follows the review filter", async () => {
  const pulls = () => envelope([issue("重构同步器", { pull: true })]);
  const first = await live({ list: async (resource) => resource === "pulls" ? pulls() : envelope([]) }, "pulls");
  expect(html(<GithubSurface snap={first.c.view()} actions={first.c} />)).toContain("等待审阅");
  await first.c.setFilter("pulls", { filter: "created" });
  expect(html(<GithubSurface snap={first.c.view()} actions={first.c} />)).toContain("我创建的");
});

test("stars show tags, note, tracking, collection and load-more", async () => {
  const { c } = await live({
    list: async (resource) => resource === "stars"
      ? envelope([{ ...repo("o/starred"), tags: ["调研"], note: "发布流程可借鉴。" }], { next_page: 2 })
      : envelope([]),
  }, "stars");
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toContain("#调研");
  expect(markup).toContain("发布流程可借鉴。");
  expect(buttons(markup).map(({ label }) => label)).toEqual(expect.arrayContaining(["加载更多", "标签与备注", "收藏", "重点追踪"]));
});

test("overview shows the summary counts, activity kinds and latest lists", async () => {
  const { c } = await live({
    summary: async () => ({ local_unread_count: 2, assigned_issue_count: 1, review_requested_count: 3, partial: false, checked_at: "2026-11-26T11:00:00Z", stale: false }) satisfies GithubSummary,
    list: async (resource) => envelope((
      resource === "notifications" ? [notif("n1")]
        : resource === "issues" ? [issue("分配任务")]
          : resource === "pulls" ? [issue("待审 PR", { pull: true })]
            : resource === "activity" ? [activity("release", "v2.0 发布")]
              : []
    ) as unknown[]),
  });
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toContain(DISCLOSURE);
  expect(markup).toContain("本地未读通知");
  expect(markup).toContain("分配给我的 Issue");
  expect(markup).toContain("等待我审阅的 PR");
  expect(markup).toContain("Release");
  expect(markup).toContain("v2.0 发布");
  expect(markup).toContain("分配任务");
  expect(markup).toContain("待审 PR");
  expect(markup).toContain("通知 n1");
});

test("a cooling sync disables refresh with a countdown", async () => {
  const { c } = await live({
    sync: async () => fail("GitHub 请求过于频繁，请稍后重试。", { nextAllowedAt: "2099-01-01T00:00:00Z" }),
  }, "notifications");
  await c.syncView();
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toMatch(/\d+ 秒后可刷新/);
  const refresh = buttons(markup).find(({ label }) => label.includes("秒后可刷新"));
  expect(refresh?.attrs).toContain("disabled");
  expect(markup).toContain("GitHub 请求过于频繁，请稍后重试。");
});

test("an in-flight sync announces itself", async () => {
  let release: (value: { updated: never[]; failed: never[]; next_allowed_at: null }) => void = () => {};
  const { c } = await live({
    sync: () => new Promise((done) => { release = done; }),
  }, "notifications");
  const pending = c.syncView();
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toMatch(/role="status"[^>]*>正在同步…/);
  release({ updated: [], failed: [], next_allowed_at: null });
  await pending;
});

test("a partial or stale envelope shows the cache badges", async () => {
  const { c } = await live({
    list: async (resource) => resource === "notifications" ? envelope([notif("n1")], { stale: true, partial: true }) : envelope([]),
  }, "notifications");
  const markup = html(<GithubSurface snap={c.view()} actions={c} />);
  expect(markup).toContain("缓存");
  expect(markup).toContain("部分结果");
});

test("platforms preview renders the GitHub card with state and manage link, building no controllers", () => {
  const markup = html(<PlatformsPage preview />);
  expect(createView).not.toHaveBeenCalled();
  expect(createForm).not.toHaveBeenCalled();
  expect(createSync).not.toHaveBeenCalled();
  expect(markup).toContain("GitHub");
  expect(markup).toContain("已连接");
  expect(markup).toContain("@octo-paw");
  expect(markup).toContain("前往管理");
  expect(hrefs(markup)).toContain("#/connections/github");
});

test("platforms card shows the connected state or 未连接, both linking to management", () => {
  const connected = html(<PlatformCard connection={activeConnection()} />);
  expect(connected).toContain("已连接");
  expect(connected).toContain("@octo-paw");
  expect(connected).toContain("前往管理");
  expect(hrefs(connected)).toContain("#/connections/github");
  const none = html(<PlatformCard connection={null} />);
  expect(none).toContain("未连接");
  expect(hrefs(none)).toContain("#/connections/github");
});

test("load-more is disabled while syncing or cooling, enabled again after success", async () => {
  let release: (value: { updated: string[]; failed: never[]; next_allowed_at: null }) => void = () => {};
  const { c } = await live({
    list: async (resource) => resource === "stars" ? envelope([repo("o/starred")], { next_page: 2 }) : envelope([]),
    sync: () => new Promise((done) => { release = done; }),
  }, "stars");
  const pending = c.syncView();
  expect(disabledButtons(html(<GithubSurface snap={c.view()} actions={c} />))).toContain("加载更多");
  release({ updated: ["stars"], failed: [], next_allowed_at: null });
  await pending;
  expect(disabledButtons(html(<GithubSurface snap={c.view()} actions={c} />))).not.toContain("加载更多");

  const cooling = await live({
    list: async (resource) => resource === "stars" ? envelope([repo("o/starred")], { next_page: 2 }) : envelope([]),
    sync: async () => fail("GitHub 请求过于频繁，请稍后重试。", { nextAllowedAt: "2099-01-01T00:00:00Z" }),
  }, "stars");
  await cooling.c.syncView();
  expect(disabledButtons(html(<GithubSurface snap={cooling.c.view()} actions={cooling.c} />))).toContain("加载更多");
});

test("the surface shows 上次同步：成功 or 部分失败 from the last sync result", async () => {
  const ok = await live({ sync: async () => ({ updated: ["notifications"], failed: [], next_allowed_at: null }) }, "notifications");
  await ok.c.syncView();
  expect(html(<GithubSurface snap={ok.c.view()} actions={ok.c} />)).toContain("上次同步：成功");
  const partial = await live({
    sync: async () => ({ updated: ["notifications"], failed: [{ resource: "stars", error: "github_cooling_down" }], next_allowed_at: null }),
  }, "notifications");
  await partial.c.syncView();
  expect(html(<GithubSurface snap={partial.c.view()} actions={partial.c} />)).toContain("上次同步：部分失败");
});

test("example envelopes carry the shapes the panels render", () => {
  expect(exampleStars.items[0].tags).toBeDefined();
  expect(examplePulls.items[0].pull).toBe(true);
  expect(exampleIssues.items[0].pull).toBe(false);
  expect(exampleRepos.items.some((item) => item.private)).toBe(true);
});
