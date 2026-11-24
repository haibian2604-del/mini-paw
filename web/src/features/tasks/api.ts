import type { ConfirmedSource } from "@/features/documents/SourcePicker";

export type TaskStatus = "planning" | "awaiting_confirmation" | "running" | "completed" | "failed" | "cancelled";

export type TaskStep = {
  id: string;
  step_index: number;
  title: string;
  description: string;
  status: "pending" | "completed" | "failed";
  output: string | null;
};

export type Task = {
  id: string;
  request_id: string;
  goal: string;
  status: TaskStatus;
  error_code: string | null;
  model_id: string;
  source_names: string[];
  result: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  steps: TaskStep[];
};

export type PlanRequest = { request_id: string; goal: string; model_profile_id?: string };
export type RunRequest = { sources: ConfirmedSource[]; model_profile_id?: string };

async function readJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message ?? "请求失败，请重试。");
  return payload;
}

function postStream(url: string, body: unknown, signal: AbortSignal): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

export async function listTasks(): Promise<Task[]> {
  // 列表项不带 steps（服务端省略），只用于历史展示；步骤请用 getTask。
  const page = await readJson<{ items: Task[] }>("/api/tasks");
  return page.items;
}

export function getTask(id: string): Promise<Task> {
  return readJson(`/api/tasks/${encodeURIComponent(id)}`);
}

export function planStream(body: PlanRequest, signal: AbortSignal): Promise<Response> {
  return postStream("/api/tasks/plan/stream", body, signal);
}

export function runStream(id: string, body: RunRequest, signal: AbortSignal): Promise<Response> {
  return postStream(`/api/tasks/${encodeURIComponent(id)}/run/stream`, body, signal);
}
