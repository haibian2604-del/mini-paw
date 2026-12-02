// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CHAT_DRAFT_KEY } from "@/features/chat/api";
import type { Brief } from "@/features/workspace/examples";
import type { Handoff } from "@/features/workspace/handoff";
import { Dashboard } from "./Dashboard";

let root: Root;
let host: HTMLDivElement;
const fetchMock = vi.fn<typeof fetch>();
let handoffs: Handoff[];
let closeCalls: number;
let retryHistory: () => void;

const sourcesPayload = {
  items: [
    { name: "访谈纪要.pdf", format: "pdf", updated_at: 1764499200 },
    { name: "计划.md", format: "md", updated_at: 1764412800 },
  ],
};
const documentsPayload = { items: [{ id: "d1", relative_path: "访谈纪要.pdf", tags: [], available: true }] };
const sessionsPayload = { items: [{ id: "s1", title: "整理访谈要点", created_at: "2026-11-30T10:00:00", updated_at: "2026-11-30T10:06:00" }] };
const tasksPayload = { items: [{ id: "t1", goal: "发布新版本检查清单", status: "completed", created_at: "2026-11-30T09:00:00", started_at: "2026-11-30T09:02:00", finished_at: "2026-11-30T09:05:00" }] };

function defaultFetch(input: Parameters<typeof fetch>[0]) {
  const url = String(input);
  if (url.startsWith("/api/chat/sessions")) return Promise.resolve(Response.json(sessionsPayload));
  if (url === "/api/tasks") return Promise.resolve(Response.json(tasksPayload));
  if (url === "/api/sources") return Promise.resolve(Response.json(sourcesPayload));
  if (url === "/api/documents") return Promise.resolve(Response.json(documentsPayload));
  if (url === "/api/documents/d1/chunks") return Promise.resolve(Response.json({ items: [{ index: 1, text: "片段内容", characters: 4 }], truncated: false }));
  if (url === "/api/sources/preview") return Promise.resolve(Response.json({
    items: [{ name: "访谈纪要.pdf", source_id: "S1", text: "片段内容", truncated: false }],
  }));
  return Promise.resolve(Response.json({ status: "ok" }));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(defaultFetch);
  location.hash = "/";
  sessionStorage.clear();
  handoffs = [];
  closeCalls = 0;
  retryHistory = () => {};
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type RenderOptions = { preview?: boolean; briefs?: Brief[]; recentOpen?: boolean };
async function render({ preview = false, briefs = [], recentOpen = false }: RenderOptions = {}) {
  await act(async () => root.render(<Dashboard
    briefs={briefs} preview={preview} recentOpen={recentOpen}
    onHandoff={(handoff) => handoffs.push(handoff)}
    onRecentClose={() => { closeCalls += 1; }}
    briefHistory={{ loading: false, listError: "", retry: () => retryHistory() }}
  />));
  // 冲掉活动面板与会话/任务的加载。
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
}

function composerInput() {
  return host.querySelector<HTMLTextAreaElement>("textarea#home-input")!;
}
async function typeComposer(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(composerInput(), text);
    composerInput().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function modeButton(label: string) {
  return [...host.querySelectorAll<HTMLButtonElement>(".composer-modes button")]
    .find((button) => button.textContent?.trim() === label)!;
}
async function click(element: Element) {
  await act(async () => (element as HTMLElement).click());
}
function sendButton() {
  return host.querySelector<HTMLButtonElement>(".home-send")!;
}
function actionCard(label: string) {
  return [...host.querySelectorAll<HTMLElement>(".home-action")].find(
    (element) => element.textContent?.includes(label),
  )!;
}
function enterKeydown(init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
  if ("isComposing" in init) Object.defineProperty(event, "isComposing", { value: init.isComposing });
  if (init.keyCode !== undefined) Object.defineProperty(event, "keyCode", { value: init.keyCode });
  composerInput().dispatchEvent(event);
  return event;
}
async function chooseFirstSource() {
  const trigger = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("选择资料"))!;
  await click(trigger);
  await act(async () => { await Promise.resolve(); });
  const dialog = document.querySelector('[role="dialog"]');
  expect(dialog, "选择资料弹窗").toBeTruthy();
  // 已归档资料模式：文档 chip -> 切片 -> 选用此片段 -> 确认片段（与 Chat 同一条确认边界）。
  const chip = [...dialog!.querySelectorAll("button")].find((button) => button.textContent?.trim() === "访谈纪要.pdf");
  expect(chip, "资料 chip").toBeTruthy();
  await click(chip!);
  await act(async () => { await Promise.resolve(); });
  const pick = [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("选用此片段"));
  expect(pick, "选用此片段按钮").toBeTruthy();
  await click(pick!);
  const confirm = [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === "确认片段")!;
  expect(confirm, "确认片段按钮").toBeTruthy();
  await click(confirm);
}
function activityList() {
  return host.querySelector(".activity-list")!;
}
async function openTab(label: string) {
  await click([...host.querySelectorAll<HTMLButtonElement>(".activity-tabs button")].find(
    (button) => button.textContent?.trim() === label,
  )!);
}
async function searchActivity(text: string) {
  const input = host.querySelector<HTMLInputElement>(".activity-search input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("the quick-record card opens the shared notes editor", async () => {
  await render();
  await click(actionCard("快速记录"));
  expect(document.querySelector('[role="dialog"] form[aria-label="新建随记"] textarea')).not.toBeNull();
});

test("the import card clicks the file input and imported files refresh the sources list", async () => {
  await render();
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const openChooser = vi.spyOn(input, "click").mockImplementation(() => {});
  await click(actionCard("导入资料"));
  expect(openChooser).toHaveBeenCalledOnce();

  const picked = new DataTransfer();
  picked.items.add(new File(["# 快捷导入样例"], "upload.md", { type: "text/markdown" }));
  Object.defineProperty(input, "files", { value: picked.files });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  expect(fetchMock).toHaveBeenCalledWith("/api/sources/import?name=upload.md", expect.objectContaining({
    method: "POST",
    body: picked.files[0],
  }));
  expect(host.textContent).toContain("upload.md 已导入");
});

test("the agent card switches the composer to agent mode and focuses the input", async () => {
  await render();
  await click(actionCard("开始 Agent"));
  expect(composerInput().placeholder).toContain("根据访谈纪要整理待办和交付清单");
  expect(sendButton().textContent).toContain("开始 Agent");
  expect(modeButton("Agent").getAttribute("aria-pressed")).toBe("true");
  expect(document.activeElement).toBe(composerInput());
});

test("composer mode switches keep each mode's draft and selection", async () => {
  await render();
  await typeComposer("chat 草稿");
  await click(modeButton("Agent"));
  expect(composerInput().value).toBe("");
  await typeComposer("agent 草稿");
  await click(modeButton("Chat"));
  expect(composerInput().value).toBe("chat 草稿");
  expect(modeButton("Chat").getAttribute("aria-pressed")).toBe("true");
  // 各模式占位文案与主按钮随模式切换。
  expect(composerInput().placeholder).toContain("帮我梳理这几份资料里的决策和待确认事项");
  expect(sendButton().textContent).toContain("开始 Chat");
});

test("confirming sources in the picker fills the selection line", async () => {
  await render();
  expect(host.textContent).not.toContain("已选资料");
  await chooseFirstSource();
  expect(host.textContent).toContain("已选资料 · 访谈纪要.pdf");
});

test("Cmd/Ctrl+Enter submits and hands the goal off to the chat route", async () => {
  await render();
  await typeComposer("  整理本周重点  ");
  const event = enterKeydown({ ctrlKey: true });
  expect(event.defaultPrevented).toBe(true);
  expect(location.hash).toBe("#/chat");
  // 交接只走 App 层 handoff：goal + sources 一次写入，子视图挂载时消费。
  expect(handoffs).toEqual([{ kind: "composer", mode: "chat", goal: "整理本周重点", sources: [] }]);
  // 草稿不再另写 sessionStorage 通道（那是 Prompt/随记/简报「带入 Chat」的通路）。
  expect(sessionStorage.getItem(CHAT_DRAFT_KEY)).toBeNull();
});

test("agent mode submits to the task route", async () => {
  await render();
  await click(modeButton("Agent"));
  await typeComposer("盘点归档流程");
  await click(sendButton());
  expect(location.hash).toBe("#/task");
  expect(handoffs).toEqual([{ kind: "composer", mode: "agent", goal: "盘点归档流程", sources: [] }]);
});

test("plain Enter inserts a newline and IME composition swallows Ctrl+Enter", async () => {
  await render();
  await typeComposer("第一行");
  const plain = enterKeydown();
  expect(plain.defaultPrevented).toBe(false);
  expect(location.hash).toBe("#/");
  expect(handoffs).toEqual([]);

  expect(enterKeydown({ ctrlKey: true, isComposing: true }).defaultPrevented).toBe(false);
  expect(enterKeydown({ metaKey: true, keyCode: 229 }).defaultPrevented).toBe(false);
  expect(location.hash).toBe("#/");
  expect(handoffs).toEqual([]);
  expect(sessionStorage.getItem(CHAT_DRAFT_KEY)).toBeNull();
});

test("an empty composer cannot submit", async () => {
  await render();
  expect(sendButton().disabled).toBe(true);
  await click(sendButton());
  expect(location.hash).toBe("#/");
  expect(handoffs).toEqual([]);
});

test("the documents tab falls back to the catalog on failure and retry refreshes both feeds", async () => {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/sources") throw new Error("资料读取失败");
    return defaultFetch(input);
  });
  await render();
  await openTab("资料");
  // 兜底：目录数据仍驱动行渲染（含归档标注），错误横幅提供重试。
  expect(activityList().textContent).toContain("访谈纪要.pdf");
  expect(activityList().textContent).toContain("已归档 · 可用");
  expect(host.textContent).toContain("资料读取失败");
  let documentsFetches = 0;
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/sources") return Promise.resolve(Response.json(sourcesPayload));
    if (url === "/api/documents") documentsFetches += 1;
    return defaultFetch(input);
  });
  await click([...activityList().querySelectorAll("button")].find((button) => button.textContent === "重试")!);
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
  // 恢复：sources 回归驱动行（带更新时间），sources + catalog 双刷新。
  expect(documentsFetches).toBe(1);
  expect(activityList().textContent).not.toContain("资料读取失败");
  expect(activityList().textContent).toContain("计划.md");
});

test("the chats tab lists sessions and clicking one resumes that session", async () => {
  await render();
  expect(activityList().textContent).toContain("整理访谈要点");
  await click(activityList().querySelector("button.record")!);
  expect(location.hash).toBe("#/chat");
  expect(handoffs).toContainEqual({ kind: "chat", sessionId: "s1" });
});

test("the tasks tab lists goals and clicking one opens that task", async () => {
  await render();
  await openTab("任务");
  expect(activityList().textContent).toContain("发布新版本检查清单");
  await click(activityList().querySelector("button.record")!);
  expect(location.hash).toBe("#/task");
  expect(handoffs).toContainEqual({ kind: "task", taskId: "t1" });
});

test("the documents tab shows catalog availability and hands off a preview focus", async () => {
  await render();
  await openTab("资料");
  expect(activityList().textContent).toContain("访谈纪要.pdf");
  expect(activityList().textContent).toContain("已归档 · 可用");
  await click(activityList().querySelector("button.record")!);
  expect(location.hash).toBe(`#/documents?doc=${encodeURIComponent("访谈纪要.pdf")}`);
  expect(handoffs).toContainEqual({ kind: "document", name: "访谈纪要.pdf" });
});

test("the briefs tab links to brief detail routes and surfaces history states", async () => {
  const briefs: Brief[] = [{ id: "b1", title: "上周回顾", date: "2026-11-30", sources: [], markdown: "正文摘要" }];
  await render({ briefs });
  await openTab("简报");
  const link = activityList().querySelector<HTMLAnchorElement>("a.record")!;
  expect(link.getAttribute("href")).toBe("#/briefs/b1");

  // 失败态与重试。
  let retries = 0;
  retryHistory = () => { retries += 1; };
  await root.render(<Dashboard
    briefs={briefs} preview={false} recentOpen={false}
    onHandoff={() => {}} onRecentClose={() => {}}
    briefHistory={{ loading: false, listError: "连接已断开", retry: () => retryHistory() }}
  />);
  await openTab("简报");
  expect(activityList().textContent).toContain("连接已断开");
  await click([...activityList().querySelectorAll("button")].find((button) => button.textContent === "重试")!);
  expect(retries).toBe(1);
});

test("each tab shows loading, empty and no-match states for its own category", async () => {
  let release: () => void = () => {};
  fetchMock.mockImplementation(async (input) => {
    if (String(input).startsWith("/api/chat/sessions")) {
      return new Promise((resolve) => { release = () => resolve(Response.json({ items: [] })); });
    }
    return defaultFetch(input);
  });
  await act(async () => root.render(<Dashboard briefs={[]} preview={false} recentOpen={false}
    onHandoff={(handoff) => handoffs.push(handoff)} onRecentClose={() => { closeCalls += 1; }}
    briefHistory={{ loading: false, listError: "", retry: () => retryHistory() }} />));
  await act(async () => { await Promise.resolve(); });
  expect(activityList().textContent).toContain("正在读取对话…");
  await act(async () => { release(); await Promise.resolve(); await Promise.resolve(); });
  expect(activityList().textContent).toContain("还没有对话记录。");
  await searchActivity("不存在的关键词");
  expect(activityList().textContent).toContain("没有匹配的记录");
});

test("search only filters the active tab and resets when switching tabs", async () => {
  await render();
  await searchActivity("整理");
  expect(activityList().textContent).toContain("整理访谈要点");
  await openTab("任务");
  // 切换页签后搜索被重置：任务记录不受上一页签关键词影响。
  expect(host.querySelector<HTMLInputElement>(".activity-search input")!.value).toBe("");
  expect(activityList().textContent).toContain("发布新版本检查清单");
  await searchActivity("整理");
  expect(activityList().textContent).toContain("没有匹配的记录");
});

test("session loading failures offer a per-tab retry", async () => {
  fetchMock.mockImplementation(async (input) => {
    if (String(input).startsWith("/api/chat/sessions")) throw new Error("连接已断开");
    return defaultFetch(input);
  });
  await render();
  expect(activityList().textContent).toContain("连接已断开");
  fetchMock.mockImplementation(defaultFetch);
  await click([...activityList().querySelectorAll("button")].find((button) => button.textContent === "重试")!);
  await act(async () => { await Promise.resolve(); });
  expect(activityList().textContent).toContain("整理访谈要点");
});

test("the new-chat action starts a blank chat handoff", async () => {
  await render();
  await click([...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === "新建对话")!);
  expect(location.hash).toBe("#/chat");
  expect(handoffs).toContainEqual({ kind: "composer", mode: "chat", goal: "", sources: [] });
});

test("the panel reflects the app-held open state and 收起 reports back", async () => {
  await render({ recentOpen: true });
  expect(host.querySelector("aside.activity")!.classList.contains("is-open")).toBe(true);
  await click([...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === "收起")!);
  expect(closeCalls).toBe(1);
  await render({ recentOpen: false });
  expect(host.querySelector("aside.activity")!.classList.contains("is-open")).toBe(false);
});

test("preview mount and shortcuts make zero requests", async () => {
  await render({ preview: true });
  await click(actionCard("快速记录"));
  const form = document.querySelector<HTMLFormElement>('form[aria-label="新建随记"]')!;
  expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  const close = [...form.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "关闭")!;
  await click(close);
  const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const openChooser = vi.spyOn(fileInput, "click").mockImplementation(() => {});
  await click(actionCard("导入资料"));
  expect(openChooser).not.toHaveBeenCalled();
  expect(sendButton().disabled).toBe(true);
  // 预览下活动面板用静态示例，不请求会话与任务。
  expect(activityList().textContent).toContain("工作站选型讨论");
  expect(fetchMock).not.toHaveBeenCalled();
});
