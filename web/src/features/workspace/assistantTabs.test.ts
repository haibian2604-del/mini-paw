import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { getPage, navigation } from "./navigation";
import { ASSISTANT_TABS, AssistantHeader, assistantBase, isAssistantPath } from "./assistantTabs";

test("chat and task are adjacent in the same navigation group", () => {
  const flat = navigation.flatMap(({ pages }) => pages);
  const chat = flat.find(({ path }) => path === "/chat");
  const task = flat.find(({ path }) => path === "/task");
  expect(chat?.name).toBe("AI 助手");
  expect(task?.ready).toBe(true);
  const pages = navigation.find(({ pages }) => pages.includes(chat!))!.pages;
  expect(pages.indexOf(task!) - pages.indexOf(chat!)).toBe(1);
  expect(ASSISTANT_TABS[0]?.path).toBe("/chat");
  expect(task?.path).toBe("/task");
});

test("assistant paths resolve to their own page with a shared group", () => {
  expect(getPage("/chat")).toMatchObject({ path: "/chat", group: "工作区" });
  expect(getPage("/task")).toMatchObject({ path: "/task", name: "Agent", group: "工作区" });
  expect(getPage("/daily")?.path).toBe("/daily");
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

test("assistant header leaves mode navigation to the workspace navigation", () => {
  const html = renderToStaticMarkup(createElement(AssistantHeader, { title: "新对话", preview: false, children: null }));
  expect(html).toContain("新对话");
  expect(html).not.toContain('aria-label="助手模式"');
});
