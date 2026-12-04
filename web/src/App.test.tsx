// @vitest-environment happy-dom
import { act, StrictMode } from "react";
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
  await act(async () => root.render(<StrictMode><App /></StrictMode>));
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
  const railLinks = [...host.querySelectorAll("nav[aria-label='主导航'] a")].map((a) => a.getAttribute("href"));
  // 合并后恢复工作台入口：/dashboard 独立路由，默认入口仍是助手。
  expect(railLinks).toEqual(["#/dashboard", "#/chat", "#/documents", "#/notes", "#/settings"]);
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
  await navigate("#/documents?tab=briefs");
  expect(host.textContent).toContain("还没有简报");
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
  // 跳到 Chat 子视图，且片段经 handoff 就位（这是「有 sources、无 goal」的消费路径）；
  // 合并后的助手 UI 用 composer 资料标签展示已确认片段。
  expect(window.location.hash).toBe("#/chat");
  const composerSources = host.querySelector(".composer-sources");
  expect(composerSources).toBeTruthy();
  expect(composerSources!.textContent).toContain("访谈纪要.pdf");
  // 不带 goal：草稿留空，停在欢迎页（新对话）。
  expect(host.querySelector<HTMLTextAreaElement>("textarea#chat-question")!.value).toBe("");
  expect(host.textContent).toContain("今天，有什么想一起解决？");
  const enter = async (selector: string, value: string) => {
    const field = host.querySelector<HTMLTextAreaElement>(selector)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  await enter("#chat-question", "保留对话草稿");
  await navigate("#/task");
  await enter("#task-goal", "保留任务目标");
  await navigate("#/chat");
  expect(host.querySelector<HTMLTextAreaElement>("#chat-question")?.value).toBe("保留对话草稿");
  // 回到 Chat 后已确认片段仍在 composer 资料标签里（助手 UI 改为共享抽屉 + 标签）。
  expect(host.querySelector(".composer-sources")?.textContent).toContain("访谈纪要.pdf");
  await navigate("#/task");
  expect(host.querySelector<HTMLTextAreaElement>("#task-goal")?.value).toBe("保留任务目标");

});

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
  const back = [...host.querySelectorAll("a")].find((a) => a.getAttribute("href") === "#/" && a.textContent?.includes("返回 AI 助手"));
  expect(back).toBeTruthy();
  // 旧页面不渲染，也不发起下线模块的请求。
  expect(host.textContent).not.toContain("AIHOT");
  const requested = fetchMock.mock.calls.map(([input]) => String(input));
  expect(requested.some((url) => /\/api\/(collections|github|articles|ai-daily|jobs|resume-versions|reminders|daily-todos|github-trending|github-tracking)/.test(url))).toBe(false);
});

test("the offline notice's 返回 AI 助手 button navigates back to the assistant", async () => {
  window.location.hash = "#/daily";
  await renderApp(async (input) => {
    const url = String(input);
    if (url === "/api/briefs") return Response.json({ items: [] });
    return Response.json({});
  });
  await act(async () => { await Promise.resolve(); });
  const back = [...host.querySelectorAll("a")].find((a) => a.getAttribute("href") === "#/" && a.textContent?.includes("返回 AI 助手"))!;
  expect(back).toBeTruthy();
  await navigate("#/");
  expect(host.querySelector("[aria-label='功能已下线提示']")).toBeNull();
  expect(host.textContent).not.toContain("功能已下线");
});

test("the root opens Chat with one mode switcher and no dashboard", async () => {
  await renderApp();
  expect(host.querySelector("#chat-question")).not.toBeNull();
  expect(host.querySelector("aside.activity")).toBeNull();
  expect(host.querySelectorAll("[aria-label='助手模式']")).toHaveLength(1);
  expect(host.querySelector("[aria-label='助手模式'] [aria-pressed='true']")?.textContent).toBe("Chat");
  await navigate("#/task");
  expect(host.querySelector("[aria-label='助手模式'] [aria-pressed='true']")?.textContent).toBe("Agent");
});
