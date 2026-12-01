import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { WorkspaceNavigation } from "./WorkspaceNavigation";
import { getPage, navigation } from "./navigation";

function renderNavigation(path: string) {
  return renderToStaticMarkup(<WorkspaceNavigation path={path} />);
}

test("the main navigation is exactly the five consolidated entries in order", () => {
  const entries = navigation.flatMap(({ pages }) => pages);
  expect(entries.map(({ path, name }) => ({ path, name }))).toEqual([
    { path: "/", name: "工作台" },
    { path: "/chat", name: "AI 助手" },
    { path: "/documents", name: "文档资料" },
    { path: "/notes", name: "随记" },
    { path: "/settings", name: "设置" },
  ]);
  expect(entries.every(({ ready }) => ready)).toBe(true);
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
  ["/task", "/chat"],
])("%s resolves to the %s entry", (path, page) => {
  expect(getPage(path)?.path).toBe(page);
});

test.each([
  "/briefs/record-1",
  "/jobs/record-1",
  "/connections/github?view=notifications",
  "/connections/platforms",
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

test("all five entries are reachable from the rail for the dashboard", () => {
  const markup = renderNavigation("/");
  for (const path of ["/", "/chat", "/documents", "/notes", "/settings"]) {
    expect(markup).toContain(`href="#${path}"`);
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
