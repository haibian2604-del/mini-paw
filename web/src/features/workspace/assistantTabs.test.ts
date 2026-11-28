import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { getPage, navigation } from "./navigation";
import { ASSISTANT_TABS, AssistantTabs, assistantBase, isAssistantPath } from "./assistantTabs";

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

test("tabs are hash links marking exactly the active one as current", () => {
  for (const active of ASSISTANT_TABS) {
    const html = renderToStaticMarkup(createElement(AssistantTabs, { active: active.path }));
    expect(html).toContain('<nav aria-label="助手模式"');
    expect(html).toContain('href="#/chat"');
    expect(html).toContain('href="#/task"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(new RegExp(`href="#${active.path}"[^>]*aria-current="page">.*${active.label}</a>`));
  }
});
