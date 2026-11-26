import type { ReasoningEffort } from "@/features/assistant/reasoning";
export type ChatTurn = {
  id: string;
  session_id: string;
  request_id: string;
  user_text: string;
  assistant_text: string | null;
  status: "running" | "completed" | "failed" | "cancelled";
  error_code: string | null;
  model_id: string;
  source_names: string[];
  created_at: string;
  finished_at: string | null;
};

export type ChatSession = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  turns?: ChatTurn[];
};

export type ChatSource = { source_id: string; name: string; text: string };

export type ChatStreamRequest = { reasoning_effort?: ReasoningEffort; request_id: string; text: string; sources: ChatSource[]; model_profile_id?: string };

export const CHAT_DRAFT_KEY = "mini-paw:chat-draft";

async function readJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message ?? "请求失败，请重试。");
  return payload;
}

export async function listSessions(): Promise<ChatSession[]> {
  const page = await readJson<{ items: ChatSession[] }>("/api/chat/sessions");
  return page.items;
}

export function createSession(): Promise<ChatSession> {
  return readJson("/api/chat/sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
}

export function getSession(id: string): Promise<ChatSession> {
  return readJson(`/api/chat/sessions/${encodeURIComponent(id)}`);
}

export async function deleteSession(id: string): Promise<void> {
  await readJson(`/api/chat/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function renameSession(id: string, title: string): Promise<ChatSession> {
  return readJson(`/api/chat/sessions/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  });
}

export function openStream(sessionId: string, body: ChatStreamRequest, signal: AbortSignal): Promise<Response> {
  return fetch(`/api/chat/sessions/${encodeURIComponent(sessionId)}/stream`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

export function takeHandoffDraft(): string {
  try {
    const draft = sessionStorage.getItem(CHAT_DRAFT_KEY) ?? "";
    sessionStorage.removeItem(CHAT_DRAFT_KEY);
    return draft;
  } catch {
    return "";
  }
}
