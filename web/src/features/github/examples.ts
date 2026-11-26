import type {
  ActivityItem, GithubConnection, GithubSummary, IssueItem, ListEnvelope, NotificationItem, RepoItem, StarItem,
} from "./api";

const CHECKED = "2026-11-25T09:30:00Z";

function envelope<T>(items: T[], extra: Partial<ListEnvelope<T>> = {}): ListEnvelope<T> {
  return {
    items, checked_at: CHECKED, stale: false, partial: false,
    next_page: null, next_allowed_at: null, error: null, ...extra,
  };
}

export const exampleConnection: GithubConnection = {
  id: "example-connection",
  user: { id: 1, login: "octo-paw", avatar_url: "/logo.svg" },
  state: "active",
  capabilities: { notifications: true, private_repos: true },
  configured: true,
  cleanup_pending: false,
  last_sync_at: CHECKED,
};

export const exampleRepos: ListEnvelope<RepoItem> = envelope([
  {
    id: 30812861, full_name: "paw/workspace-kit", private: true, description: "个人工作站的基础脚手架。",
    language: "TypeScript", stars: 12, archived: false, html_url: "https://github.com/paw/workspace-kit",
    updated_at: "2026-11-24T10:00:00Z", pushed_at: null, tracked_local: true,
  },
  {
    id: 41, full_name: "octo/handbook", private: false, description: "团队协作手册与发布流程。",
    language: "Shell", stars: 2048, archived: false, html_url: "https://github.com/octo/handbook",
    updated_at: "2026-11-23T10:00:00Z", pushed_at: null, tracked_local: false,
  },
  { full_name: "vercel/turborepo", html_url: "https://github.com/vercel/turborepo", tracked_local: true },
]);

export const exampleNotifications: ListEnvelope<NotificationItem> = envelope([
  {
    id: "thread-1", title: "RFC：工作站同步策略征求意见", kind: "issue", reason: "mention", unread: true,
    updated_at: "2026-11-25T08:00:00Z", html_url: "https://github.com/paw/workspace-kit/issues/12",
    repo: "paw/workspace-kit", repo_url: "https://github.com/paw/workspace-kit", local_read: false,
  },
  {
    id: "thread-2", title: "Release v1.2 已发布", kind: "release", reason: "subscription", unread: false,
    updated_at: "2026-11-24T08:00:00Z", html_url: "https://github.com/paw/workspace-kit/releases/tag/v1.2.0",
    repo: "paw/workspace-kit", repo_url: "https://github.com/paw/workspace-kit", local_read: true,
  },
]);

export const exampleIssues: ListEnvelope<IssueItem> = envelope([
  {
    id: 101, number: 12, title: "RFC：工作站同步策略征求意见", state: "open",
    html_url: "https://github.com/paw/workspace-kit/issues/12", repo: "paw/workspace-kit",
    repo_url: "https://github.com/paw/workspace-kit", updated_at: "2026-11-25T08:00:00Z",
    created_at: "2026-11-20T08:00:00Z", user: "octo-lead", pull: false, draft: false,
  },
  {
    id: 102, number: 7, title: "钥匙串锁定时的重试提示", state: "open",
    html_url: "https://github.com/paw/workspace-kit/issues/7", repo: "paw/workspace-kit",
    repo_url: "https://github.com/paw/workspace-kit", updated_at: "2026-11-22T08:00:00Z",
    created_at: "2026-11-21T08:00:00Z", user: "octo-paw", pull: false, draft: false,
  },
]);

export const examplePulls: ListEnvelope<IssueItem> = envelope([
  {
    id: 201, number: 15, title: "同步窗口改为 30 天滑动", state: "open",
    html_url: "https://github.com/paw/workspace-kit/pull/15", repo: "paw/workspace-kit",
    repo_url: "https://github.com/paw/workspace-kit", updated_at: "2026-11-25T06:00:00Z",
    created_at: "2026-11-24T06:00:00Z", user: "octo-lead", pull: true, draft: false,
  },
]);

export const exampleStars: ListEnvelope<StarItem> = envelope([
  {
    id: 55078003, full_name: "mermaid-js/mermaid", private: false, description: "用类 Markdown 语法画图表。",
    language: "TypeScript", stars: 76123, archived: false, html_url: "https://github.com/mermaid-js/mermaid",
    updated_at: "2026-11-21T10:00:00Z", pushed_at: null, tracked_local: false,
    tags: ["调研"], note: "发布流程与文档站可借鉴。",
  },
]);

export const exampleActivity: ListEnvelope<ActivityItem> = envelope([
  {
    kind: "commit", remote_id: "9f2a", title: "fix: 同步窗口按 30 天滑动",
    url: "https://github.com/paw/workspace-kit/commit/9f2a", at: "2026-11-25T07:00:00Z",
    repo: "paw/workspace-kit", repo_url: "https://github.com/paw/workspace-kit",
  },
  {
    kind: "release", remote_id: "3", title: "v1.2.0",
    url: "https://github.com/paw/workspace-kit/releases/tag/v1.2.0", at: "2026-11-24T07:00:00Z",
    repo: "paw/workspace-kit", repo_url: "https://github.com/paw/workspace-kit",
  },
  {
    kind: "merged_pr", remote_id: "15", title: "同步窗口改为 30 天滑动",
    url: "https://github.com/paw/workspace-kit/pull/15", at: "2026-11-23T07:00:00Z",
    repo: "paw/workspace-kit", repo_url: "https://github.com/paw/workspace-kit",
  },
]);

export const exampleSummary: GithubSummary = {
  local_unread_count: 3, assigned_issue_count: 2, review_requested_count: 1,
  partial: false, checked_at: CHECKED, stale: false,
};
