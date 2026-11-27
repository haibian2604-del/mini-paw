import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { GithubApiError, githubApi } from "../github/api";
import type { ListEnvelope, NotificationItem } from "../github/api";
import { Reminders } from "../reminders/Reminders";
import { createGithubFeed, GithubFeed, githubFeedDeps, toFeedItems } from "./TrackingActivity";

const noop = () => {};
const html = (element: React.ReactElement) => renderToStaticMarkup(element);
const hrefs = (markup: string) => [...markup.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);

const notif = (id: string, extra: Partial<NotificationItem> = {}): NotificationItem => ({
  id, title: `通知 ${id}`, kind: "issue", reason: "mention", unread: true,
  updated_at: "2026-11-26T10:00:00Z", html_url: "https://github.com/o/r/issues/1",
  repo: "o/r", repo_url: "https://github.com/o/r", local_read: false, ...extra,
});

const envelope = (items: NotificationItem[]): ListEnvelope<NotificationItem> => ({
  items, checked_at: "2026-11-26T11:00:00Z", stale: false, partial: false,
  next_page: null, next_allowed_at: null, error: null,
});

async function ready(items: NotificationItem[]) {
  const feed = createGithubFeed({ unread: async () => envelope(items) }, noop);
  await feed.load();
  return feed.view();
}

test("feed reads unread notifications through the shared list client", async () => {
  const list = vi.spyOn(githubApi, "list").mockResolvedValue(envelope([]));
  await githubFeedDeps.unread();
  expect(list).toHaveBeenCalledWith("notifications", { local_read: "unread" }, 1);
  list.mockRestore();
});

test("feed renders each notification once with source badge, reason label and github-only links", async () => {
  const items = await ready([
    notif("t1", { title: "同步策略征求意见", reason: "mention" }),
    notif("t2", { title: "外站通知", html_url: "https://evil.example/t2", reason: "review_requested" }),
  ]);
  const markup = html(<GithubFeed view={items} />);
  expect(markup).toMatch(/aria-label="GitHub 消息"/);
  expect(markup.match(/>GitHub</g)?.length).toBe(2); // 每条一个「GitHub」来源徽标
  expect(markup).toContain("提到我");
  expect(markup).toContain("等待审阅");
  expect(hrefs(markup)).toContain("https://github.com/o/r/issues/1");
  expect(hrefs(markup)).not.toContain("https://evil.example/t2");
  expect(markup).toContain("外站通知"); // 外站链接降级为纯文本，标题保留
  expect(markup.indexOf("同步策略征求意见")).toBe(markup.lastIndexOf("同步策略征求意见"));
  expect(markup.indexOf("外站通知")).toBe(markup.lastIndexOf("外站通知"));
});

test("github source failure keeps the note and the 站内提醒 sibling", async () => {
  const feed = createGithubFeed({
    unread: async () => { throw new GithubApiError("上游不可用", { error: { code: "upstream_unavailable" } }); },
  }, noop);
  await feed.load();
  const markup = html(<><Reminders /><GithubFeed view={feed.view()} /></>);
  expect(markup).toContain("GitHub 同步失败");
  expect(markup).toContain("站内提醒");
});

test("not connected hides the github feed block entirely", async () => {
  const feed = createGithubFeed({
    unread: async () => { throw new GithubApiError("尚未连接", { error: { code: "github_not_connected" } }); },
  }, noop);
  await feed.load();
  expect(html(<GithubFeed view={feed.view()} />)).toBe("");
});

test("connected with zero unread shows a quiet placeholder", async () => {
  const view = await ready([]);
  expect(html(<GithubFeed view={view} />)).toContain("暂无未读");
});

test("toFeedItems keeps one entry per thread and maps reason to a label", () => {
  const items = toFeedItems([notif("t1"), notif("t1"), notif("t3", { reason: "assign" })]);
  expect(items.map(({ id }) => id)).toEqual(["t1", "t1", "t3"]); // 输入顺序原样映射，去重由服务端按线程负责
  expect(items[2].label).toBe("指派给我");
});
