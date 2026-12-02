// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import App from "./App";

test("the app shell never polls collections for a nav badge", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async (input) => Response.json(String(input).includes("/api/briefs") ? { items: [] } : {}));
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<App />));
    const requested = fetchSpy.mock.calls.map(([input]) => String(input));
    expect(requested).not.toContain("/api/collections");
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes("collections"))).toBe(false);
    expect(host.querySelector("form[role='search']")).toBeNull();
    expect(host.querySelector("a[aria-label='通知']")).toBeNull();
    const railLinks = [...host.querySelectorAll("nav[aria-label='工作台导航'] a")].map((a) => a.getAttribute("href"));
    expect(railLinks).toEqual(["#/", "#/documents", "#/notes", "#/settings"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("the top bar offers a 最近 toggle on the dashboard only, expanded state and refocus on close", async () => {
  window.location.hash = "";
  const fetchSpy = vi.fn<typeof fetch>(async (input) => Response.json(String(input).includes("/api/briefs") ? { items: [] } : {}));
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<App />));
    await act(async () => { await Promise.resolve(); });
    const toggle = host.querySelector<HTMLButtonElement>("button[aria-controls='recent-panel']");
    expect(toggle).toBeTruthy();
    expect(toggle!.textContent).toContain("最近");
    expect(toggle!.getAttribute("aria-expanded")).toBe("false");
    await act(async () => toggle!.click());
    expect(toggle!.getAttribute("aria-expanded")).toBe("true");
    await act(async () => toggle!.click());
    expect(toggle!.getAttribute("aria-expanded")).toBe("false");
    // 关闭后焦点回到按钮本身。
    expect(document.activeElement).toBe(toggle);
    // 离开首页后按钮不再渲染（用下线提示路由，避免牵起其它页面的请求）。
    const oldURL = window.location.href;
    await act(async () => { window.location.hash = "#/daily"; window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: window.location.href })); });
    await act(async () => { await Promise.resolve(); });
    expect(host.querySelector("button[aria-controls='recent-panel']")).toBeNull();
    // 再次回到首页时面板回到收起态。
    await act(async () => { window.location.hash = "#/"; window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL: window.location.href, newURL: window.location.href.replace("#/daily", "#/") })); });
    await act(async () => { await Promise.resolve(); });
    const reopenedToggle = host.querySelector<HTMLButtonElement>("button[aria-controls='recent-panel']");
    expect(reopenedToggle).toBeTruthy();
    expect(reopenedToggle!.getAttribute("aria-expanded")).toBe("false");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.location.hash = "";
    vi.unstubAllGlobals();
  }
});

test("the documents route keeps mounting the documents page even with an in-page query", async () => {
  // 「最近工作 · 资料」落到 #/documents?doc=<name>：路由匹配必须剥掉查询参数。
  window.location.hash = "#/documents?doc=%E8%AE%BF%E8%B0%88%E7%BA%AA%E8%A6%81.pdf";
  const fetchSpy = vi.fn<typeof fetch>(async (input) => Response.json(String(input).includes("/api/briefs") || String(input).includes("/api/documents") || String(input).includes("/api/sources") || String(input).includes("/api/document-folders") ? { items: [] } : {}));
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<App />));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    await act(async () => { await Promise.resolve(); });
    // DocumentsPage 挂载（懒加载 + 数据加载后出现「添加文件」入口）。
    expect(host.textContent).toContain("添加文件");
    expect(host.textContent).not.toContain("功能已下线");
    // 简报历史在查询路由下也要加载：请求发出并越过 loading 态。
    expect(fetchSpy.mock.calls.some(([input]) => String(input) === "/api/briefs")).toBe(true);
    expect(host.textContent).not.toContain("正在读取简报历史");
    expect(host.textContent).toContain("还没有简报");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.location.hash = "";
    vi.unstubAllGlobals();
  }
});

test("submitting the home composer hands the goal off to a fresh chat", async () => {
  window.location.hash = "";
  const chatSession = { id: "s-new", title: "新对话", created_at: "2026-11-30T10:00:00", updated_at: "2026-11-30T10:00:00", turns: [] };
  const fetchSpy = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url === "/api/briefs") return Response.json({ items: [] });
    if (url === "/api/chat/sessions" && init?.method === "POST") return Response.json(chatSession);
    return Response.json({});
  });
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<App />));
    await act(async () => { await Promise.resolve(); });
    const input = host.querySelector<HTMLTextAreaElement>("textarea#home-input")!;
    expect(input).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "整理本周重点");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const send = host.querySelector<HTMLButtonElement>(".home-send")!;
    await act(async () => send.click());
    await act(async () => { await Promise.resolve(); });
    // 跳转到 Chat 子视图，首页画布卸载，goal 经现有草稿通道就位（Task 3 改由 handoff 消费）。
    expect(window.location.hash).toBe("#/chat");
    expect(host.textContent).not.toContain("今天想处理什么？");
    const chatInput = host.querySelector<HTMLTextAreaElement>("textarea#chat-question");
    expect(chatInput).toBeTruthy();
    expect(chatInput!.value).toBe("整理本周重点");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.location.hash = "";
    vi.unstubAllGlobals();
  }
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
  const fetchSpy = vi.fn<typeof fetch>(async (input) => Response.json(String(input).includes("/api/briefs") || String(input).includes("/api/documents") || String(input).includes("/api/sources") ? { items: [] } : {}));
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<App />));
    await act(async () => { await Promise.resolve(); });
    expect(host.textContent).toContain("功能已下线");
    expect(host.textContent).toContain("仍完整保留在本机");
    const back = [...host.querySelectorAll("a")].find((a) => a.getAttribute("href") === "#/" && a.textContent?.includes("返回工作台"));
    expect(back).toBeTruthy();
    // 旧页面不渲染，也不发起下线模块的请求。
    expect(host.textContent).not.toContain("AIHOT");
    const requested = fetchSpy.mock.calls.map(([input]) => String(input));
    expect(requested.some((url) => /\/api\/(collections|github|articles|ai-daily|jobs|resume-versions|reminders|daily-todos|github-trending|github-tracking)/.test(url))).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.location.hash = "";
    vi.unstubAllGlobals();
  }
});

test("the offline notice's 返回工作台 button navigates back to the dashboard", async () => {
  window.location.hash = "#/daily";
  const fetchSpy = vi.fn<typeof fetch>(async (input) => Response.json(String(input).includes("/api/briefs") ? { items: [] } : {}));
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<App />));
    await act(async () => { await Promise.resolve(); });
    const back = [...host.querySelectorAll("a")].find((a) => a.getAttribute("href") === "#/" && a.textContent?.includes("返回工作台"))!;
    expect(back).toBeTruthy();
    const oldURL = window.location.href;
    await act(async () => { window.location.hash = "#/"; window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: window.location.href })); });
    await act(async () => { await Promise.resolve(); });
    expect(host.querySelector("[aria-label='功能已下线提示']")).toBeNull();
    expect(host.textContent).not.toContain("功能已下线");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.location.hash = "";
    vi.unstubAllGlobals();
  }
});
