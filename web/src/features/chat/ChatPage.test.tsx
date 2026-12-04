// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { CHAT_DRAFT_KEY, type ChatSession, type ChatTurn } from "./api";
import { ChatMessageList, ChatPage, ChatSessionList } from "./ChatPage";
import { PromptPicker } from "@/features/assistant/Controls";

function turn(overrides: Partial<ChatTurn> = {}): ChatTurn {
  return {
    id: "t1", session_id: "s1", request_id: "r1", user_text: "这个问题怎么处理？",
    assistant_text: null, status: "running", error_code: null, model_id: "test-model",
    source_names: [], created_at: "2026-01-01T00:01:00Z", finished_at: null,
    ...overrides,
  };
}

function session(id: string, title: string): ChatSession {
  return { id, title, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
}

test("preview renders example sessions with disabled composer and never fetches", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  try {
    const html = renderToStaticMarkup(<ChatPage preview />);
    expect(html).toContain("工作站选型讨论");
    expect(html).toContain("消息可作为后续上下文。确认的资料片段仅用于本轮。");
    expect(html).toContain("发送");
    expect(html).toContain('disabled=""');
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
  }
});

function stubSessionStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  });
  return store;
}

test("real mode always discloses context use in the composer section", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  try {
    const html = renderToStaticMarkup(<ChatPage preview={false} />);
    expect(html).toContain("消息可作为后续上下文。确认的资料片段仅用于本轮。");
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
  }
});

test("first frame adopts the handoff draft from sessionStorage without fetching", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  const store = stubSessionStorage();
  try {
    sessionStorage.setItem(CHAT_DRAFT_KEY, "来自模板");
    const html = renderToStaticMarkup(<ChatPage preview={false} />);
    expect(html).toContain("来自模板");
    expect(store.get(CHAT_DRAFT_KEY)).toBe("来自模板");
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    sessionStorage.removeItem(CHAT_DRAFT_KEY);
    vi.unstubAllGlobals();
    fetchSpy.mockRestore();
  }
});

test("handoff draft survives repeated renders over one sessionStorage (strict-mode double pass)", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  const store = stubSessionStorage();
  try {
    sessionStorage.setItem(CHAT_DRAFT_KEY, "来自模板");
    const first = renderToStaticMarkup(<ChatPage preview={false} />);
    const second = renderToStaticMarkup(<ChatPage preview={false} />);
    expect(first).toContain("来自模板");
    expect(second).toContain("来自模板");
    expect(store.get(CHAT_DRAFT_KEY)).toBe("来自模板");
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    sessionStorage.removeItem(CHAT_DRAFT_KEY);
    vi.unstubAllGlobals();
    fetchSpy.mockRestore();
  }
});

test("message list shows body and status labels with retry on failures", () => {
  const turns: ChatTurn[] = [
    turn({ status: "completed", assistant_text: "**已完成的答复**正文" }),
    turn({ id: "t2", status: "failed", error_code: "model_error", user_text: "失败的问题" }),
    turn({ id: "t3", status: "cancelled", user_text: "被停止的问题" }),
  ];
  const html = renderToStaticMarkup(<ChatMessageList turns={turns} />);
  expect(html).toContain("这个问题怎么处理？");
  expect(html).toContain("已完成");
  expect(html).toContain("已完成的答复");
  expect(html).toContain("失败");
  expect(html).toContain("重试");
  expect(html).toContain("已停止");
});

test("session list marks the active session", () => {
  const html = renderToStaticMarkup(
    <ChatSessionList sessions={[session("s1", "求职讨论"), session("s2", "资料问答")]} activeId="s2" onOpen={() => {}} />,
  );
  expect(html).toContain("求职讨论");
  expect(html).toContain("资料问答");
  expect(html).toContain('aria-current="true"');
});

test("chat uses the shared top bar, a welcome canvas with quick cards and a dedicated composer", () => {
  const html = renderToStaticMarkup(<ChatPage preview={false} />);
  expect(html).toContain('class="chat-layout"');
  expect(html).toContain("AI 助手");
  expect(html).toContain("新对话");
  expect(html).toContain('aria-label="助手模式"');
  expect(html).toContain("历史记录");
  expect(html).toContain("已确认资料 0/4");
  expect(html).toContain("今天，有什么想一起解决？");
  // 2x2 快捷卡：只填草稿不自动发送；指南卡提供实际说明入口。
  expect(html).toContain("梳理今日重点");
  expect(html).toContain("解析本机文档");
  expect(html).toContain("匹配简历与 JD");
  expect(html).toContain("查看使用指南");
  expect(html).toContain("填入草稿，不会自动发送");
  expect(html).toContain('id="chat-question"');
  expect(html).toContain("选择资料 · 0/4");
  expect(html).toContain("Prompt 模板");
  expect(html).toContain('aria-label="模型与思考"');
});

test("the usage guide dialog explains sources and boundaries", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn());
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((item) => item.textContent?.includes(label));
    expect(button, label).toBeDefined();
    await act(async () => button!.click());
  };
  try {
    await act(async () => root.render(<ChatPage preview={false} />));
    await click("查看使用指南");
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("只随当轮消息发送");
    expect(dialog?.textContent).toContain("Agent 任务流");
    expect(dialog?.querySelector('a[href="#/documents"]')).toBeDefined();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});


test("the sources drawer changes counts only on confirmation or removal", async () => {
  const source = { source_id: "S1", name: "本轮资料.md", text: "原文🐾\n" };
  const current = session("s1", "资料会话");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async (path: string) => Response.json({
    "/api/chat/sessions": { items: [current] },
    "/api/chat/sessions/s1": { ...current, turns: [] },
    "/api/documents": { items: [{ id: "doc", relative_path: source.name, available: true }] },
    "/api/documents/doc/chunks": { items: [{ index: 1, text: source.text, characters: 99 }] },
  }[path] ?? {})));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const click = async (label: string) => {
    const button = [...document.querySelectorAll("button")].find((item) =>
      item.textContent?.trim().startsWith(label) || item.getAttribute("aria-label") === label);
    expect(button, label).toBeDefined();
    await act(async () => button!.click());
  };
  const drawer = () => document.querySelector('[role="dialog"]');
  try {
    await act(async () => root.render(<ChatPage preview={false} />));
    // 顶栏与 composer 的入口都打开同一个抽屉。
    await click("已确认资料 0/4");
    expect(drawer()?.textContent).toContain("暂无已确认资料");
    await click(source.name);
    await click("选用此片段");
    // 预览不等于确认：未点「确认片段」前计数与标签都不变。
    expect(host.textContent).toContain("已确认资料 0/4");
    await click("关闭");
    expect(drawer()).toBeNull();

    await click("选择资料 · 0/4");
    await click(source.name);
    await click("选用此片段");
    await click("确认片段");
    // 明确确认后才更新计数与标签（composer 胶囊 + 顶栏计数）。
    expect(drawer()).toBeNull();
    expect(host.textContent).toContain("已确认资料 1/4");
    expect(host.querySelector('[aria-label="移除资料：本轮资料.md"]')).toBeDefined();

    await click(`移除资料：${source.name}`);
    expect(host.textContent).toContain("已确认资料 0/4");
    expect(host.querySelector('[aria-label="移除资料：本轮资料.md"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("the prompt picker offers template use and a link into prompt management", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({
    items: [{ id: "p1", name: "周报模板", content: "总结 {week} 的进展", tags: [] }],
  })));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<PromptPicker disabled={false} onUse={vi.fn()} />));
    const trigger = [...host.querySelectorAll("button")].find((item) => item.textContent?.includes("Prompt 模板"));
    expect(trigger).toBeDefined();
    await act(async () => trigger!.click());
    const link = [...document.querySelectorAll("a")].find((item) => item.getAttribute("href") === "#/assets/prompts");
    expect(link?.textContent).toContain("管理 Prompt 模板");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
