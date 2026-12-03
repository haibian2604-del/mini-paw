import type { ReasoningEffort } from "@/features/assistant/reasoning";
import { readBriefEvents } from "@/features/briefs/stream";
import type { ChatSession, ChatSource, ChatStreamRequest } from "./api";

export type ChatDeps = {
  listSessions(): Promise<ChatSession[]>;
  createSession(): Promise<ChatSession>;
  getSession(id: string): Promise<ChatSession>;
  deleteSession(id: string): Promise<void>;
  renameSession(id: string, title: string): Promise<ChatSession>;
  openStream(sessionId: string, body: ChatStreamRequest, signal: AbortSignal): Promise<Response>;
  takeHandoffDraft(): string;
};

export type ChatView = {
  sessions: ChatSession[];
  sessionId?: string;
  detail?: ChatSession;
  draft: string;
  sources: ChatSource[];
  running: boolean;
  pendingText?: string;
  output: string;
  statusMessage: string;
  error?: string;
};

export function createChatSession(deps: ChatDeps, notify: () => void) {
  let sessions: ChatSession[] = [];
  let sessionId: string | undefined;
  let detail: ChatSession | undefined;
  let draft = "";
  let sources: ChatSource[] = [];
  let running = false;
  let pending: { id: string; text: string } | undefined;
  let output = "";
  let statusMessage = "";
  let error: string | undefined;
  let abort: AbortController | undefined;

  function view(): ChatView {
    return {
      sessions,
      sessionId,
      detail,
      draft,
      sources,
      running,
      pendingText: pending && !detail?.turns?.some((turn) => turn.request_id === pending?.id) ? pending.text : undefined,
      output,
      statusMessage,
      error,
    };
  }

  async function open(id?: string, input?: Pick<ChatView, "draft" | "sources">) {
    sessionId = id;
    draft = input?.draft ?? "";
    sources = input?.sources ?? [];
    output = "";
    statusMessage = "";
    error = undefined;
    detail = id === undefined ? undefined : await deps.getSession(id);
    notify();
  }

  async function load() {
    sessions = await deps.listSessions();
    notify();
  }

  async function create() {
    const session = await deps.createSession();
    sessions = await deps.listSessions();
    await open(session.id);
    const handoff = deps.takeHandoffDraft();
    if (!handoff) return;
    draft = handoff;
    notify();
  }

  async function remove(id: string) {
    await deps.deleteSession(id);
    sessions = sessions.filter((session) => session.id !== id);
    if (sessionId === id) await open();
    else notify();
  }

  async function rename(title: string) {
    if (!sessionId) return;
    detail = await deps.renameSession(sessionId, title);
    sessions = await deps.listSessions();
    notify();
  }

  function setDraft(text: string) {
    draft = text;
    notify();
  }

  function setSources(next: ChatSource[]) {
    sources = next;
    notify();
  }

  async function send(modelProfileId?: string, effort: ReasoningEffort = "default") {
    if (running || !draft.trim()) return;
    let sid = sessionId;
    const text = draft;
    const request: ChatStreamRequest = { request_id: crypto.randomUUID(), text, sources };
    if (modelProfileId) request.model_profile_id = modelProfileId;
    if (effort !== "default") request.reasoning_effort = effort;
    running = true;
    pending = { id: request.request_id, text };
    output = "";
    error = undefined;
    statusMessage = "";
    notify();
    abort = new AbortController();
    try {
      if (!sid) {
        const created = await deps.createSession();
        sid = created.id;
        sessionId = sid;
        detail = created;
        sessions = [created, ...sessions];
        notify();
      }
      if (abort.signal.aborted) throw abort.signal.reason;
      const response = await deps.openStream(sid, request, abort.signal);
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        const message = payload?.error?.message ?? "发送失败，请重试。";
        if (response.status === 409 && payload?.error?.code === "request_exists") {
          await open(sid);
          statusMessage = message;
          return;
        }
        throw new Error(message);
      }
      for await (const event of readBriefEvents(response.body!)) {
        if (event.type === "delta") {
          output += event.text;
          notify();
          continue;
        }
        if (event.type === "error") {
          error = event.message;
          detail = await deps.getSession(sid);
          return;
        }
      }
      draft = "";
      sources = [];
      output = "";
      detail = await deps.getSession(sid);
    } catch (err) {
      if (abort.signal.aborted) {
        draft = text;
        if (sid) detail = await deps.getSession(sid);
      } else {
        error = err instanceof Error ? err.message : "发送失败，请重试。";
      }
    } finally {
      abort = undefined;
      running = false;
      pending = undefined;
      notify();
    }
  }

  function stop() {
    if (!running || !abort) return;
    abort.abort();
  }

  return { view, load, open, create, remove, rename, setDraft, setSources, send, stop };
}
