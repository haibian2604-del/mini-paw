import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { exampleDailyArchive, exampleDailyReport } from "@/features/workspace/examples";
import * as api from "./api";
import type { DailyArchiveEntry, DailyLink, DailyReport } from "./api";
import { createDailyView, type DailyDeps, type DailyView } from "./dailyView";

function ItemLinks({ links }: { links?: DailyLink }) {
  if (!links) return null;
  return (
    <p className="flex flex-wrap gap-x-3 text-xs">
      {links.aihot && <a className="work-link" href={links.aihot} target="_blank" rel="noreferrer">AIHOT</a>}
      {links.original && <a className="work-link" href={links.original} target="_blank" rel="noreferrer">原文</a>}
    </p>
  );
}

function formatFlashTime(value: string): string {
  try {
    return new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
  } catch {
    return value;
  }
}

export function DailyIssueView({ report, isLatest }: { report: DailyReport; isLatest: boolean }) {
  const [active, setActive] = useState<number | null>(null);
  const sections = report.sections.filter(({ items }) => items.length > 0);
  const highlights = report.highlights ?? [];
  const total = sections.reduce((count, section) => count + section.items.length, 0);
  const largestSection = Math.max(1, ...sections.map(({ items }) => items.length));

  return (
    <article className="min-w-0 space-y-5">
      <header className="work-pane space-y-4 border-t-2 border-t-primary">
        <p className="text-sm text-muted-foreground">
          {isLatest ? <time dateTime={report.date}>{report.date}</time> : `最近一期 · ${report.date}`}
        </p>
        {report.lead && (
          <div className="max-w-4xl space-y-3">
            <h2 className="text-2xl font-semibold tracking-tight wrap-anywhere sm:text-3xl">{report.lead.title}</h2>
            <p className="text-sm leading-relaxed text-muted-foreground wrap-anywhere">{report.lead.leadParagraph}</p>
          </div>
        )}
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums text-muted-foreground">
          <span>{sections.length} 个栏目</span><span>{total} 条报道</span><span>{report.flashes.length} 条快讯</span>
        </p>
      </header>
      {highlights.length > 0 && (
        <section className="work-pane space-y-3" aria-label="今日看点">
          <h3 className="pane-title">今日看点</h3>
          <ul className="grid gap-3 lg:grid-cols-3">
            {highlights.map((highlight, index) => (
              <li key={index} className="min-w-0 space-y-2 rounded-lg bg-accent/45 p-4">
                <h4 className="font-semibold wrap-anywhere">{highlight.title}</h4>
                {highlight.summary && <p className="text-sm text-muted-foreground wrap-anywhere">{highlight.summary}</p>}
                {highlight.source && <p className="text-xs text-muted-foreground wrap-anywhere">{highlight.source.name}</p>}
                <ItemLinks links={highlight.links} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
        <div className="min-w-0 space-y-4">
          {total > 0 ? (
            <section className="work-pane space-y-3" aria-label="栏目筛选">
              <h3 className="pane-title">按栏目阅读</h3>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant={active === null ? "default" : "outline"} aria-pressed={active === null}
                  onClick={() => setActive(null)}>全部 · {total}</Button>
                {sections.map((section, index) => (
                  <Button key={index} size="sm" variant={active === index ? "default" : "outline"}
                    className="h-auto min-h-7 max-w-full whitespace-normal wrap-anywhere"
                    aria-pressed={active === index} onClick={() => setActive(index)}>
                    {section.label} · {section.items.length}
                  </Button>
                ))}
              </div>
            </section>
          ) : <p className="work-pane text-muted-foreground">本期无条目。</p>}
          {sections.map((section, sectionIndex) => (active === null || active === sectionIndex) && (
            <section key={sectionIndex} className="work-pane min-w-0" aria-label={section.label}>
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3">
                <h3 className="pane-title wrap-anywhere">{section.label}</h3>
                <span className="text-xs tabular-nums text-muted-foreground">{section.items.length} 条报道</span>
              </div>
              <ul className="divide-y">
                {section.items.map((item, index) => (
                  <li key={item.id ?? index} className="space-y-2 py-4 last:pb-0">
                    <h4 className="font-semibold wrap-anywhere">{item.title}</h4>
                    <p className="text-sm text-muted-foreground wrap-anywhere">{item.summary}</p>
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span className="wrap-anywhere">{item.source.name}</span><ItemLinks links={item.links} />
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <aside className="min-w-0 space-y-4" aria-label="日报数据与快讯">
          {total > 0 && (
            <section className="work-pane space-y-3" aria-label="报道分布">
              <h3 className="pane-title">报道分布</h3>
              <ul className="space-y-3">
                {sections.map((section, index) => (
                  <li key={index} className="space-y-1.5">
                    <div className="flex justify-between gap-3 text-sm"><span className="wrap-anywhere">{section.label}</span><span className="tabular-nums">{section.items.length}</span></div>
                    <div className="h-1.5 rounded-full bg-muted" aria-hidden="true"><div className="h-full rounded-full bg-primary/70" style={{ width: `${section.items.length / largestSection * 100}%` }} /></div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {report.flashes.length > 0 && (
            <section className="work-pane space-y-3" aria-label="快讯">
              <h3 className="pane-title">快讯</h3>
              <ul className="divide-y">
                {report.flashes.map((flash, index) => (
                  <li key={index} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
                    <p className="text-xs text-muted-foreground wrap-anywhere"><time dateTime={flash.publishedAt}>{formatFlashTime(flash.publishedAt)}</time> · {flash.source.name}</p>
                    <p className="text-sm font-medium wrap-anywhere">{flash.title}</p>
                    <ItemLinks links={flash.links} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
      <footer className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-4 text-sm text-muted-foreground">
        {report.attribution && <span>{report.attribution.name}</span>}
        <a className="work-link" href={report.links.aihot} target="_blank" rel="noreferrer">在 AIHOT 日报查看本期</a>
      </footer>
    </article>
  );
}

export function DailyArchiveList({ entries, onOpen }: {
  entries: DailyArchiveEntry[];
  onOpen: (date: string) => void;
}) {
  if (!entries.length) return <p className="text-muted-foreground">暂无往期。</p>;
  return (
    <ul className="divide-y">
      {entries.map((entry) => (
        <li key={entry.date}>
          <button type="button"
            className="w-full rounded px-2 py-3 text-left hover:bg-accent"
            aria-label={`打开 ${entry.date} 期日报`}
            onClick={() => onOpen(entry.date)}>
            <span className="block font-medium">{entry.date}</span>
            <span className="block text-sm text-muted-foreground wrap-anywhere">{entry.leadTitle ?? "本期无头条"}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

type DailyController = ReturnType<typeof createDailyView>;

function ArchiveSection({ view, daily }: { view: DailyView; daily: DailyController }) {
  const showLatest = view.report !== undefined && view.mode !== "latest";
  return (
    <section className="work-pane" aria-label="往期日报">
      <div className="pane-heading">
        <h2 className="pane-title">往期日报</h2>
        {showLatest && <Button variant="outline" size="sm" onClick={() => void daily.load()}>返回最新一期</Button>}
      </div>
      {view.entries
        ? <DailyArchiveList entries={view.entries} onOpen={(date) => void daily.openDate(date)} />
        : view.loading
          ? <p role="status">正在读取往期…</p>
          : <Button variant="outline" onClick={() => void daily.openArchive()}>查看往期</Button>}
    </section>
  );
}

export function DailyPage({ preview }: { preview: boolean }) {
  const [, force] = useReducer((count: number) => count + 1, 0);
  const daily = useMemo(() => {
    if (preview) return null;
    const deps: DailyDeps = { latest: api.getLatest, archive: api.getArchive, issue: api.getIssue };
    return createDailyView(deps, force);
  }, [preview]);
  const view = daily?.view();
  const booted = useRef(false);
  useEffect(() => {
    if (!daily || booted.current) return;
    booted.current = true;
    void daily.load();
  }, [daily]);

  if (!daily || !view) {
    return (
      <div className="space-y-4">
        <DailyIssueView report={exampleDailyReport} isLatest={true} />
        <section className="work-pane" aria-label="往期日报">
          <h2 className="pane-title">往期日报</h2>
          <DailyArchiveList entries={exampleDailyArchive} onOpen={() => {}} />
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {view.error && (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{view.error.message}{view.error.retryAfter !== undefined ? `（${view.error.retryAfter} 秒后可重试）` : ""}</span>
            <Button variant="outline" onClick={() => void daily.retry()}>重试</Button>
          </AlertDescription>
        </Alert>
      )}
      {view.mode === "archive" ? (
        <ArchiveSection view={view} daily={daily} />
      ) : (
        <>
          {view.report
            ? <DailyIssueView key={view.report.date} report={view.report} isLatest={view.report.date === view.today} />
            : <p role="status" className="work-pane">{view.loading ? "正在读取今日日报…" : "暂无日报。"}</p>}
          {view.report && <ArchiveSection view={view} daily={daily} />}
        </>
      )}
    </div>
  );
}
