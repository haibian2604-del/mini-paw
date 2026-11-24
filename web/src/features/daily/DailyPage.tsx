import { useEffect, useMemo, useReducer, useRef } from "react";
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
  const empty = !report.lead && report.sections.length === 0;
  return (
    <article className="work-pane space-y-6">
      {!isLatest && <p className="work-tag">最近一期 · {report.date}</p>}
      <header className="space-y-2">
        <p className="text-xs text-muted-foreground">{report.date} · 生成于 {report.generatedAt}</p>
        {report.lead && (
          <div className="space-y-2">
            <h2 className="pane-title wrap-anywhere">{report.lead.title}</h2>
            <p className="text-sm text-muted-foreground wrap-anywhere">{report.lead.leadParagraph}</p>
          </div>
        )}
      </header>
      {report.highlights && report.highlights.length > 0 && (
        <section className="space-y-2" aria-label="今日看点">
          <h3 className="pane-title">今日看点</h3>
          <ul className="space-y-3">
            {report.highlights.map((highlight, index) => (
              <li key={index} className="space-y-1">
                <p className="font-medium wrap-anywhere">{highlight.title}</p>
                {highlight.summary && <p className="text-sm text-muted-foreground wrap-anywhere">{highlight.summary}</p>}
                <ItemLinks links={highlight.links} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {empty && <p className="text-muted-foreground">本期无条目。</p>}
      {report.sections.map((section) => (
        <section key={section.label} className="space-y-2" aria-label={section.label}>
          <h3 className="pane-title">{section.label}</h3>
          <ul className="divide-y">
            {section.items.map((item, index) => (
              <li key={item.id ?? index} className="space-y-1 py-3">
                <p className="font-medium wrap-anywhere">{item.title}</p>
                <p className="text-sm text-muted-foreground wrap-anywhere">{item.summary}</p>
                <p className="text-xs text-muted-foreground">{item.source.name}</p>
                <ItemLinks links={item.links} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {report.flashes.length > 0 && (
        <section className="space-y-2" aria-label="快讯">
          <h3 className="pane-title">快讯</h3>
          <ul className="space-y-3">
            {report.flashes.map((flash, index) => (
              <li key={index} className="space-y-1">
                <p className="wrap-anywhere"><span className="work-tag">{formatFlashTime(flash.publishedAt)}</span> {flash.title} · {flash.source.name}</p>
                <ItemLinks links={flash.links} />
              </li>
            ))}
          </ul>
        </section>
      )}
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
            ? <DailyIssueView report={view.report} isLatest={view.report.date === view.today} />
            : <p role="status" className="work-pane">{view.loading ? "正在读取今日日报…" : "暂无日报。"}</p>}
          {view.report && <ArchiveSection view={view} daily={daily} />}
        </>
      )}
    </div>
  );
}
