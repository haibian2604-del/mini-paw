export type Note = { id: string; title: string | null; body: string; created_at: string; updated_at: string; tags?: string[] };
// 列表摘要：后端用正文首个非空行（≤80 字符）作为 excerpt。
export type NoteSummary = { id: string; title: string | null; excerpt: string; updated_at: string; tags?: string[] };
export type NoteInput = { title?: string; body: string; tags?: string[] };
export type NotesResult = { items: NoteSummary[]; next_offset: number | null; tags?: string[] };

async function readJson<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message ?? "请求失败，请重试。");
  return payload;
}

export async function listNotes(params: { q?: string; tag?: string; limit?: number; offset?: number } = {}) {
  const query = new URLSearchParams();
  if (params.tag) query.set("tag", params.tag);
  if (params.q) query.set("q", params.q);
  if (params.limit) query.set("limit", String(params.limit));
  if (params.offset) query.set("offset", String(params.offset));
  const suffix = query.toString();
  return readJson<NotesResult>(`/api/notes${suffix ? `?${suffix}` : ""}`);
}

export function getNote(id: string): Promise<Note> {
  return readJson(`/api/notes/${encodeURIComponent(id)}`);
}

export function createNote(input: NoteInput): Promise<Note> {
  return readJson("/api/notes", "POST", input);
}

export function updateNote(id: string, input: NoteInput): Promise<Note> {
  return readJson(`/api/notes/${encodeURIComponent(id)}`, "PUT", input);
}

export async function deleteNote(id: string): Promise<void> {
  await readJson(`/api/notes/${encodeURIComponent(id)}`, "DELETE");
}
