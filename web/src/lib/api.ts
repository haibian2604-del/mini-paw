import { useCallback, useEffect, useState } from "react";

export type Document = { id: string; relative_path: string; tags: string[]; available: boolean };
export type JobStatus = "to_apply" | "applied" | "interviewing" | "offer" | "closed" | "rejected";
export type Job = {
  id: string; company: string; title: string; url: string;
  description: string; status: JobStatus; notes: string;
  channel?: string; tags?: string[]; tracked_resume_id?: string | null;
  submitted_at?: string | null; interview_at?: string | null; resume_label?: string | null; latest_resume_id?: string | null;
};
export type ResumeVersion = {
  id: string; label: string; format: "pdf" | "md" | "html"; created_at: string;
  direction?: string; version_number?: string; notes?: string; is_default?: boolean; application_count?: number;
  parent_version_id: string | null; document_id: string | null; file_url: string;
};
export type ResumeOptions = {
  data?: { items: ResumeVersion[] }; error?: string; refresh: () => void;
};
export type ResumePreviewData = { text: string; truncated: boolean };
export type Application = { id: string; job_id: string; resume_version_id: string; resume_label: string; submitted_at: string; notes: string; file_url: string };
export type JobDetail = Job & { documents: Document[]; applications: Application[]; reminders: { id: string; kind: string; due_at: string; completed_at: string | null }[] };
export const statuses: Record<JobStatus, string> = {
  to_apply: "待投递", applied: "已投递", interviewing: "面试中", offer: "Offer", rejected: "未通过", closed: "已结束",
};

export async function api<T>(url: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method, signal,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error?.message ?? "操作失败，请重试。");
  return data;
}

export function useLoad<T>(url: string | undefined) {
  const [state, setState] = useState<{ url?: string; data?: T; error?: string }>({ url });
  const [attempt, setAttempt] = useState(0);
  const refresh = useCallback(() => setAttempt((value) => value + 1), []);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    setState((previous) => ({ url, data: previous.url === url ? previous.data : undefined }));
    void api<T>(url, "GET", undefined, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setState({ url, data }); },
      (error: unknown) => {
        if (!controller.signal.aborted) setState((previous) => ({
          url, data: previous.url === url ? previous.data : undefined,
          error: error instanceof Error ? error.message : "读取失败。",
        }));
      },
    );
    return () => controller.abort();
  }, [url, attempt]);
  return { ...(state.url === url ? state : { url }), refresh };
}

export function changedFields(initial: Record<string, unknown>, values: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(values).filter(
    ([field, value]) => JSON.stringify(value) !== JSON.stringify(initial[field]),
  ));
}

export function tagsFromInput(value: string, original?: string[]) {
  if (original && value === original.join(", ")) return original;
  return value.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
}

export function mergePristineFields<T extends Record<string, unknown>>(before: T, edited: T, incoming: T): T {
  return { ...incoming, ...changedFields(before, edited) };
}
