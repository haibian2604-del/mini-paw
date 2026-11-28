import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { useLoad } from "../careers/api";
import { localDate } from "../reminders/time";
import { GithubApiError } from "../github/api";
import { exampleSummary } from "../github/examples";
import * as notesApi from "../notes/api";
import { createNotesFlow } from "../notes/notesFlow";
import { Dashboard } from "./Dashboard";
import { createGithubCard, GithubSummaryCard, githubCardState } from "./GithubSummaryCard";

// SSR 不跑 useEffect：预览零请求只能靠「控制器是否被构建」证明。
vi.mock("./GithubSummaryCard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./GithubSummaryCard")>();
  return { ...actual, createGithubCard: vi.fn(actual.createGithubCard) };
});
vi.mock("../notes/notesFlow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../notes/notesFlow")>();
  return { ...actual, createNotesFlow: vi.fn(actual.createNotesFlow) };
});
vi.mock("../careers/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../careers/api")>();
  return { ...actual, useLoad: vi.fn(actual.useLoad) };
});
const load = vi.mocked(useLoad);
const createCard = vi.mocked(createGithubCard);
const createNotesFlowMock = vi.mocked(createNotesFlow);
beforeEach(() => {
  load.mockReset();
  createCard.mockClear();
  createNotesFlowMock.mockClear();
});

const html = (element: React.ReactElement) => renderToStaticMarkup(element);
const hrefs = (markup: string) => [...markup.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);

test("connected: card renders counts and links to the filtered views", async () => {
  const card = createGithubCard({ summary: async () => exampleSummary }, () => {});
  await card.init();
  const markup = html(<GithubSummaryCard view={card.view()} />);
  expect(markup).toContain("GitHub");
  expect(markup).toContain(`${exampleSummary.local_unread_count} 条未读通知`);
  expect(markup).toContain(`${exampleSummary.assigned_issue_count} 个待办 Issue`);
  expect(markup).toContain(`${exampleSummary.review_requested_count} 个待审 PR`);
  for (const view of ["notifications", "issues", "pulls"]) {
    expect(hrefs(markup)).toContain(`#/connections/github?view=${view}`);
  }
});

test("shows an unavailable status when GitHub is not connected or fetch fails", async () => {
  const notConnected = createGithubCard({
    summary: async () => { throw new GithubApiError("尚未连接 GitHub 账号。", { error: { code: "github_not_connected" } }); },
  }, () => {});
  expect(html(<GithubSummaryCard view={notConnected.view()} />)).toContain("正在读取 GitHub 摘要");
  await notConnected.init();
  expect(html(<GithubSummaryCard view={notConnected.view()} />)).toContain("GitHub 摘要暂不可用");

  const failed = createGithubCard({ summary: async () => { throw new TypeError("Failed to fetch"); } }, () => {});
  await failed.init();
  const markup = html(<GithubSummaryCard view={failed.view()} />);
  expect(markup).toContain("GitHub 摘要暂不可用");
  expect(markup).not.toContain("条未读通知");
});

test("reauth_required: single-line banner linking to the github page", async () => {
  const view = githubCardState(undefined, new GithubApiError("令牌无效", { error: { code: "github_reauth_required" } }));
  const markup = html(<GithubSummaryCard view={view} />);
  expect(markup).toContain("GitHub 需要重新连接");
  expect(hrefs(markup)).toContain("#/connections/github");
  expect(markup).not.toContain("条未读通知");
});

test("forbidden: restricted banner instead of counts", async () => {
  const view = githubCardState(undefined, new GithubApiError("授权不足", { error: { code: "github_forbidden" } }));
  const markup = html(<GithubSummaryCard view={view} />);
  expect(markup).toContain("GitHub 授权受限");
  expect(markup).not.toContain("条未读通知");
});

test("preview: static example card, zero controller construction, zero requests", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  const markup = html(<Dashboard briefs={[]} preview />);
  expect(createCard).not.toHaveBeenCalled();
  expect(createNotesFlowMock).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(markup).toContain(`${exampleSummary.local_unread_count} 条未读通知`);
  // 快速记录按钮照常渲染，但弹窗只能用静态示例、零请求（SSR 下不打开）。
  expect(markup).toContain("记随记");
  expect(load.mock.calls.every(([url]) => url === undefined)).toBe(true);
  fetchSpy.mockRestore();
});

test("live: the dashboard builds the summary controller once", () => {
  html(<Dashboard briefs={[]} preview={false} />);
  expect(createCard).toHaveBeenCalledTimes(1);
});

test("live: quick capture drives the same notes flow the notes page uses", () => {
  html(<Dashboard briefs={[]} preview={false} />);
  expect(createNotesFlowMock).toHaveBeenCalledTimes(1);
  // 同一条创建链路：deps 就是随记页用的 api 模块，保存走同一个 POST。
  const [deps] = createNotesFlowMock.mock.calls[0]!;
  expect(deps.createNote).toBe(notesApi.createNote);
});

test.each([
  { data: { status: "ok" }, error: "offline" },
  { data: { status: "degraded" } },
])("offers a retry for a failed or unhealthy check (%j)", (response) => {
  const markup = html(<Dashboard briefs={[]} preview={false} health={{ ...response, refresh() {} }} />);
  expect(markup).toContain("服务连接失败 · 重试");
  expect(markup).not.toContain("本机服务已就绪");
});

test("renders the four shortcuts with the shared upload control and brief route", () => {
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  const actions = markup.split('aria-label="行动栏"')[1]!;
  expect(actions).toContain('aria-haspopup="dialog"');
  expect(actions).toMatch(/<button[^>]+dashboard-shortcut[^>]*>.*?记随记<\/button>/);
  expect(actions).toMatch(/<button[^>]+dashboard-shortcut[^>]*>.*?传资料<\/button>/);
  expect(markup).toMatch(/<input[^>]+type="file"[^>]+accept="\.pdf,\.md"[^>]+multiple=""/);
  expect(actions).toMatch(/<a[^>]+href="#\/briefs\/new"[^>]*>.*?新简报<\/a>/);
  expect(actions).toMatch(/<button[^>]+dashboard-shortcut[^>]*>.*?问 AI<\/button>/);
  expect(hrefs(markup)).toEqual(expect.arrayContaining(["#/connections/github?view=notifications", "#/connections/trending", "#/settings?section=integrations"]));
});

test("groups overdue and upcoming reminders across jobs and daily actions", () => {
  const past = new Date(Date.now() - 60000).toISOString();
  const future = new Date(Date.now() + 60000).toISOString();
  load.mockImplementation((url) => ({
    refresh() {},
    data: {
      items: url === "/api/reminders"
        ? [{ id: "one", job_id: "job", company: "测试岗位", title: "已过期面试", due_at: past, is_due: true, kind: "interview" }]
        : url === "/api/daily-todos" ? [{ id: "two", title: "未来新闻行动", due_at: future }] : [],
    },
  }));
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  expect(markup).toMatch(/aria-label="已到期"[^>]*>.*?已过期面试.*?<\/section>/);
  expect(markup).toMatch(/aria-label="即将到来"[^>]*>.*?未来新闻行动.*?<\/section>/);
});

test("counts only completed briefs with a valid completion timestamp within the local period", () => {
  const now = new Date();
  const brief = { id: "1", title: "今天的完成记录", date: now.toISOString(), sources: [], markdown: "", status: "completed" as const };
  const finish = { ...brief, finishedAt: now.toISOString() };
  const markup = html(<Dashboard preview={false} briefs={[finish, { ...brief, id: "2" }, { ...finish, id: "3", status: "running" }]} />);
  expect(markup).toContain(`aria-label="${localDate(now)} · 1 份"`);
  const loading = html(<Dashboard preview={false} briefs={[]} briefHistory={{ listError: "", loading: true, retry() {} }} />);
  expect(loading).toContain("正在读取简报…");
  expect(loading).not.toContain("dashboard-bars");
  const failed = html(<Dashboard preview={false} briefs={[]} briefHistory={{ listError: "连接已断开", loading: false, retry() {} }} />);
  expect(failed).toContain("连接已断开");
  expect(failed).not.toContain("dashboard-bars");
  const empty = html(<Dashboard preview={false} briefs={[]} />);
  expect(empty).toContain(`aria-label="${localDate(now)} · 0 份"`);
});

test("shows catalog availability for local documents", () => {
  load.mockImplementation((url) => ({
    refresh() {},
    data: {
      items: url === "/api/sources" ? ["可引用.md", "待归档.md"].map((name) => ({ name, format: "md" }))
        : url === "/api/documents" ? [{ id: "ready", relative_path: "可引用.md", available: true }, { id: "missing", relative_path: "不可用.md", available: false }] : [],
    },
  }));
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  expect(markup).toMatch(/可引用.md.*?已归档 · 可用<\/span>/);
  expect(markup).toMatch(/待归档.md.*?待归档<\/span>/);
  expect(markup).toMatch(/aria-label="原文件不可用的归档".*?不可用.md.*?<\/section>/);
});
