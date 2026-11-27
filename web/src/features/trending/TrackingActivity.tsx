import { useEffect, useMemo, useReducer, useState } from "react";
import { Bell, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, useLoad } from "@/features/careers/api";
import { githubApi, GithubApiError } from "../github/api";
import type { ListEnvelope, NotificationItem } from "../github/api";

type Activity = { id: string; repo: string; kind: string; title: string; date: string; url: string };

// ---------- 消息流：GitHub 未读通知并入动态页，来源徽标 + 仅 github.com 外链 ----------

const GITHUB_HOME = "https://github.com/";
const REASON_LABELS: Record<string, string> = {
  assign: "指派给我", author: "我创建的", mention: "提到我", review_requested: "等待审阅",
  comment: "评论", state_change: "状态变化", subscription: "关注", manual: "手动",
};

export type GithubFeedItem = {
  id: string; title: string; url: string; linked: boolean;
  repo: string; label: string; at: string;
};
export type FeedNotice =
  | { state: "loading" } | { state: "hidden" } | { state: "failed" }
  | { state: "ready"; items: GithubFeedItem[] };

export function toFeedItems(items: NotificationItem[]): GithubFeedItem[] {
  return items.map(({ id, title, html_url, repo, reason, updated_at }) => ({
    id, title, url: html_url, linked: html_url.startsWith(GITHUB_HOME),
    repo, label: REASON_LABELS[reason] ?? reason, at: updated_at,
  }));
}

export function createGithubFeed(deps: { unread(): Promise<ListEnvelope<NotificationItem>> }, notify: () => void) {
  let view: FeedNotice = { state: "loading" };
  async function load() {
    try {
      view = { state: "ready", items: toFeedItems((await deps.unread()).items) };
    } catch (err) {
      // 未连接 → 整块隐藏；其余失败保留页面其余来源，只显示失败提示。
      view = err instanceof GithubApiError && err.code === "github_not_connected"
        ? { state: "hidden" } : { state: "failed" };
    }
    notify();
  }
  return { load, view: () => view };
}

export const githubFeedDeps = { unread: () => githubApi.list<NotificationItem>("notifications", { local_read: "unread" }, 1) };

export function GithubFeed({ view }: { view: FeedNotice }) {
  if (view.state === "hidden") return null;
  if (view.state === "loading") return <p role="status" className="text-sm text-muted-foreground">正在读取 GitHub 通知…</p>;
  if (view.state === "failed") return <p role="status" className="text-sm text-muted-foreground">GitHub 同步失败，站内提醒不受影响，<a className="work-link" href="#/connections/github">前往 GitHub 页查看</a>。</p>;
  if (!view.items.length) return <p role="status" className="text-sm text-muted-foreground">GitHub 暂无未读通知。</p>;
  return <ul aria-label="GitHub 消息" className="divide-y">{view.items.map((item) => <li className="space-y-1 py-3" key={item.id}>
    <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
      <span className="work-tag">GitHub</span>
      <span className="work-tag">{item.label}</span>
      <span>{item.repo}</span>
      <time dateTime={item.at}>{new Date(item.at).toLocaleString("zh-CN")}</time>
    </p>
    {item.linked
      ? <a className="work-link wrap-anywhere text-sm" href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
      : <span className="wrap-anywhere text-sm">{item.title}</span>}
  </li>)}</ul>;
}

export function TrackingActivity() {
  const tracked = useLoad<{ items: string[] }>("/api/github-tracking");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const updates = useLoad<{ items: Activity[]; failed: { repo: string; kind: string }[] }>("/api/github-tracking/activity");
  const [, force] = useReducer((count: number) => count + 1, 0);
  const feed = useMemo(() => createGithubFeed(githubFeedDeps, force), []);
  useEffect(() => { void feed.load(); }, [feed]);
  return <section className="work-pane mt-4 space-y-3">
    <div className="pane-heading"><h2 className="pane-title flex items-center gap-2"><Bell className="size-4" />GitHub 仓库动态</h2>
      <Button size="sm" variant="outline" onClick={() => { updates.refresh(); tracked.refresh(); void feed.load(); }}><RefreshCw />刷新动态</Button></div>
    {(error || tracked.error) && <p role="alert" className="text-sm">{error || tracked.error}</p>}
    {!!tracked.data?.items.length && <details className="text-sm">
      <summary className="cursor-pointer">管理追踪 · {tracked.data.items.length} 个仓库</summary>
      <ul className="mt-2 divide-y">{tracked.data.items.map((repo) => <li key={repo} className="flex flex-wrap items-center justify-between gap-2 py-1">
        <span className="wrap-anywhere">{repo}</span>
        <Button size="sm" variant="ghost" disabled={!!pending} onClick={async () => {
          setPending(repo); setError("");
          try {
            await api(`/api/github-tracking/${repo.split("/").map(encodeURIComponent).join("/")}`, "DELETE");
            tracked.refresh(); updates.refresh();
          } catch (err) { setError(err instanceof Error ? err.message : "取消追踪失败"); }
          finally { setPending(""); }
        }}>取消追踪</Button>
      </li>)}</ul>
    </details>}
    {updates.error ? <p role="alert">{updates.error}</p> : !updates.data && <p role="status">正在读取 Release 和 Commit…</p>}
    <GithubFeed view={feed.view()} />
    {!!updates.data?.failed.length && <p role="status" className="text-sm text-muted-foreground">部分动态暂不可读：{updates.data.failed.map(({repo, kind}) => `${repo} · ${kind}`).join("、")}</p>}
    {updates.data?.items.length === 0 && <a className="work-link text-sm" href="#/connections/trending">前往 GitHub 热榜追踪仓库</a>}
    <ul className="divide-y">{updates.data?.items.map((item) => <li className="space-y-1 py-3" key={item.id}>
      <p className="text-xs text-muted-foreground">{item.repo} · {item.kind === "releases" ? "Release" : "Commit"} · <time dateTime={item.date}>{new Date(item.date).toLocaleString("zh-CN")}</time></p>
      <a className="work-link wrap-anywhere text-sm" href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
    </li>)}</ul>
  </section>;
}
