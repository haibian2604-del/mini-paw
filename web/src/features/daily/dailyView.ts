import { DailyError, shanghaiToday } from "./api";
import type { DailyArchiveEntry, DailyReport } from "./api";

export type DailyDeps = {
  latest(): Promise<DailyReport>;
  archive(): Promise<DailyArchiveEntry[]>;
  issue(date: string): Promise<DailyReport>;
  today?: string;
};

export type DailyView = {
  mode: "latest" | "archive" | "issue";
  today: string;
  report?: DailyReport;
  entries?: DailyArchiveEntry[];
  loading: boolean;
  error?: { message: string; retryAfter?: number };
};

function asError(err: unknown): DailyView["error"] {
  const message = err instanceof Error ? err.message : "读取日报失败，请重试。";
  const retryAfter = err instanceof DailyError ? err.retryAfter : undefined;
  return retryAfter === undefined ? { message } : { message, retryAfter };
}

export function createDailyView(deps: DailyDeps, notify: () => void) {
  const today = deps.today ?? shanghaiToday();
  let mode: DailyView["mode"] = "latest";
  let report: DailyReport | undefined;
  let entries: DailyArchiveEntry[] | undefined;
  let loading = false;
  let error: DailyView["error"];
  let previous: ((current: () => boolean) => Promise<void>) | undefined;
  let revision = 0;

  function view(): DailyView {
    return { mode, today, report, entries, loading, error };
  }

  function run(action: (current: () => boolean) => Promise<void>) {
    previous = action;
    const request = ++revision;
    const current = () => request === revision;
    loading = true;
    error = undefined;
    notify();
    return action(current).then(() => {
      if (!current()) return;
      loading = false;
      notify();
    }, (err: unknown) => {
      if (!current()) return;
      loading = false;
      error = asError(err);
      notify();
    });
  }

  function load() {
    return run(async (current) => {
      mode = "latest";
      report = undefined;
      const incoming = await deps.latest();
      if (current()) report = incoming;
    });
  }

  function openArchive() {
    return run(async (current) => {
      mode = "archive";
      const incoming = await deps.archive();
      if (current()) entries = incoming;
    });
  }

  function openDate(date: string) {
    return run(async (current) => {
      mode = "issue";
      report = undefined;
      const incoming = await deps.issue(date);
      if (current()) report = incoming;
    });
  }

  function retry() {
    return previous ? run(previous) : Promise.resolve();
  }

  return { view, load, openArchive, openDate, retry };
}
