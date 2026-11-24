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
  let previous: (() => Promise<void>) | undefined;

  function view(): DailyView {
    return { mode, today, report, entries, loading, error };
  }

  function run(action: () => Promise<void>) {
    previous = action;
    loading = true;
    error = undefined;
    notify();
    return action().then(() => {
      loading = false;
      notify();
    }, (err: unknown) => {
      loading = false;
      error = asError(err);
      notify();
    });
  }

  function load() {
    return run(async () => {
      mode = "latest";
      report = await deps.latest();
    });
  }

  function openArchive() {
    return run(async () => {
      mode = "archive";
      entries = await deps.archive();
    });
  }

  function openDate(date: string) {
    return run(async () => {
      mode = "issue";
      report = await deps.issue(date);
    });
  }

  function retry() {
    return previous ? run(previous) : Promise.resolve();
  }

  return { view, load, openArchive, openDate, retry };
}
