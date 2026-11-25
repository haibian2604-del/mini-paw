import { useState } from "react";
import { Bell, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, useLoad } from "@/features/careers/api";

type Activity = { id: string; repo: string; kind: string; title: string; date: string; url: string };

export function TrackingActivity() {
  const tracked = useLoad<{ items: string[] }>("/api/github-tracking");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const updates = useLoad<{ items: Activity[]; failed: { repo: string; kind: string }[] }>("/api/github-tracking/activity");
  return <section className="work-pane mt-4 space-y-3">
    <div className="pane-heading"><h2 className="pane-title flex items-center gap-2"><Bell className="size-4" />GitHub 仓库动态</h2>
      <Button size="sm" variant="outline" onClick={() => { updates.refresh(); tracked.refresh(); }}><RefreshCw />刷新动态</Button></div>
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
    {!!updates.data?.failed.length && <p role="status" className="text-sm text-muted-foreground">部分动态暂不可读：{updates.data.failed.map(({repo, kind}) => `${repo} · ${kind}`).join("、")}</p>}
    {updates.data?.items.length === 0 && <a className="work-link text-sm" href="#/connections/trending">前往 GitHub 热榜追踪仓库</a>}
    <ul className="divide-y">{updates.data?.items.map((item) => <li className="space-y-1 py-3" key={item.id}>
      <p className="text-xs text-muted-foreground">{item.repo} · {item.kind === "releases" ? "Release" : "Commit"} · <time dateTime={item.date}>{new Date(item.date).toLocaleString("zh-CN")}</time></p>
      <a className="work-link wrap-anywhere text-sm" href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
    </li>)}</ul>
  </section>;
}
