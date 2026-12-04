import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { WorkspaceNavigation } from "./WorkspaceNavigation";
import { getPage, navigation, resolveWorkspaceRoute } from "./navigation";

function renderNavigation(path: string) {
  return renderToStaticMarkup(<WorkspaceNavigation path={path} />);
}

function railMarkup(markup: string) {
  const start = markup.indexOf('<nav aria-label="主导航"');
  const end = markup.indexOf("</nav>", start);
  return markup.slice(start, end);
}

test("the main navigation is the consolidated groups in order with the recovered dashboard entry", () => {
  expect(navigation.map(({ name }) => name)).toEqual(["工作台", "AI 助手", "文档资料", "随记", "设置"]);
  const [dashboard, assistant, ...rest] = navigation;
  // 工作台面板恢复为独立 /dashboard 入口；默认入口仍是助手（/ 由路由归到 /chat）。
  expect(dashboard.pages.map(({ path, name }) => ({ path, name }))).toEqual([
    { path: "/dashboard", name: "工作台" },
  ]);
  expect(assistant.pages.map(({ path, name }) => ({ path, name }))).toEqual([
    { path: "/chat", name: "Chat" },
    { path: "/task", name: "Agent" },
  ]);
  // 其余各组仍只占一个页面。
  expect(rest.map(({ pages }) => pages[0].path)).toEqual(["/documents", "/notes", "/settings"]);
  expect(navigation.flatMap(({ pages }) => pages).every(({ ready }) => ready)).toBe(true);
});

test.each([
  ["/briefs/new", "/documents"],
  ["/briefs/record-1", "/documents"],
  ["/jobs/record-1", "/chat"],
  ["/assets/prompts", "/chat"],
  ["/connections/github?view=notifications", "/chat"],
  ["/connections/platforms", "/chat"],
  ["/daily", "/chat"],
  ["/assets/collections", "/chat"],
  ["/articles/abc", "/chat"],
  ["/jobs/resumes", "/chat"],
  ["/chat", "/chat"],
  ["/task", "/task"],
])("%s resolves to the %s entry", (path, page) => {
  expect(getPage(path)?.path).toBe(page);
});

test("/chat and /task belong to the workspace group", () => {
  expect(getPage("/chat")?.group).toBe("AI 助手");
  expect(getPage("/task")?.group).toBe("AI 助手");
});

test("the rail has exactly one item per group", () => {
  const markup = railMarkup(renderNavigation("/"));
  expect(markup.match(/<a /g)).toHaveLength(5);
  for (const href of ["#/dashboard", "#/chat", "#/documents", "#/notes", "#/settings"]) {
    expect(markup).toContain(`href="${href}"`);
  }
  expect(markup).not.toContain('href="#/"');
});

test("the root resolves to Chat and retains its query", () => {
  expect(resolveWorkspaceRoute("/")).toBe("/chat");
  expect(resolveWorkspaceRoute("/?source=local")).toBe("/chat?source=local");
  expect(resolveWorkspaceRoute("/task?source=local")).toBe("/task?source=local");
});

test.each([
  "/briefs/record-1",
  "/jobs/record-1",
  "/connections/github?view=notifications",
  "/connections/platforms",
  "/assets/skills",
  "/chat",
  "/task",
])("%s still marks one entry as current", (path) => {
  const markup = renderNavigation(path);
  expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
});

test("offline routes resolve to the workspace entry but never to their old pages", () => {
  for (const path of ["/articles", "/daily", "/assets/collections", "/connections/platforms", "/connections/activity", "/connections/trending", "/connections/github", "/jobs", "/jobs/resumes"]) {
    expect(getPage(path)?.path).toBe("/chat");
  }
});

test("the top bar has no page search and no notification bell", () => {
  const markup = renderNavigation("/chat");
  expect(markup).not.toContain('role="search"');
  expect(markup).not.toContain("workspace-search");
  expect(markup).not.toContain('aria-label="通知"');
  expect(markup).not.toContain("workspace-notifications");
  expect(markup).not.toContain("已收藏");
});
