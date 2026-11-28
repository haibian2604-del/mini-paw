import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { WorkspaceNavigation } from "./WorkspaceNavigation";
import { getPage, resolveWorkspaceRoute } from "./navigation";

function renderNavigation(path: string, showCareer = true, showActivity = true) {
  return renderToStaticMarkup(<WorkspaceNavigation path={path} preview health={{ refresh() {} }}
    showCareer={showCareer} showActivity={showActivity} collectionCount={4} />);
}

test.each([
  ["/briefs/new", "/briefs"],
  ["/briefs/record-1", "/briefs"],
  ["/jobs/record-1", "/jobs"],
  ["/jobs/resumes", "/jobs/resumes"],
  ["/connections/github?view=notifications", "/connections/github"],
  ["/connections/platforms", "/settings"],
  ["/chat", "/chat"],
  ["/task", "/task"],
])("%s marks %s as the current page", (path, page) => {
  expect(getPage(path)?.path).toBe(page);
  const markup = renderNavigation(path);
  expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
  expect(markup).toContain(`href="#${page}" aria-current="page"`);
});

test("legacy platforms route opens the settings integrations section", () => {
  expect(resolveWorkspaceRoute("/connections/platforms")).toBe("/settings?section=integrations");
});

test("both assistant modes are directly reachable", () => {
  const markup = renderNavigation("/");
  expect(markup).toContain('href="#/chat"');
  expect(markup).toContain('href="#/task"');
});

test("hides optional links while keeping explicit notifications and bookmark count", () => {
  const markup = renderNavigation("/connections/github", false, false);
  expect(markup).not.toContain('href="#/jobs"');
  expect(markup.match(/href="#\/connections\/activity"/g)).toHaveLength(1);
  expect(markup).toContain('href="#/connections/activity" aria-label="通知"');
  expect(renderNavigation("/assets/collections")).toContain('aria-label="已收藏 4 条"');
});

test.each([
  { data: { status: "ok" }, error: "offline" },
  { data: { status: "degraded" } },
])("shows failure for a failed or unhealthy check (%j)", (response) => {
  const markup = renderToStaticMarkup(<WorkspaceNavigation path="/" preview={false}
    health={{ ...response, refresh() {} }} showCareer showActivity collectionCount={0} />);
  expect(markup).toContain('data-state="failed">本地服务连接失败');
});


test("marks the bell as current when the activity tab is hidden", () => {
  const markup = renderNavigation("/connections/activity", true, false);
  expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
  expect(markup).toContain('href="#/connections/activity" aria-label="通知" title="通知" aria-current="page"');
  expect(renderNavigation("/connections/activity")).toContain('href="#/connections/activity" aria-current="page"');
});
