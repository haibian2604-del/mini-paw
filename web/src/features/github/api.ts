export type GithubViewName = "overview" | "repos" | "notifications" | "issues" | "pulls" | "stars";
export type ListResource = Exclude<GithubViewName, "overview"> | "activity";

export type GithubCapabilities = { notifications: boolean; private_repos: boolean };
export type GithubAccount = { id: number; login: string; avatar_url: string };
export type GithubConnectionState = "active" | "reauth_required" | "forbidden";
export type GithubConnection = {
  id: string;
  user: GithubAccount;
  state: GithubConnectionState;
  capabilities: GithubCapabilities;
  configured: boolean;
  cleanup_pending: boolean;
  last_sync_at: string | null;
};
export type GithubTestResult = { user: GithubAccount; capabilities: GithubCapabilities; warnings: string[] };
export type SyncRequest = { resource: string; filter: Record<string, string>; page: number };
export type SyncResult = { updated: string[]; failed: { resource: string; error: string; repo?: string }[]; next_allowed_at: string | null };
export type ListEnvelope<T> = {
  tracked_repos?: string[];
  items: T[]; checked_at: string | null; stale: boolean; partial: boolean;
  next_page: number | null; next_allowed_at: string | null; error: string | null;
};
export type NotificationItem = {
  id: string; title: string; kind: string; reason: string; unread: boolean;
  updated_at: string; html_url: string; repo: string; repo_url: string | null; local_read?: boolean;
};
export type IssueItem = {
  id: number; number: number; title: string; state: string; html_url: string;
  repo: string; repo_url: string | null; updated_at: string; created_at: string;
  user: string | null; pull: boolean; draft: boolean;
};
export type RepoItem = {
  id?: number; full_name: string; private?: boolean; description?: string | null;
  language?: string | null; stars?: number; archived?: boolean; html_url: string;
  updated_at?: string | null; pushed_at?: string | null; tracked_local?: boolean;
};
export type StarItem = RepoItem & { tags?: string[]; note?: string };
export type ActivityItem = { kind: "commit" | "release" | "merged_pr"; remote_id: string; title: string; url: string; at: string; repo: string; repo_url: string };
export type GithubSummary = {
  local_unread_count: number; assigned_issue_count: number; review_requested_count: number;
  partial: boolean; checked_at: string | null; stale: boolean;
};
export type RepoPreferences = { repo_id: number; full_name: string; is_private: boolean; tracked: boolean; tags: string[]; note: string };

/** 服务端错误信封 {error:{code,message}}；冷却响应附带 next_allowed_at，解绑残留附带 cleanup_pending。 */
export class GithubApiError extends Error {
  code: string | undefined;
  nextAllowedAt: string | null;
  cleanupPending: boolean;
  constructor(message: string, body: Record<string, unknown> | null) {
    super(message);
    this.name = "GithubApiError";
    this.code = (body?.error as { code?: string } | undefined)?.code;
    this.nextAllowedAt = (body?.next_allowed_at as string | undefined) ?? null;
    this.cleanupPending = body?.cleanup_pending === true;
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => null) as (T & Record<string, unknown>) | null;
  if (!response.ok) {
    throw new GithubApiError((body?.error as { message?: string } | undefined)?.message ?? "操作失败，请重试。", body);
  }
  return body as T;
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const githubApi = {
  getConnection: () => request<GithubConnection | null>("/api/github/connection"),
  testConnection: (token: string) => request<GithubTestResult>("/api/github/connection/test", json("POST", { token })),
  saveConnection: (token: string) => request<GithubConnection>("/api/github/connection", json("PUT", { token })),
  deleteConnection: () => request<null>("/api/github/connection", { method: "DELETE" }),
  cleanup: () => request<null>("/api/github/connection/cleanup", { method: "POST" }),
  summary: () => request<GithubSummary>("/api/github/summary"),
  sync: (body: SyncRequest) => request<SyncResult>("/api/github/sync", json("POST", body)),
  list: <T>(resource: ListResource, params: Record<string, string>, page: number, signal?: AbortSignal) =>
    request<ListEnvelope<T>>(`/api/github/${resource}?${new URLSearchParams({ ...params, page: String(page) })}`, { signal }),
  markLocalRead: (threadId: string, updatedAt: string) =>
    request<null>(`/api/github/notifications/${encodeURIComponent(threadId)}/local-read`, json("PUT", { updated_at: updatedAt })),
  putPreferences: (repoId: number, body: { tracked?: boolean; tags?: string[]; note?: string }) =>
    request<RepoPreferences>(`/api/github/repos/${repoId}/preferences`, json("PUT", body)),
  untrackAnonymous: (fullName: string) =>
    request<null>(`/api/github-tracking/${fullName.split("/").map(encodeURIComponent).join("/")}`, { method: "DELETE" }),
};
