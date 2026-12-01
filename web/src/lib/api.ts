import { useCallback, useEffect, useState } from "react";

export type Document = { id: string; relative_path: string; tags: string[]; available: boolean };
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
