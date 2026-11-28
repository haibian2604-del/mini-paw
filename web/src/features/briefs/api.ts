import type { Brief } from "@/features/workspace/examples";

type BriefRun = {
  id: string;
  topic: string;
  status: "running" | "completed" | "failed" | "cancelled";
  created_at: string;
  finished_at?: string | null;
  sources: Brief["sources"];
  summary?: string | null;
  result_markdown?: string | null;
  error_code: string | null;
};

export async function readJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message ?? "读取简报失败，请重试。");
  return payload;
}

export function fromRun(run: BriefRun): Brief {
  return {
    id: run.id, title: run.topic, date: run.created_at, finishedAt: run.finished_at, sources: run.sources,
    markdown: run.result_markdown ?? "", summary: run.summary ?? undefined, status: run.status, errorCode: run.error_code,
  };
}

export async function getBrief(id: string, signal?: AbortSignal): Promise<Brief> {
  return fromRun(await readJson<BriefRun>(`/api/briefs/${encodeURIComponent(id)}`, signal));
}

export async function deleteBrief(id: string) {
  const response = await fetch(`/api/briefs/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (response.ok) return;
  const payload = await response.json().catch(() => null);
  throw new Error(payload?.error?.message ?? "删除简报失败，请重试。");
}
