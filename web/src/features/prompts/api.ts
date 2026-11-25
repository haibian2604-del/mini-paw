import { CHAT_DRAFT_KEY } from "@/features/chat/api";

export type Prompt = {
  id: string;
  name: string;
  content: string;
  tags: string[];
  created_at: string;
  updated_at: string;
  pinned?: boolean;
};

export type PromptInput = { name: string; content: string; tags: string[] };

// Mirrors the backend normalizer: strip, drop empties, order-preserving dedupe, cap 10.
export function normalizeTags(tags: string[]): string[] {
  const unique: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim();
    if (tag && !unique.includes(tag)) unique.push(tag);
  }
  return unique.slice(0, 10);
}

export function filterPrompts(prompts: Prompt[], q: string): Prompt[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return prompts;
  return prompts.filter(({ name, content, tags }) =>
    name.toLowerCase().includes(needle) || content.toLowerCase().includes(needle) || tags.some((tag) => tag.toLowerCase().includes(needle)),
  );
}

export const CHAT_HANDOFF_KEY = "mini-paw:chat-handoff";

// Writing side of the chat handoff: ChatPage peeks mini-paw:chat-draft on its
// first frame and drains it (plus this notice flag) in its boot effect.
export function bringToChat(content: string, notice = "1"): void {
  try {
    sessionStorage.setItem(CHAT_DRAFT_KEY, content);
    sessionStorage.setItem(CHAT_HANDOFF_KEY, notice);
  } catch { /* storage unavailable */ }
  location.hash = "/chat";
}

async function readJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message ?? "请求失败，请重试。");
  return payload;
}

function jsonInit(method: string, body: unknown, signal?: AbortSignal): RequestInit {
  return { method, signal, headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
}

export async function listPrompts(signal?: AbortSignal): Promise<Prompt[]> {
  const page = await readJson<{ items: Prompt[] }>("/api/prompts", { signal });
  return page.items;
}

export function createPrompt(input: PromptInput, signal?: AbortSignal): Promise<Prompt> {
  return readJson("/api/prompts", jsonInit("POST", input, signal));
}

export function updatePrompt(id: string, input: Partial<PromptInput & { pinned: boolean }>, signal?: AbortSignal): Promise<Prompt> {
  return readJson(`/api/prompts/${encodeURIComponent(id)}`, jsonInit("PATCH", input, signal));
}

export async function deletePrompt(id: string, signal?: AbortSignal): Promise<void> {
  await readJson(`/api/prompts/${encodeURIComponent(id)}`, { method: "DELETE", signal });
}
