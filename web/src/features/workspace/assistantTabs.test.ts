import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { getPage, navigation } from "./navigation";
import { ASSISTANT_TABS, AssistantModeTabs, assistantBase, isAssistantPath } from "./assistantTabs";
import { AssistantTopBar } from "@/features/assistant/AssistantTopBar";

test("the AI 助手 nav entry opens Chat by default", () => {
  const entries = navigation.flatMap(({ pages }) => pages);
  expect(entries.find(({ path }) => path === "/chat")?.name).toBe("AI 助手");
  expect(entries.find(({ path }) => path === "/task")).toBeUndefined();
  expect(ASSISTANT_TABS[0]?.path).toBe("/chat");
});

test("assistant paths resolve to the shared AI 助手 entry", () => {
  expect(getPage("/chat")).toMatchObject({ path: "/chat", name: "AI 助手" });
  expect(getPage("/task")).toMatchObject({ path: "/chat", name: "AI 助手" });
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

test("the assistant top bar offers breadcrumb, the in-page mode switch and the action area", () => {
  const html = renderToStaticMarkup(createElement(AssistantTopBar, { crumb: "新对话" },
    createElement("span", null, "动作区")));
  expect(html).toContain("AI 助手");
  expect(html).toContain("新对话");
  expect(html).toContain('href="#/chat"');
  expect(html).toContain('href="#/task"');
  expect(html).toContain('aria-label="助手模式"');
  expect(html).toContain("AI 对话");
  expect(html).toContain("Agent 任务流");
  expect(html).toContain("动作区");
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
