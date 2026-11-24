export type DailyLink = { aihot: string | null; original: string | null };
export type DailySource = { id?: string; name: string };
export type DailyItem = { id?: string | null; title: string; summary: string; source: DailySource; links: DailyLink };
export type DailySection = { label: string; items: DailyItem[] };
export type DailyFlash = { title: string; source: DailySource; links: DailyLink; publishedAt: string };
export type DailyHighlight = { title: string; summary?: string; source?: DailySource; links?: DailyLink };
export type DailyReport = {
  date: string;
  generatedAt: string;
  lead: { title: string; leadParagraph: string } | null;
  sections: DailySection[];
  flashes: DailyFlash[];
  highlights?: DailyHighlight[];
  links: { aihot: string };
  attribution?: { name: string; url: string };
};
export type DailyArchiveEntry = {
  date: string;
  leadTitle: string | null;
  leadParagraph: string | null;
  links: { aihot: string };
};

/** 503（daily_unavailable / daily_rate_limited）时携带 Retry-After 秒数。 */
export class DailyError extends Error {
  retryAfter?: number;

  constructor(message: string, retryAfter?: number) {
    super(message);
    this.retryAfter = retryAfter;
  }
}

export function shanghaiToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
}

async function readJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload?.error?.message ?? "请求失败，请重试。";
    if (response.status === 503) {
      const seconds = Number.parseInt(response.headers.get("Retry-After") ?? "", 10);
      throw new DailyError(message, Number.isNaN(seconds) ? undefined : seconds);
    }
    throw new Error(message);
  }
  return payload as T;
}

async function readReport(url: string): Promise<DailyReport> {
  const payload = await readJson<{ report: DailyReport }>(url);
  return payload.report;
}

export function getLatest(): Promise<DailyReport> {
  return readReport("/api/ai-daily/latest");
}

export async function getArchive(): Promise<DailyArchiveEntry[]> {
  const page = await readJson<{ items: DailyArchiveEntry[] }>("/api/ai-daily/archive");
  return page.items;
}

export function getIssue(date: string): Promise<DailyReport> {
  return readReport(`/api/ai-daily/issues/${encodeURIComponent(date)}`);
}
