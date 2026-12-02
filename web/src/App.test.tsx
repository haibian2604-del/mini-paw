// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";

let root: Root;
let host: HTMLDivElement;
type FetchImpl = (input: string | Request | URL, init?: RequestInit) => Promise<Response>;
const fetchMock = vi.fn<FetchImpl>();

function stubDefault(input: Parameters<typeof fetch>[0]) {
  const url = String(input);
  if (url === "/api/health") return Promise.resolve(Response.json({ status: "ok" }));
  if (url.startsWith("/api/chat/sessions")) return Promise.resolve(Response.json({ items: [] }));
  if (url === "/api/tasks" || url === "/api/tasks/role-presets" || url === "/api/skills"
    || url === "/api/document-folders" || url === "/api/briefs" || url === "/api/sources" || url === "/api/documents") {
    return Promise.resolve(Response.json({ items: [] }));
  }
  return Promise.resolve(Response.json({}));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(stubDefault);
  window.location.hash = "";
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  window.location.hash = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// 共享挂载样板：stub 已在 beforeEach 就绪，这里只负责渲染并冲掉首帧请求。
async function renderApp(impl: FetchImpl = stubDefault) {
  fetchMock.mockImplementation(impl);
  await act(async () => root.render(<App />));
  await act(async () => { await Promise.resolve(); });
}

async function navigate(hash: string) {
  const oldURL = window.location.href;
  window.location.hash = hash;
  await act(async () => {
    window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: window.location.href }));
  });
  await act(async () => { await Promise.resolve(); });
}

function setTextarea(textarea: HTMLTextAreaElement, value: string) {
  return act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function homeInput() {
  return host.querySelector<HTMLTextAreaElement>("textarea#home-input")!;
}

function click(element: Element) {
  return act(async () => (element as HTMLElement).click());
}

test("the app shell never polls collections for a nav badge", async () => {
  await renderApp();
  const requested = fetchMock.mock.calls.map(([input]) => String(input));
  expect(requested).not.toContain("/api/collections");
  expect(fetchMock.mock.calls.some(([input]) => String(input).includes("collections"))).toBe(false);
  expect(host.querySelector("form[role='search']")).toBeNull();
  expect(host.querySelector("a[aria-label='通知']")).toBeNull();
  const railLinks = [...host.querySelectorAll("nav[aria-label='工作台导航'] a")].map((a) => a.getAttribute("href"));
  expect(railLinks).toEqual(["#/", "#/documents", "#/notes", "#/settings"]);
});

test("the top bar offers a 最近 toggle on the dashboard only, expanded state and refocus on close", async () => {
  await renderApp();
  const toggle = host.querySelector<HTMLButtonElement>("button[aria-controls='recent-panel']");
  expect(toggle).toBeTruthy();
  expect(toggle!.textContent).toContain("最近");
  expect(toggle!.getAttribute("aria-expanded")).toBe("false");
  await click(toggle!);
  expect(toggle!.getAttribute("aria-expanded")).toBe("true");
  await click(toggle!);
  expect(toggle!.getAttribute("aria-expanded")).toBe("false");
  // 关闭后焦点回到按钮本身。
  expect(document.activeElement).toBe(toggle);
  // 离开首页后按钮不再渲染（用下线提示路由，避免牵起其它页面的请求）。
  await navigate("#/daily");
  expect(host.querySelector("button[aria-controls='recent-panel']")).toBeNull();
  // 再次回到首页时面板回到收起态。
  await navigate("#/");
  const reopenedToggle = host.querySelector<HTMLButtonElement>("button[aria-controls='recent-panel']");
  expect(reopenedToggle).toBeTruthy();
  expect(reopenedToggle!.getAttribute("aria-expanded")).toBe("false");
});

test("the documents route keeps mounting the documents page even with an in-page query", async () => {
  // 「最近工作 · 资料」落到 #/documents?doc=<name>：路由匹配必须剥掉查询参数。
  window.location.hash = "#/documents?doc=%E8%AE%BF%E8%B0%88%E7%BA%AA%E8%A6%81.pdf";
  await renderApp(async (input) => {
    const url = String(input);
    if (url === "/api/briefs" || url === "/api/documents" || url === "/api/sources" || url === "/api/document-folders") {
      return Response.json({ items: [] });
    }
    return Response.json({});
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await Promise.resolve(); });
  // DocumentsPage 挂载（懒加载 + 数据加载后出现「添加文件」入口）。
  expect(host.textContent).toContain("添加文件");
  expect(host.textContent).not.toContain("功能已下线");
  // 简报历史在查询路由下也要加载：请求发出并越过 loading 态（列表收在「简报历史」切换态里）。
  expect(fetchMock.mock.calls.some(([input]) => String(input) === "/api/briefs")).toBe(true);
  expect(host.textContent).not.toContain("正在读取简报历史");
  const group = host.querySelector("[aria-label='资料类型']")!;
  const briefsTab = [...group.querySelectorAll("button")].find((button) => button.textContent === "简报历史") as HTMLElement;
  await click(briefsTab);
  expect(host.textContent).toContain("还没有简报");
});

test("submitting the home composer hands the goal off to a fresh chat", async () => {
  const chatSession = { id: "s-new", title: "新对话", created_at: "2026-11-30T10:00:00", updated_at: "2026-11-30T10:00:00", turns: [] };
  await renderApp(async (input, init) => {
    const url = String(input);
    if (url === "/api/briefs") return Response.json({ items: [] });
    if (url === "/api/chat/sessions" && init?.method === "POST") return Response.json(chatSession);
    return stubDefault(input);
  });
  const input = homeInput();
  expect(input).toBeTruthy();
  await setTextarea(input, "整理本周重点");
  const send = host.querySelector<HTMLButtonElement>(".home-send")!;
  await click(send);
  await act(async () => { await Promise.resolve(); });
  // 跳转到 Chat 子视图，首页画布卸载，goal 经 App 层 handoff 就位。
  expect(window.location.hash).toBe("#/chat");
  expect(host.textContent).not.toContain("今天想处理什么？");
  const chatInput = host.querySelector<HTMLTextAreaElement>("textarea#chat-question");
  expect(chatInput).toBeTruthy();
  expect(chatInput!.value).toBe("整理本周重点");
});

test("submitting the home composer in agent mode prefills the task goal", async () => {
  await renderApp();
  await click([...host.querySelectorAll<HTMLButtonElement>(".home-action")].find((button) => button.textContent?.includes("开始 Agent"))!);
  await setTextarea(homeInput(), "盘点归档流程");
  await click(host.querySelector<HTMLButtonElement>(".home-send")!);
  await act(async () => { await Promise.resolve(); });
  expect(window.location.hash).toBe("#/task");
  const goalInput = host.querySelector<HTMLTextAreaElement>("textarea#task-goal");
  expect(goalInput).toBeTruthy();
  expect(goalInput!.value).toBe("盘点归档流程");
});

test("clicking a recent chat record opens that session's detail", async () => {
  const turn = {
    id: "t1", session_id: "s1", request_id: "r1", user_text: "上次聊到的归档问题", assistant_text: "已经整理完毕",
    status: "completed", error_code: null, model_id: "test-model", source_names: [],
    created_at: "2026-11-30T10:01:00Z", finished_at: "2026-11-30T10:02:00Z",
  };
  const listSession = { id: "s1", title: "整理访谈要点", created_at: "2026-11-30T10:00:00Z", updated_at: "2026-11-30T10:02:00Z", turns: [turn] };
  await renderApp(async (input) => {
    const url = String(input);
    if (url === "/api/chat/sessions") return Response.json({ items: [listSession] });
    if (url === "/api/chat/sessions/s1") return Response.json({ ...listSession });
    return stubDefault(input);
  });
  await click(host.querySelector(".activity-list button.record")!);
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
  expect(window.location.hash).toBe("#/chat");
  // 旧会话详情就位：标题进页头，消息在消息区，而不是停在欢迎页。
  expect(host.textContent).toContain("整理访谈要点");
  expect(host.textContent).toContain("上次聊到的归档问题");
  expect(host.textContent).not.toContain("今天，有什么想一起解决？");
});

test("clicking a recent task record opens that task's review", async () => {
  const reviewed = {
    id: "t1", request_id: "r1", goal: "发布新版本检查清单", status: "awaiting_confirmation", error_code: null,
    model_id: "test-model", model_profile_id: null, source_names: [], result: null, role_name: null,
    skill_name: null, skill_snapshot: null,
    created_at: "2026-11-30T09:00:00Z", started_at: null, finished_at: null,
    steps: [{ id: "st1", step_index: 1, title: "核对清单", description: "逐项核对", status: "pending", output: null }],
  };
  await renderApp(async (input) => {
    const url = String(input);
    if (url === "/api/tasks") {
      return Response.json({ items: [{ id: "t1", goal: reviewed.goal, status: "awaiting_confirmation", created_at: reviewed.created_at }] });
    }
    if (url === "/api/tasks/t1") return Response.json(reviewed);
    return stubDefault(input);
  });
  // 任务页签 -> 点任务记录。
  await click([...host.querySelectorAll<HTMLButtonElement>(".activity-tabs button")].find((button) => button.textContent?.trim() === "任务")!);
  await click(host.querySelector(".activity-list button.record")!);
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
  expect(window.location.hash).toBe("#/task");
  expect(host.textContent).toContain("发布新版本检查清单");
  expect(host.textContent).toContain("执行计划");
});

test("returning home restores the original mode's composer draft", async () => {
  await renderApp();
  // Agent 模式下打草稿：模式和文本都由 App 持有，进入子视图再返回后原样恢复。
  await click([...host.querySelectorAll<HTMLButtonElement>(".home-action")].find((button) => button.textContent?.includes("开始 Agent"))!);
  await setTextarea(homeInput(), "agent 未发送目标");
  await navigate("#/chat");
  expect(host.querySelector("textarea#chat-question")).toBeTruthy();
  await navigate("#/");
  expect(modeButton("Agent").getAttribute("aria-pressed")).toBe("true");
  expect(homeInput().value).toBe("agent 未发送目标");
  // Chat 模式草稿互不串扰。
  await click(modeButton("Chat"));
  expect(homeInput().value).toBe("");
});

test("assistant subviews render without the home activity rail", async () => {
  await renderApp();
  expect(host.querySelector("aside.activity")).not.toBeNull();
  for (const subview of ["#/chat", "#/task"]) {
    await navigate(subview);
    expect(host.querySelector("aside.activity")).toBeNull();
    expect(host.textContent).not.toContain("最近工作");
    expect(host.textContent).toContain("返回工作台首页");
  }
});

test("documents 带入对话 carries the confirmed sources into a fresh chat", async () => {
  window.location.hash = "#/documents";
  await renderApp(async (input) => {
    const url = String(input);
    if (url === "/api/documents") return Response.json({ items: [{ id: "d1", relative_path: "访谈纪要.pdf", tags: [], available: true }] });
    if (url === "/api/documents/d1/chunks") return Response.json({ items: [{ index: 1, characters: 4, text: "片段内容" }], truncated: false });
    if (url === "/api/sources") return Response.json({ items: [{ name: "访谈纪要.pdf", format: "pdf", size: 128 }] });
    return stubDefault(input);
  });
  // DocumentsPage 是懒加载：多冲几轮让首屏列表就位。
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await Promise.resolve(); });
  const clickLabel = async (label: string) => {
    const button = [...document.querySelectorAll<HTMLElement>("button, [role=\"checkbox\"]")].find((item) =>
      item.getAttribute("aria-label") === label
      || item.textContent?.trim() === label
      || (!!item.textContent && item.textContent.trim().startsWith(`${label} `)));
    expect(button, label).toBeTruthy();
    await click(button!);
  };
  await clickLabel("选取 访谈纪要.pdf");
  await clickLabel("本轮选材");
  await clickLabel("带入 AI 助手对话");
  await clickLabel("确认并带入对话");
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
  // 跳到 Chat 子视图，且片段经 handoff 就位（这是「有 sources、无 goal」的消费路径）。
  expect(window.location.hash).toBe("#/chat");
  const panel = host.querySelector("aside[aria-label='本轮已确认资料']");
  expect(panel).toBeTruthy();
  expect(panel!.textContent).toContain("访谈纪要.pdf");
  expect(panel!.textContent).toContain("4 字符");
  // 不带 goal：草稿留空，停在欢迎页（新对话）。
  expect(host.querySelector<HTMLTextAreaElement>("textarea#chat-question")!.value).toBe("");
  expect(host.textContent).toContain("今天，有什么想一起解决？");
});

test("新建对话 starts a blank chat flow, not a prefilled one", async () => {
  await renderApp();
  await setTextarea(homeInput(), "这条草稿不应被带进新建对话");
  await click([...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === "新建对话")!);
  await act(async () => { await Promise.resolve(); });
  expect(window.location.hash).toBe("#/chat");
  const chatInput = host.querySelector<HTMLTextAreaElement>("textarea#chat-question")!;
  expect(chatInput.value).toBe("");
  expect(host.textContent).toContain("今天，有什么想一起解决？");
});

function modeButton(label: string) {
  return [...host.querySelectorAll<HTMLButtonElement>(".composer-modes button")]
    .find((button) => button.textContent?.trim() === label)!;
}

test.each([
  "/articles",
  "/articles/abc",
  "/assets/collections",
  "/daily",
  "/connections/github?view=notifications",
  "/connections/activity",
  "/connections/trending",
  "/connections/platforms",
  "/jobs",
  "/jobs/record-1",
  "/jobs/resumes",
])("visiting decommissioned %s shows the offline notice, not the old page", async (hash) => {
  window.location.hash = hash;
  await renderApp(async (input) => {
    const url = String(input);
    if (url === "/api/briefs" || url === "/api/documents" || url === "/api/sources") return Response.json({ items: [] });
    return Response.json({});
  });
  await act(async () => { await Promise.resolve(); });
  expect(host.textContent).toContain("功能已下线");
  expect(host.textContent).toContain("仍完整保留在本机");
  const back = [...host.querySelectorAll("a")].find((a) => a.getAttribute("href") === "#/" && a.textContent?.includes("返回工作台"));
  expect(back).toBeTruthy();
  // 旧页面不渲染，也不发起下线模块的请求。
  expect(host.textContent).not.toContain("AIHOT");
  const requested = fetchMock.mock.calls.map(([input]) => String(input));
  expect(requested.some((url) => /\/api\/(collections|github|articles|ai-daily|jobs|resume-versions|reminders|daily-todos|github-trending|github-tracking)/.test(url))).toBe(false);
});

test("the offline notice's 返回工作台 button navigates back to the dashboard", async () => {
  window.location.hash = "#/daily";
  await renderApp(async (input) => {
    const url = String(input);
    if (url === "/api/briefs") return Response.json({ items: [] });
    return Response.json({});
  });
  await act(async () => { await Promise.resolve(); });
  const back = [...host.querySelectorAll("a")].find((a) => a.getAttribute("href") === "#/" && a.textContent?.includes("返回工作台"))!;
  expect(back).toBeTruthy();
  await navigate("#/");
  expect(host.querySelector("[aria-label='功能已下线提示']")).toBeNull();
  expect(host.textContent).not.toContain("功能已下线");
});
