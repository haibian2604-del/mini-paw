import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { GithubApiError } from "../github/api";
import { exampleSummary } from "../github/examples";
import { Dashboard } from "./Dashboard";
import { createGithubCard, GithubSummaryCard, githubCardState } from "./GithubSummaryCard";

// SSR 不跑 useEffect：预览零请求只能靠「控制器是否被构建」证明。
vi.mock("./GithubSummaryCard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./GithubSummaryCard")>();
  return { ...actual, createGithubCard: vi.fn(actual.createGithubCard) };
});
const createCard = vi.mocked(createGithubCard);
beforeEach(() => createCard.mockClear());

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

test("not connected or failed fetch: card is hidden entirely", async () => {
  const notConnected = createGithubCard({
    summary: async () => { throw new GithubApiError("尚未连接 GitHub 账号。", { error: { code: "github_not_connected" } }); },
  }, () => {});
  await notConnected.init();
  expect(html(<GithubSummaryCard view={notConnected.view()} />)).toBe("");

  const failed = createGithubCard({ summary: async () => { throw new TypeError("Failed to fetch"); } }, () => {});
  await failed.init();
  expect(html(<GithubSummaryCard view={failed.view()} />)).toBe("");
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
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(markup).toContain(`${exampleSummary.local_unread_count} 条未读通知`);
  fetchSpy.mockRestore();
});

test("live: the dashboard builds the summary controller once", () => {
  html(<Dashboard briefs={[]} preview={false} />);
  expect(createCard).toHaveBeenCalledTimes(1);
});
