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
  // 第二个页签显示为 Agent 任务流；路由仍是 #/task。
  expect(ASSISTANT_TABS.map(({ label }) => label)).toEqual(["AI 对话", "Agent 任务流"]);
});

test("the assistant header offers the in-page mode switch between Chat and Agent", () => {
  const html = renderToStaticMarkup(createElement(AssistantHeader, { title: "新对话", preview: false, children: null }));
  expect(html).toContain('href="#/chat"');
  expect(html).toContain('href="#/task"');
  expect(html).toContain('aria-label="助手模式"');
  expect(html).toContain("AI 对话");
  expect(html).toContain("Agent 任务流");
});

test("mode tabs mark only the active mode as current", () => {
  vi.stubGlobal("window", { location: { hash: "#/task" } });
  try {
    const html = renderToStaticMarkup(createElement(AssistantModeTabs));
    expect(html).toContain('href="#/task" aria-current="page"');
    expect(html).not.toContain('href="#/chat" aria-current="page"');
  } finally {
    vi.unstubAllGlobals();
  }
});
