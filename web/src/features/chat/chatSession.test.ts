import { expect, test, vi } from "vitest";
import type { ChatSession, ChatSource, ChatTurn } from "./api";
import { createChatSession, type ChatDeps } from "./chatSession";

function session(id: string, title = "新对话"): ChatSession {
  return { id, title, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" };
}

function turn(overrides: Partial<ChatTurn> = {}): ChatTurn {
  return {
    id: "t1", session_id: "s1", request_id: "r1", user_text: "问题",
    assistant_text: null, status: "running", error_code: null,
    model_id: "test-model", source_names: [],
    created_at: "2026-01-01T00:01:00Z", finished_at: null,
    ...overrides,
  };
}

const SOURCE: ChatSource = { source_id: "S1", name: "简历.pdf", text: "简历正文" };

function sse(frames: string): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(frames));
      controller.close();
    },
  }), { status: 200 });
}

function streamUntilAbort(signal: AbortSignal, onAbort?: () => void): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(
        'event: started\r\ndata: {"id":"t-run"}\r\n\r\nevent: delta\r\ndata: {"text":"你"}\r\n\r\n',
      ));
      const fail = () => {
        onAbort?.();
        controller.error(signal.reason);
      };
      if (signal.aborted) fail();
      else signal.addEventListener("abort", fail, { once: true });
    },
  }), { status: 200 });
}

function storeDeps(
  store: { sessions: ChatSession[] },
  stream: (body: { request_id: string; text: string; sources: ChatSource[] }, signal: AbortSignal) => Promise<Response>,
): ChatDeps {
  return {
    listSessions: async () => store.sessions.map(({ turns: _turns, ...rest }) => rest),
    createSession: async () => { throw new Error("unexpected createSession"); },
    getSession: async (id) => {
      const found = store.sessions.find((item) => item.id === id);
      if (!found) throw new Error("找不到该会话");
      return found;
    },
    deleteSession: async () => { throw new Error("unexpected deleteSession"); },
    renameSession: async () => { throw new Error("unexpected renameSession"); },
    openStream: (_sessionId, body, signal) => stream(body, signal),
    takeHandoffDraft: () => "",
  };
}

test("load and open expose sessions and detail turns", async () => {
  const detail = {
    ...session("s1"),
    turns: [turn({ status: "completed", assistant_text: "答复", source_names: ["简历.pdf"] })],
  };
  const deps: ChatDeps = {
    listSessions: async () => [session("s1")],
    createSession: async () => { throw new Error("unexpected createSession"); },
    getSession: async (id) => {
      if (id !== "s1") throw new Error("找不到该会话");
      return detail;
    },
    deleteSession: async () => { throw new Error("unexpected deleteSession"); },
    renameSession: async () => { throw new Error("unexpected renameSession"); },
    openStream: async () => { throw new Error("unexpected openStream"); },
    takeHandoffDraft: () => "",
  };
  const chat = createChatSession(deps, () => {});
  expect(chat.view().sessions).toEqual([]);
  await chat.load();
  expect(chat.view().sessions).toEqual([session("s1")]);
  await chat.open("s1");
  expect(chat.view().sessionId).toBe("s1");
  expect(chat.view().detail?.turns).toEqual([turn({ status: "completed", assistant_text: "答复", source_names: ["简历.pdf"] })]);
});

test("send streams deltas then clears draft, sources and output", async () => {
  const store = { sessions: [{ ...session("s1"), turns: [] as ChatTurn[] }] };
  let sentRequest: { request_id: string; text: string; sources: ChatSource[] } | undefined;
  const deps = storeDeps(store, async (_body, _signal) => {
    throw new Error("unused");
  });
  deps.openStream = async (_sessionId, body, _signal) => {
    await Promise.resolve();
    sentRequest = body;
    store.sessions[0].turns!.push(turn({
      id: "t9", request_id: body.request_id, user_text: body.text,
      status: "completed", assistant_text: "你好", source_names: ["简历.pdf"],
      finished_at: "2026-01-01T00:02:00Z",
    }));
    return Promise.resolve(sse(
      'event: started\r\ndata: {"id":"t9"}\r\n\r\n' +
      'event: delta\r\ndata: {"text":"你"}\r\n\r\n' +
      'event: delta\r\ndata: {"text":"好"}\r\n\r\n' +
      'event: completed\r\ndata: {"id":"t9"}\r\n\r\n',
    ));
  };
  const chat = createChatSession(deps, () => {});
  await chat.load();
  await chat.open("s1");
  chat.setDraft("问题");
  chat.setSources([SOURCE]);
  const sending = chat.send();
  expect(chat.view().pendingText).toBe("问题");
  await sending;
  expect(sentRequest?.text).toBe("问题");
  expect(sentRequest?.sources).toEqual([SOURCE]);
  expect(sentRequest?.request_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  const state = chat.view();
  expect(state.running).toBe(false);
  expect(state.draft).toBe("");
  expect(state.sources).toEqual([]);
  expect(state.output).toBe("");
  expect(state.pendingText).toBeUndefined();
  expect(state.detail?.turns?.[0]?.assistant_text).toBe("你好");
});

test("model failure keeps draft and sources and sets error", async () => {
  const store = {
    sessions: [{
      ...session("s1"),
      turns: [turn({ id: "t9", status: "failed", error_code: "model_error" })],
    }],
  };
  const deps = storeDeps(store, async () => sse(
    'event: started\r\ndata: {"id":"t9"}\r\n\r\n' +
    'event: error\r\ndata: {"id":"t9","code":"model_error","message":"模型调用失败"}\r\n\r\n',
  ));
  const chat = createChatSession(deps, () => {});
  await chat.load();
  await chat.open("s1");
  chat.setDraft("问题");
  chat.setSources([SOURCE]);
  await chat.send();
  const state = chat.view();
  expect(state.error).toBe("模型调用失败");
  expect(state.draft).toBe("问题");
  expect(state.sources).toEqual([SOURCE]);
  expect(state.running).toBe(false);
});

test("stop aborts the stream, rereads detail and restores draft", async () => {
  const store = { sessions: [{ ...session("s1"), turns: [turn({ id: "t-run" })] }] };
  const deps = storeDeps(store, async (_body, signal) => streamUntilAbort(signal, () => {
    const running = store.sessions[0].turns!.find((item) => item.id === "t-run");
    if (running) running.status = "cancelled";
  }));
  const chat = createChatSession(deps, () => {});
  await chat.load();
  await chat.open("s1");
  chat.setDraft("未发送完成的问题");
  const sending = chat.send();
  await vi.waitFor(() => expect(chat.view().output).toBe("你"));
  chat.stop();
  await sending;
  const state = chat.view();
  expect(state.running).toBe(false);
  expect(state.draft).toBe("未发送完成的问题");
  expect(state.detail?.turns?.[0]?.status).toBe("cancelled");
});

test("stop keeps the partial output received so far", async () => {
  const store = { sessions: [{ ...session("s1"), turns: [turn({ id: "t-run" })] }] };
  const deps = storeDeps(store, async (_body, signal) => streamUntilAbort(signal, () => {
    const running = store.sessions[0].turns!.find((item) => item.id === "t-run");
    if (running) running.status = "cancelled";
  }));
  const chat = createChatSession(deps, () => {});
  await chat.load();
  await chat.open("s1");
  chat.setDraft("问题");
  const sending = chat.send();
  await vi.waitFor(() => expect(chat.view().output).toBe("你"));
  chat.stop();
  await sending;
  const state = chat.view();
  expect(state.running).toBe(false);
  expect(state.output).toBe("你");
});

test("duplicate request reopens the session holding the existing turn", async () => {
  const store = {
    sessions: [{
      ...session("s1"),
      turns: [turn({ id: "t-exists", request_id: "old", status: "completed", assistant_text: "已有答复" })],
    }],
  };
  const deps = storeDeps(store, async () => new Response(
    JSON.stringify({ error: { code: "request_exists", message: "该请求已提交过，请勿重复发送。" }, turn_id: "t-exists" }),
    { status: 409 },
  ));
  const chat = createChatSession(deps, () => {});
  await chat.load();
  await chat.open("s1");
  chat.setDraft("问题");
  await expect(chat.send()).resolves.toBeUndefined();
  const state = chat.view();
  expect(state.running).toBe(false);
  expect(state.error).toBeUndefined();
  expect(state.statusMessage).toBe("该请求已提交过，请勿重复发送。");
  expect(state.detail?.turns?.[0]?.id).toBe("t-exists");
});

test("open clears the previous session's draft and sources", async () => {
  const store = {
    sessions: [
      { ...session("s1"), turns: [] as ChatTurn[] },
      { ...session("s2"), turns: [] as ChatTurn[] },
    ],
  };
  const deps = storeDeps(store, async () => { throw new Error("unexpected openStream"); });
  const chat = createChatSession(deps, () => {});
  await chat.load();
  await chat.open("s1");
  chat.setDraft("问题");
  chat.setSources([SOURCE]);
  await chat.open("s2");
  const state = chat.view();
  expect(state.sessionId).toBe("s2");
  expect(state.draft).toBe("");
  expect(state.sources).toEqual([]);
  expect(state.output).toBe("");
});

test("send completing after a session switch stamps the original session", async () => {
  const store = {
    sessions: [
      { ...session("s1"), turns: [] as ChatTurn[] },
      { ...session("s2"), turns: [] as ChatTurn[] },
    ],
  };
  const getSessionCalls: string[] = [];
  let finish: (() => void) | undefined;
  const deps = storeDeps(store, async () => new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(
        'event: started\r\ndata: {"id":"t-new"}\r\n\r\nevent: delta\r\ndata: {"text":"你"}\r\n\r\n',
      ));
      finish = () => {
        store.sessions[0].turns!.push(turn({
          id: "t-new", status: "completed", assistant_text: "你好",
          finished_at: "2026-01-01T00:02:00Z",
        }));
        controller.enqueue(new TextEncoder().encode(
          'event: delta\r\ndata: {"text":"好"}\r\n\r\nevent: completed\r\ndata: {"id":"t-new"}\r\n\r\n',
        ));
        controller.close();
      };
    },
  }), { status: 200 }));
  const getSession = deps.getSession;
  deps.getSession = async (id) => {
    getSessionCalls.push(id);
    return getSession(id);
  };
  const chat = createChatSession(deps, () => {});
  await chat.load();
  await chat.open("s1");
  chat.setDraft("问题");
  chat.setSources([SOURCE]);
  const sending = chat.send();
  await vi.waitFor(() => expect(chat.view().output).toBe("你"));
  await chat.open("s2");
  const switched = chat.view();
  expect(switched.draft).toBe("");
  expect(switched.sources).toEqual([]);
  expect(switched.output).toBe("");
  finish!();
  await sending;
  const state = chat.view();
  expect(getSessionCalls[getSessionCalls.length - 1]).toBe("s1");
  expect(state.detail?.id).toBe("s1");
  expect(state.detail?.turns?.some((item) => item.id === "t-new" && item.status === "completed")).toBe(true);
  expect(state.draft).toBe("");
  expect(state.sources).toEqual([]);
});

test("create starts a new session and adopts the handoff draft", async () => {
  const store = { sessions: [{ ...session("s1"), turns: [] as ChatTurn[] }] };
  const deps = storeDeps(store, async () => { throw new Error("unexpected openStream"); });
  deps.createSession = async () => {
    const created = session("s2");
    store.sessions.push({ ...created, turns: [] });
    return created;
  };
  deps.takeHandoffDraft = () => "来自提示页的问题";
  const chat = createChatSession(deps, () => {});
  await chat.load();
  await chat.open("s1");
  chat.setDraft("旧草稿");
  chat.setSources([SOURCE]);
  await chat.create();
  const state = chat.view();
  expect(state.sessions.map((item) => item.id)).toEqual(["s1", "s2"]);
  expect(state.sessionId).toBe("s2");
  expect(state.detail?.id).toBe("s2");
  expect(state.draft).toBe("来自提示页的问题");
  expect(state.sources).toEqual([]);
});

test("create without a handoff clears the previous draft", async () => {
  const store = { sessions: [{ ...session("s1"), turns: [] as ChatTurn[] }] };
  const deps = storeDeps(store, async () => { throw new Error("unexpected openStream"); });
  deps.createSession = async () => {
    const created = session("s2");
    store.sessions.push({ ...created, turns: [] });
    return created;
  };
  const chat = createChatSession(deps, () => {});
  await chat.load();
  await chat.open("s1");
  chat.setDraft("旧草稿");
  chat.setSources([SOURCE]);
  await chat.create();
  const state = chat.view();
  expect(state.sessionId).toBe("s2");
  expect(state.draft).toBe("");
  expect(state.sources).toEqual([]);
});

test("rename updates detail and session list", async () => {
  const store = { sessions: [session("s1")] };
  const deps = storeDeps(store, async () => { throw new Error("unexpected openStream"); });
  deps.renameSession = async (id, title) => {
    const found = store.sessions.find((item) => item.id === id);
    if (!found) throw new Error("找不到该会话");
    found.title = title;
    return { ...found };
  };
  const chat = createChatSession(deps, () => {});
  await chat.load();
  await chat.open("s1");
  await chat.rename("求职助手");
  expect(chat.view().detail?.title).toBe("求职助手");
  expect(chat.view().sessions[0]?.title).toBe("求职助手");
});

test("first send creates a session and sends the draft exactly once", async () => {
  const store = { sessions: [] as ChatSession[] };
  const stream = vi.fn(async (_body: unknown) => sse('event: completed\ndata: {"id":"t1"}\n\n'));
  const deps = storeDeps(store, stream);
  deps.createSession = vi.fn(async () => { const item = session("new"); store.sessions.push(item); return item; });
  const chat = createChatSession(deps, () => {});
  chat.setDraft("第一次提问");
  await chat.send();
  expect(deps.createSession).toHaveBeenCalledOnce();
  expect(stream).toHaveBeenCalledOnce();
  expect(stream.mock.calls[0]?.[0]).toMatchObject({ text: "第一次提问" });
});

test("failed first-session creation keeps the draft and allows retry", async () => {
  const deps = storeDeps({ sessions: [] }, async () => { throw new Error("not sent"); });
  const chat = createChatSession(deps, () => {});
  chat.setDraft("保留草稿");
  await chat.send();
  expect(chat.view().draft).toBe("保留草稿");
  expect(chat.view().running).toBe(false);
  expect(chat.view().error).toBeTruthy();
});

test("deleting a session only clears the composer when that session is active", async () => {
  const store = { sessions: [session("active"), session("other")] };
  const deps = storeDeps(store, async () => { throw new Error("unexpected stream"); });
  deps.deleteSession = async (id) => {
    store.sessions = store.sessions.filter((item) => item.id !== id);
  };
  const chat = createChatSession(deps, () => {});
  await chat.load();
  await chat.open("active");
  chat.setDraft("草稿");
  await chat.remove("other");
  expect(chat.view()).toMatchObject({ sessionId: "active", draft: "草稿", sessions: [session("active")] });
  await chat.remove("active");
  expect(chat.view().sessionId).toBeUndefined();
  expect(chat.view().detail).toBeUndefined();
  expect(chat.view().draft).toBe("");
  expect(chat.view().sessions).toEqual([]);
});
