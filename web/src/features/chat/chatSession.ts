import { readBriefEvents } from "@/features/briefs/stream";
import type { ChatSession, ChatSource, ChatStreamRequest } from "./api";

export type ChatDeps = {
  listSessions(): Promise<ChatSession[]>;
  createSession(): Promise<ChatSession>;
  getSession(id: string): Promise<ChatSession>;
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
  output: string;
  statusMessage: string;
  error?: string;
  contextNotice: boolean;
};

export function createChatSession(deps: ChatDeps, notify: () => void) {
  let sessions: ChatSession[] = [];
  let sessionId: string | undefined;
  let detail: ChatSession | undefined;
  let draft = "";
  let sources: ChatSource[] = [];
  let running = false;
  let output = "";
  let statusMessage = "";
  let error: string | undefined;
  let abort: AbortController | undefined;

  function view(): ChatView {
    const completed = (detail?.turns ?? []).filter((item) => item.status === "completed");
    const last = completed[completed.length - 1];
    return {
      sessions,
      sessionId,
      detail,
      draft,
      sources,
      running,
      output,
      statusMessage,
      error,
      contextNotice: !running && (sources.length > 0 || (last?.source_names.length ?? 0) > 0),
    };
  }

  async function open(id: string) {
    sessionId = id;
    draft = "";
    sources = [];
    output = "";
    detail = await deps.getSession(id);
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

  async function send() {
    if (running || !sessionId || !draft.trim()) return;
    const sid = sessionId;
    const text = draft;
    const request = { request_id: crypto.randomUUID(), text, sources };
    running = true;
    output = "";
    error = undefined;
    notify();
    abort = new AbortController();
    try {
      const response = await deps.openStream(sid, request, abort.signal);
      if (!response.ok) {
        const payload = await response.json().catch(() => null);
        const message = payload?.error?.message ?? "发送失败，请重试。";
        if (response.status === 409 && payload?.error?.code === "request_exists") {
          running = false;
          statusMessage = message;
          await open(sid);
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
          running = false;
          error = event.message;
          detail = await deps.getSession(sid);
          notify();
          return;
        }
      }
      running = false;
      draft = "";
      sources = [];
      output = "";
      detail = await deps.getSession(sid);
      notify();
    } catch (err) {
      running = false;
      if (abort.signal.aborted) {
        draft = text;
        detail = await deps.getSession(sid);
      } else {
        error = err instanceof Error ? err.message : "发送失败，请重试。";
      }
      notify();
    } finally {
      abort = undefined;
    }
  }

  function stop() {
    if (!running || !abort) return;
    abort.abort();
  }

  return { view, load, open, create, rename, setDraft, setSources, send, stop };
}
