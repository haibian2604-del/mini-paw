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

test("chat uses a welcome canvas, collapsed history and a dedicated composer", () => {
  const html = renderToStaticMarkup(<ChatPage preview={false} />);
  expect(html).toContain('class="chat-layout assistant-grid"');
  expect(html).toContain("历史记录");
  expect(html).toContain("今天，有什么想一起解决？");
  expect(html).toContain('id="chat-question"');
  expect(html).toContain("选择本轮资料");
});


test("the source panel changes only on confirmation or removal and counts the sent text", async () => {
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
  try {
    await act(async () => root.render(<ChatPage preview={false} />));
    const panel = host.querySelector("aside")!;
    expect(panel.textContent).toContain("暂无已确认资料");
    await click("选择本轮资料");
    await click(source.name);
    await click("选用此片段");
    await click("关闭");
    expect(panel.textContent).toContain("暂无已确认资料");

    await click("选择本轮资料");
    await click(source.name);
    await click("选用此片段");
    await click("确认片段");
    expect(panel.querySelector("li")?.textContent).toContain(source.name);
    expect(panel.querySelector("li")?.textContent).toContain("4 字符");
    await click(`移除资料：${source.name}`);
    expect(panel.textContent).toContain("暂无已确认资料");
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
