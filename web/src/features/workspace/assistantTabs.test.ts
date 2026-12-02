import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { getPage, navigation } from "./navigation";
import { ASSISTANT_TABS, AssistantHeader, AssistantModeTabs, assistantBase, isAssistantPath } from "./assistantTabs";

test("the workspace group opens Chat by default and lists Agent as the second page", () => {
  const workspace = navigation.find(({ name }) => name === "工作台");
  expect(workspace?.pages.map(({ path, name }) => ({ path, name }))).toEqual([
    { path: "/", name: "工作台" },
    { path: "/chat", name: "Chat" },
    { path: "/task", name: "Agent" },
  ]);
  // 助手入口默认打开 Chat。
  expect(ASSISTANT_TABS[0]?.path).toBe("/chat");
});

test("assistant paths are real workspace-group pages", () => {
  expect(getPage("/chat")).toMatchObject({ path: "/chat", group: "工作台" });
  expect(getPage("/task")).toMatchObject({ path: "/task", group: "工作台" });
});

test("assistantBase maps only assistant paths", () => {
  expect(assistantBase("/chat")).toBe("/chat");
  expect(assistantBase("/task")).toBe("/task");
  expect(assistantBase("/briefs")).toBeNull();
  expect(isAssistantPath("/task")).toBe(true);
  expect(isAssistantPath("/settings")).toBe(false);
  // 子视图切换器标签与导航一致（Chat / Agent）；路由仍是 #/chat、#/task。
  expect(ASSISTANT_TABS.map(({ label }) => label)).toEqual(["Chat", "Agent"]);
});

test("the subhead offers the back-home link, the mode switcher and no AI 助手 heading", () => {
  const html = renderToStaticMarkup(createElement(AssistantHeader, { title: "新对话", preview: false, children: null }));
  expect(html).toContain("返回工作台首页");
  expect(html).toContain('href="#/"');
  expect(html).not.toContain("AI 助手");
  expect(html).toContain('aria-label="助手模式"');
  expect(html).toContain("新对话");
});

test("the mode switcher marks exactly the active mode with aria-pressed", () => {
  vi.stubGlobal("window", { location: { hash: "#/task" } });
  try {
    const html = renderToStaticMarkup(createElement(AssistantModeTabs));
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html.match(/aria-pressed="false"/g)).toHaveLength(1);
    // 切换沿用现有导航机制：仍落在 #/chat ↔ #/task 两条路由上。
    expect(html).toContain("Chat");
    expect(html).toContain("Agent");
  } finally {
    vi.unstubAllGlobals();
  }
});
