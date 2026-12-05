import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { WorkspaceNavigation } from "./WorkspaceNavigation";
import { getPage, navigation, resolveWorkspaceRoute } from "./navigation";

function renderNavigation(path: string, briefDetailOpen = false) {
  return renderToStaticMarkup(<WorkspaceNavigation path={path} briefDetailOpen={briefDetailOpen} />);
}

function libraryPillsMarkup(markup: string) {
  const start = markup.indexOf('aria-label="资料类型"');
  if (start === -1) return null;
  return markup.slice(start, markup.indexOf("</nav>", start));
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
])("%s still marks one rail entry as current group", (path) => {
  const markup = renderNavigation(path);
  expect(markup.match(/aria-current="true"/g)).toHaveLength(1);
});

test.each([
  "/briefs/record-1",
  "/connections/github?view=notifications",
  "/assets/skills",
])("%s marks the resolved page as current in the tab bar", (path) => {
  const markup = renderNavigation(path);
  expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
});

test("documents hosts the library pills on the topbar row, driven by the URL query", () => {
  const docs = renderNavigation("/documents");
  const pills = libraryPillsMarkup(docs)!;
  expect(pills).toContain(">全部资料</a>");
  expect(pills).toContain('href="#/documents" aria-current="page"');
  expect(pills).toContain('href="#/documents?tab=briefs">简报历史</a>');
  const briefs = libraryPillsMarkup(renderNavigation("/documents?tab=briefs"))!;
  expect(briefs).toContain('href="#/documents?tab=briefs" aria-current="page"');
  expect(briefs).toContain('href="#/documents">全部资料</a>');
});

test("library pills show for the documents group routes but hide in brief detail views", () => {
  expect(libraryPillsMarkup(renderNavigation("/briefs"))).not.toBeNull();
  expect(libraryPillsMarkup(renderNavigation("/briefs/new"))).not.toBeNull();
  // 深链详情（/briefs/:id）隐藏分段条。
  expect(libraryPillsMarkup(renderNavigation("/briefs/record-1"))).toBeNull();
  // 嵌入详情（文档资料页内嵌简报详情打开时）同样隐藏。
  expect(libraryPillsMarkup(renderNavigation("/documents?tab=briefs", true))).toBeNull();
  // 其他组不渲染胶囊。
  expect(libraryPillsMarkup(renderNavigation("/chat"))).toBeNull();
  expect(libraryPillsMarkup(renderNavigation("/notes"))).toBeNull();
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

test.each(["/chat", "/task", "/chat?source=local"])("%s renders no global tab bar: the mode switch lives only in AssistantTopBar", (path) => {
  const markup = renderNavigation(path);
  expect(markup).not.toContain("workspace-topbar");
  expect(markup).not.toContain("workspace-tabs");
});

test.each([
  ["/dashboard", ["工作台"]],
  ["/documents", ["文档资料"]],
  ["/documents?tab=briefs", ["文档资料"]],
  ["/notes", ["随记"]],
])("%s keeps exactly one secondary tab bar for its group", (path, tabs) => {
  const markup = renderNavigation(path);
  expect(markup.match(/class="workspace-topbar"/g)).toHaveLength(1);
  expect(markup.match(/class="workspace-tabs"/g)).toHaveLength(1);
  const tabsStart = markup.indexOf('<nav class="workspace-tabs"');
  const tabsEnd = markup.indexOf("</nav>", tabsStart);
  for (const tab of tabs) expect(markup.slice(tabsStart, tabsEnd)).toContain(tab);
});

test("settings renders no global tab bar either", () => {
  expect(renderNavigation("/settings")).not.toContain("workspace-topbar");
});
