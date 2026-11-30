import { Bookmark, Bell, RefreshCw, Search, Sparkles } from "lucide-react";
import { Input } from "@/components/ui/input";
import { api, useLoad } from "@/features/careers/api";
import { collectionsChanged, type BookmarkRecord } from "@/features/collections/CollectionsPage";
import { RepoInsight } from "./RepoInsight";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { exampleTrendingFeed } from "@/features/workspace/examples";
import { getTrending, periodLabels, type TrendingFeed, type TrendingPeriod, type TrendingRepo } from "./api";
import { createTrendingView, type TrendingView } from "./trendingView";

const PERIODS = Object.keys(periodLabels) as TrendingPeriod[];
const GITHUB = "https://github.com/";
const time = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short", timeStyle: "short" });
const count = new Intl.NumberFormat("zh-CN");
const gained = (value: number) => value > 0 ? `+${count.format(value)}` : count.format(value);

const topics = [
  ["AI / Agent", /\b(?:ai|agents?|llms?|mcp|inference|machine learning)\b/i],
  ["开发工具", /\b(?:cli|developer|sdk|tooling|terminal)\b/i],
  ["安全", /\b(?:security|privacy|auth|encryption)\b/i],
  ["数据与基础设施", /\b(?:data|database|cloud|distributed|infra)\b/i],
] as const;
const languageColors: Record<string, string> = { Python: "#3776ab", TypeScript: "#3178c6", Shell: "#679636", Rust: "#b65530", JavaScript: "#ab8000", Go: "#0084a0" };
const languageIcons: Record<string, string> = { Python: "python", TypeScript: "typescript", Shell: "bash", Rust: "rust", JavaScript: "javascript", Go: "go" };
function LanguageIcon({ name }: { name: string }) {
  return Object.hasOwn(languageIcons, name)
    ? <img aria-hidden="true" className="size-4 shrink-0" src={`/lang-${languageIcons[name]}.svg`} alt="" />
    : <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ background: Object.hasOwn(languageColors, name) ? languageColors[name] : "var(--muted-foreground)" }} />;
}
const corpus = (repo: TrendingRepo) => `${repo.full_name.replace(/[_-]/g, " ")} ${repo.description}`;

function Updated({ feed }: { feed: TrendingFeed }) {
  return <span className="text-xs text-muted-foreground">更新于 <time dateTime={feed.fetched_at}>{time.format(new Date(feed.fetched_at))}</time>
    {feed.stale && <> <span className="work-tag">缓存</span> 上游暂不可用，显示最近一次成功获取的榜单。</>}</span>;
}

export function TrendingList({ feed, visible = feed.items, actions, header = true }: {
  feed: TrendingFeed; visible?: TrendingRepo[]; actions?: (repo: TrendingRepo) => React.ReactNode; header?: boolean;
}) {
  return <section className="prompt-card space-y-3" aria-label={periodLabels[feed.since]}>
    {header && <Updated feed={feed} />}
    {!visible.length ? <p role="status">{feed.items.length ? "没有匹配的仓库，请调整筛选。" : "上游暂无可用榜单"}</p> :
      <ol className="divide-y">{visible.map((repo) => {
        const rank = feed.items.indexOf(repo) + 1;
        return <li key={repo.full_name} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
          <span className={`w-7 shrink-0 rounded-md text-center text-sm tabular-nums ${rank <= 3 ? "bg-accent font-semibold text-primary" : "text-muted-foreground"}`}>{rank}</span>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="flex flex-wrap items-baseline justify-between gap-x-3">
              {repo.url.startsWith(GITHUB) ? <a className="work-link font-semibold wrap-anywhere" href={repo.url} target="_blank" rel="noreferrer">{repo.full_name}</a> :
                <span className="font-medium wrap-anywhere">{repo.full_name}</span>}
              <span className="text-sm tabular-nums">★ {count.format(repo.stars)} <span className="text-primary">{gained(repo.stars_gained)}</span></span>
            </p>
            {repo.description && <p className="text-sm leading-relaxed text-muted-foreground wrap-anywhere">{repo.description}</p>}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {repo.language && <span className="inline-flex items-center gap-1"><LanguageIcon name={repo.language} />{repo.language}</span>}
              {topics.filter(([, pattern]) => pattern.test(corpus(repo))).map(([label]) => <span key={label} className="work-tag">{label}</span>)}
            </div>
            {actions?.(repo)}
          </div>
        </li>;
      })}</ol>}
  </section>;
}

export function TrendingPanel({ view, preview, onSwitch, onRetry }: {
  view: TrendingView; preview: boolean; onSwitch: (since: TrendingPeriod) => void; onRetry: () => void;
}) {
  const feed = preview ? exampleTrendingFeed : view.feed;
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState("");
  const [aiOnly, setAiOnly] = useState(false);
  const [selected, setSelected] = useState<TrendingRepo>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const insight = useRef<HTMLDivElement>(null);
  const bookmarks = useLoad<{ items: BookmarkRecord[] }>(preview ? undefined : "/api/collections");
  const tracking = useLoad<{ items: string[] }>(preview ? undefined : "/api/github-tracking");
  const all = feed?.items ?? [];
  const languages = Object.entries(all.reduce<Record<string, number>>((totals, row) => {
    const name = row.language || "未标注";
    totals[name] = (totals[name] ?? 0) + 1;
    return totals;
  }, Object.create(null))).sort((a,b) => b[1] - a[1]);
  const filters = [...new Set(["Python", "TypeScript", "Shell", "Rust", ...languages.map(([name]) => name)])];
  const needle = query.trim().toLowerCase();
  const visible = all.filter((repo) => (!language || (repo.language || "未标注") === language) &&
    (!aiOnly || topics[0][1].test(corpus(repo))) &&
    `${repo.full_name} ${repo.description}`.toLowerCase().includes(needle));
  const trends = topics.map(([label, pattern]) => ({ label, count: all.filter((repo) => pattern.test(corpus(repo))).length }))
    .filter((topic) => topic.count).sort((a,b) => b.count - a.count);

  function actions(repo: TrendingRepo) {
    const saved = bookmarks.data?.items.find((item) => item.url?.toLowerCase() === repo.url.toLowerCase());
    const followed = tracking.data?.items.some((item) => item.toLowerCase() === repo.full_name.toLowerCase());
    const path = repo.full_name.split("/").map(encodeURIComponent).join("/");
    async function change(kind: "save" | "follow") {
      setBusy(true); setMessage("");
      try {
        if (kind === "save") {
          if (saved) await api(`/api/collections/${saved.key}`, "DELETE");
          else await api("/api/collections", "PUT", { url: repo.url, title: repo.full_name, summary: repo.description.slice(0,12000), source: "GitHub" });
          bookmarks.refresh(); collectionsChanged();
          setMessage(saved ? "已取消收藏" : "已加入书签收藏");
        } else {
          await api(`/api/github-tracking/${path}`, followed ? "DELETE" : "PUT");
          tracking.refresh();
          setMessage(followed ? "已取消追踪" : "已追踪，可在变更与消息流查看 Release 和 Commit");
        }
      } catch (error) { setMessage(error instanceof Error ? error.message : "操作失败"); }
      finally { setBusy(false); }
    }
    return <div className="flex flex-wrap gap-1">
      <Button size="sm" variant="ghost" disabled={preview} aria-pressed={selected?.full_name === repo.full_name} onClick={() => {
        setSelected(repo);
        requestAnimationFrame(() => insight.current?.scrollIntoView({ block: "nearest" }));
      }}><Sparkles />AI 拆解</Button>
      <Button size="sm" variant="ghost" disabled={preview || busy || !bookmarks.data} aria-pressed={!!saved} onClick={() => void change("save")}><Bookmark className={saved ? "fill-current" : ""} />{saved ? "已收藏" : "收藏"}</Button>
      <Button size="sm" variant="ghost" disabled={preview || busy || !tracking.data} aria-pressed={!!followed} onClick={() => void change("follow")}><Bell />{followed ? "已追踪" : "追踪动态"}</Button>
    </div>;
  }

  return <div className="space-y-4">
    <header className="prompt-header">
      <div><h2 className="text-3xl font-semibold tracking-tight">GitHub 热榜</h2><p className="text-sm text-muted-foreground">发现热门开源仓库，速读架构与追踪更新。</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="榜单周期" className="flex gap-1">
          {PERIODS.map((period) => <Button key={period} size="sm" className="rounded-full" disabled={preview}
            variant={period === view.since ? "default" : "outline"} aria-pressed={period === view.since}
            onClick={() => { if (period !== view.since) { setLanguage(""); setSelected(undefined); onSwitch(period); } }}>{periodLabels[period]}</Button>)}
        </div>
        {feed && <Updated feed={feed} />}
        <Button size="sm" variant="outline" disabled={preview || view.loading} onClick={onRetry}><RefreshCw />手动刷新</Button>
      </div>
    </header>
    <section className="prompt-filter space-y-2" aria-label="热榜筛选">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-44 flex-1"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input className="bg-white pl-9" aria-label="搜索仓库" placeholder="搜索仓库名或英文简介" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
        <Button size="sm" variant={aiOnly ? "default" : "outline"} aria-pressed={aiOnly} onClick={() => setAiOnly(!aiOnly)}><Sparkles />仅看 AI / Agent 相关</Button>
      </div>
      <div className="flex flex-wrap gap-1.5"><Button size="sm" className="rounded-full" variant={!language ? "default" : "outline"} aria-pressed={!language} onClick={() => setLanguage("")}>全部</Button>
        {filters.map((name) => <Button key={name} size="sm" className="rounded-full" variant={language === name ? "default" : "outline"} aria-pressed={language === name} onClick={() => setLanguage(name)}><LanguageIcon name={name} />{name}</Button>)}</div>
    </section>
    {view.error && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center justify-between gap-2">
      <span>{view.error}</span><Button size="sm" variant="outline" onClick={onRetry}>重试</Button>
    </AlertDescription></Alert>}
    {(bookmarks.error || tracking.error) && <p role="alert" className="text-sm">{bookmarks.error || tracking.error}<Button variant="ghost" size="sm" onClick={() => { bookmarks.refresh(); tracking.refresh(); }}>重新读取收藏与追踪</Button></p>}
    {message && <p role="status" className="text-sm">{message}</p>}
    <div className="grid items-start gap-4 lg:grid-cols-12">
      <div className="min-w-0 lg:col-span-8">{feed ? <TrendingList feed={feed} visible={visible} actions={actions} header={false} /> :
        !view.error && <p role="status" className="prompt-card text-sm text-muted-foreground">正在读取{periodLabels[view.since]}…</p>}</div>
      <div ref={insight} className="prompt-panel min-w-0 space-y-4 lg:col-span-4">
        <RepoInsight repo={selected} />
        <section className="prompt-card space-y-3">
          <h3 className="pane-title">周期语言分布</h3>
          {!languages.length && <p className="text-sm text-muted-foreground">等待榜单数据。</p>}
          {languages.map(([name, value]) => <button key={name} type="button" className="block w-full space-y-1 text-left text-xs"
            aria-pressed={language === name} onClick={() => setLanguage(language === name ? "" : name)}>
            <span className="flex justify-between gap-2"><span className="inline-flex items-center gap-1"><LanguageIcon name={name} />{name}</span><span>{Math.round(value / all.length * 100)}%</span></span>
            <span className="block h-1.5 rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${value / all.length * 100}%` }} /></span>
          </button>)}
          {!!trends.length && <div className="space-y-2 border-t pt-3"><h4 className="text-sm font-medium">热门关键词</h4>
            <div className="flex flex-wrap gap-1">{trends.map(({ label, count }) => <span className="work-tag" key={label}>{label} · {count}</span>)}</div></div>}
        </section>
      </div>
    </div>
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
