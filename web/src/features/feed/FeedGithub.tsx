import { Button } from "@/components/ui/button";
import { GithubItemActions } from "@/features/github/GithubItemActions";
import type { ActivityItem, NotificationItem } from "@/features/github/api";
import type { GithubActions } from "@/features/github/githubView";

export type PublicActivity = { id: string; repo: string; kind: string; title: string; date: string; url: string };
export type FeedEntry = { id: string; repo: string; kind: string; title: string; at: string; url: string; notification?: NotificationItem };
const labels: Record<string, string> = { commit: "Commit", commits: "Commit", release: "Release", releases: "Release", merged_pr: "已合并 PR", Issue: "Issue", PullRequest: "PR" };

export function feedEntries(notifications: NotificationItem[], account: ActivityItem[], publicItems: PublicActivity[], unreadOnly: boolean): FeedEntry[] {
  const entries: FeedEntry[] = notifications.filter((row) => !unreadOnly || !row.local_read).map((row) => ({
    id: `notification:${row.id}`, repo: row.repo, kind: row.kind, title: row.title, at: row.updated_at, url: row.html_url, notification: row,
  }));
  if (!unreadOnly) {
    entries.push(...account.map((row) => ({
      ...row, id: `account:${row.repo}:${row.kind}:${row.remote_id}`,
    })), ...publicItems.map((row) => ({ ...row, at: row.date })));
  }
  const seen = new Set<string>();
  return entries.filter((row) => {
    const key = [row.repo, labels[row.kind] ?? row.kind, row.title, row.at].join("\n");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function FeedGithub({ entries, loading, disabled, unreadOnly, refresh, mark, collect }: {
  entries: FeedEntry[]; loading: boolean; disabled: boolean; unreadOnly: boolean;
  refresh: () => void; mark: (row: NotificationItem) => void; collect: GithubActions["collectStar"];
}) {
  return <section id="github" aria-label="GitHub 仓库动态" className="prompt-card space-y-3">
    <header><h2 className="pane-title">GitHub 仓库动态</h2><p className="text-xs text-muted-foreground">追踪仓库的近期变更与个人通知</p></header>
    {loading ? <p role="status" className="text-sm text-muted-foreground">正在读取 GitHub 动态…</p> : !entries.length && (
      <div className="space-y-2 rounded-xl border border-dashed p-3">
        <p className="text-sm text-muted-foreground">{unreadOnly ? "暂无未读 GitHub 通知。关闭筛选可查看仓库变更。" : "暂无 GitHub 动态，可先追踪仓库或连接账号。"}</p>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <a className="work-link" href="#/connections/trending">前往 GitHub 热榜追踪仓库</a>
          <a className="work-link" href="#/connections/github">前往 GitHub 页</a>
          <Button size="sm" variant="outline" disabled={disabled} onClick={refresh}>刷新动态</Button>
        </div>
      </div>
    )}
    {!!entries.length && <ul className="divide-y">{entries.map((entry) => <li key={entry.id} className="space-y-1 py-3">
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span className="work-tag">{labels[entry.kind] ?? entry.kind}</span>
        <span className="wrap-anywhere">{entry.repo}</span>
        <time dateTime={entry.at}>{new Date(entry.at).toLocaleString("zh-CN")}</time>
        {entry.notification && <span>{entry.notification.local_read ? "本地已读" : "本地未读"}</span>}
      </p>
      {entry.url.startsWith("https://github.com/") ? <a className="work-link wrap-anywhere text-sm" href={entry.url} target="_blank" rel="noreferrer">{entry.title}</a> : <p className="wrap-anywhere text-sm">{entry.title}</p>}
      <div className="flex flex-wrap gap-1">
        <GithubItemActions title={entry.title} url={entry.url} detail={entry.repo} actions={{ collectStar: collect }} preview={disabled} />
        {entry.notification && !entry.notification.local_read && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mark(entry.notification!)}>标为已读</Button>}
      </div>
    </li>)}</ul>}
  </section>;
}
