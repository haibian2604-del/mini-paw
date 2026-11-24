import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { CHAT_DRAFT_KEY, type ChatSession, type ChatTurn } from "./api";
import { ChatMessageList, ChatPage, ChatSessionList } from "./ChatPage";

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
    expect(html).toContain("会话消息可能作为后续对话上下文发送，原始资料片段仅用于本轮");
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
    expect(html).toContain("会话消息可能作为后续对话上下文发送，原始资料片段仅用于本轮");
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
  expect(html).toContain('class="chat-layout"');
  expect(html).toContain('class="chat-history"');
  expect(html).toContain("今天，有什么想一起解决？");
  expect(html).toContain('id="chat-question"');
  expect(html).toContain("选择本轮资料");
});
