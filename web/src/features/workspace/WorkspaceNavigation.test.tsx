import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { WorkspaceNavigation } from "./WorkspaceNavigation";
import { getPage, navigation } from "./navigation";

function renderNavigation(path: string) {
  // recentOpen/onRecentToggle 是必备契约：「最近」面板由 Task 2 的首页消费。
  return renderToStaticMarkup(<WorkspaceNavigation path={path} recentOpen={false} onRecentToggle={() => {}} />);
}

function railMarkup(markup: string) {
  const start = markup.indexOf('<nav aria-label="工作台导航">');
  const end = markup.indexOf("</nav>", start);
  return markup.slice(start, end);
}

function tabsMarkup(markup: string) {
  const start = markup.indexOf('class="workspace-tabs"');
  const end = markup.indexOf("</nav>", start);
  return markup.slice(start, end);
}

test("the main navigation is exactly the four consolidated groups in order", () => {
  expect(navigation.map(({ name }) => name)).toEqual(["工作台", "文档资料", "随记", "设置"]);
  const [workspace, ...rest] = navigation;
  expect(workspace.pages.map(({ path, name }) => ({ path, name }))).toEqual([
    { path: "/", name: "工作台" },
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
  ["/jobs/record-1", "/"],
  ["/assets/prompts", "/chat"],
  ["/connections/github?view=notifications", "/"],
  ["/connections/platforms", "/"],
  ["/daily", "/"],
  ["/assets/collections", "/"],
  ["/articles/abc", "/"],
  ["/jobs/resumes", "/"],
  ["/chat", "/chat"],
  ["/task", "/task"],
])("%s resolves to the %s entry", (path, page) => {
  expect(getPage(path)?.path).toBe(page);
});

test("/chat and /task belong to the workspace group", () => {
  expect(getPage("/chat")?.group).toBe("工作台");
  expect(getPage("/task")?.group).toBe("工作台");
});

test("the rail has exactly one item per group", () => {
  const markup = railMarkup(renderNavigation("/"));
  expect(markup.match(/<a /g)).toHaveLength(4);
  for (const href of ["#/", "#/documents", "#/notes", "#/settings"]) {
    expect(markup).toContain(`href="${href}"`);
  }
  expect(markup).not.toContain('href="#/chat"');
});

test.each(["/chat", "/task"])("%s highlights the workspace group in the rail and shows the three workspace tabs", (path) => {
  const markup = renderNavigation(path);
  const rail = railMarkup(markup);
  expect(rail).toContain('aria-label="工作台" aria-current="true"');
  const tabs = tabsMarkup(markup);
  expect(tabs).toContain(">工作台</a>");
  expect(tabs).toContain(">Chat</a>");
  expect(tabs).toContain(">Agent</a>");
  expect(tabs.match(/aria-current="page"/g)).toHaveLength(1);
  expect(tabs).toContain(`href="#${path}" aria-current="page"`);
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
    expect(getPage(path)?.path).toBe("/");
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
