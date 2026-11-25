import { useEffect, useMemo, useReducer } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { exampleTrendingFeed } from "@/features/workspace/examples";
import { getTrending, periodLabels, type TrendingFeed, type TrendingPeriod } from "./api";
import { createTrendingView, type TrendingView } from "./trendingView";

const PERIODS = Object.keys(periodLabels) as TrendingPeriod[];
const GITHUB = "https://github.com/";
const time = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
const count = new Intl.NumberFormat("zh-CN");
const gained = (value: number) => value > 0 ? `+${count.format(value)}` : count.format(value);

export function TrendingList({ feed }: { feed: TrendingFeed }) {
  return <section className="work-pane space-y-3" aria-label={`${periodLabels[feed.since]}榜单`}>
    <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span>更新于 <time dateTime={feed.fetched_at}>{time.format(new Date(feed.fetched_at))}</time></span>
      {feed.stale && <><span className="work-tag">缓存</span><span>上游暂不可用，显示最近一次成功获取的榜单。</span></>}
    </p>
    {!feed.items.length ? <p role="status">上游暂无可用榜单</p> :
      <ol className="divide-y">{feed.items.map((repo, index) => <li key={index} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
        <span className="w-6 shrink-0 text-right tabular-nums text-muted-foreground">{index + 1}</span>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="flex flex-wrap items-baseline justify-between gap-x-3">
            {repo.url.startsWith(GITHUB)
              ? <a className="work-link font-medium wrap-anywhere" href={repo.url} target="_blank" rel="noreferrer">{repo.full_name}</a>
              : <span className="font-medium wrap-anywhere">{repo.full_name}</span>}
            <span className="shrink-0 text-sm tabular-nums">★ {count.format(repo.stars)} <span className="text-primary">{gained(repo.stars_gained)}</span></span>
          </p>
          {repo.description && <p className="text-sm leading-relaxed text-muted-foreground wrap-anywhere">{repo.description}</p>}
          {repo.language && <p className="text-xs text-muted-foreground">{repo.language}</p>}
        </div>
      </li>)}</ol>}
  </section>;
}

export function TrendingPanel({ view, preview, onSwitch, onRetry }: {
  view: TrendingView; preview: boolean; onSwitch: (since: TrendingPeriod) => void; onRetry: () => void;
}) {
  const feed = preview ? exampleTrendingFeed : view.feed;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-2xl font-semibold tracking-tight">GitHub 热榜 · {periodLabels[view.since]}</h2>
      <div role="group" aria-label="榜单周期" className="flex flex-wrap gap-1.5">
        {PERIODS.map((period) => <Button key={period} size="sm" className="rounded-full" disabled={preview}
          variant={period === view.since ? "default" : "outline"} aria-pressed={period === view.since}
          onClick={() => { if (period !== view.since) onSwitch(period); }}>{periodLabels[period]}</Button>)}
      </div>
    </div>
    {view.error && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center justify-between gap-2">
      <span>{view.error}</span><Button size="sm" variant="outline" onClick={onRetry}>重试</Button>
    </AlertDescription></Alert>}
    {feed ? <TrendingList feed={feed} /> : !view.error && <p role="status" className="work-pane text-sm text-muted-foreground">正在读取{periodLabels[view.since]}…</p>}
  </div>;
}

export function TrendingPage({ preview }: { preview: boolean }) {
  const [, force] = useReducer((count: number) => count + 1, 0);
  const trending = useMemo(() => preview ? null : createTrendingView({ getTrending }, force), [preview]);
  useEffect(() => { if (trending) void trending.load(); }, [trending]);
  const view = trending?.view() ?? { since: "daily" as const, loading: false };
  return <TrendingPanel view={view} preview={preview}
    onSwitch={(since) => void trending?.switch(since)} onRetry={() => void trending?.retry()} />;
}
