import type { Document } from "@/lib/api";
import type { Brief } from "@/features/workspace/examples";

// 工作台轻量可视化的数据层：全部由现有接口（/api/sources、/api/documents、简报历史）推导，
// 不发起新请求。sources.updated_at 是文件修改时间（秒），只能作为「按文件时间估算」的活动依据，
// 不能称为精确入库事件；缺少文件时间记录的日子按「缺少历史」处理，不伪造计数。

export const CHART_COLORS = { ink: "#2C3E57", mid: "#4F6D9A", soft: "#94A3B8", faint: "#CBD5E1" } as const;

export type SourceItem = { name: string; format: string; updated_at?: number };

export function dayKeyOf(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export type DayPoint = {
  key: string;
  label: string;
  /** 当日有文件时间记录的文件数；null 表示该日没有任何文件时间记录（缺少历史，不作断言）。 */
  files: number | null;
  /** 当日完成的简报数（简报带真实日期，零值为真）。 */
  briefs: number;
};

/** 最近 days 天（含 today）的每日活动点。files 由文件修改时间估算，briefs 按简报完成日期映射。 */
export function activitySeries(sources: SourceItem[], briefs: Brief[], days: number, today: Date): DayPoint[] {
  const fileCounts = new Map<string, number>();
  for (const source of sources) {
    if (source.updated_at === undefined) continue;
    const key = dayKeyOf(new Date(source.updated_at * 1000));
    fileCounts.set(key, (fileCounts.get(key) ?? 0) + 1);
  }
  const briefCounts = new Map<string, number>();
  for (const brief of briefs) {
    if ((brief.status ?? "completed") !== "completed") continue;
    const parsed = Date.parse(brief.date);
    if (Number.isNaN(parsed)) continue;
    const key = dayKeyOf(new Date(parsed));
    briefCounts.set(key, (briefCounts.get(key) ?? 0) + 1);
  }
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1));
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
    const key = dayKeyOf(date);
    return {
      key,
      label: `${String(date.getMonth() + 1).padStart(2, "0")}/${String(date.getDate()).padStart(2, "0")}`,
      files: fileCounts.has(key) ? fileCounts.get(key)! : null,
      briefs: briefCounts.get(key) ?? 0,
    };
  });
}

/** 今日（按本机时区）有文件时间记录的文件数，以及资料里是否存在文件时间记录。 */
export function todayFileCount(sources: SourceItem[], today: Date) {
  const key = dayKeyOf(today);
  let count = 0;
  let known = false;
  for (const source of sources) {
    if (source.updated_at === undefined) continue;
    known = true;
    if (dayKeyOf(new Date(source.updated_at * 1000)) === key) count += 1;
  }
  return { count, known };
}

/** 近 days 天的文件时间分布（含无记录的日子，按 0 计入分布；全部无记录时返回 null）。 */
export function fileTimeDistribution(sources: SourceItem[], days: number, today: Date) {
  const series = activitySeries(sources, [], days, today);
  if (!sources.some((source) => source.updated_at !== undefined)) return null;
  return series.map((point) => point.files ?? 0);
}

export type OverviewSlice = { id: "markdown" | "pdf" | "pending"; label: string; count: number; color: string };

export type Overview = {
  slices: OverviewSlice[];
  archived: number;
  total: number;
  completedBriefs: number;
  /** catalog 读取失败时无法区分已归档与待归档。 */
  catalogError?: string;
  catalogLoading: boolean;
};

/** 概览三项互斥：Markdown / PDF 为已归档格式，其余资料计入待归档。 */
export function buildOverview(sources: SourceItem[], catalog: Document[] | undefined, briefs: Brief[], state: { catalogError?: string; catalogLoading: boolean }): Overview {
  const completedBriefs = briefs.filter((brief) => (brief.status ?? "completed") === "completed").length;
  const total = sources.length;
  const base: Overview = {
    slices: [
      { id: "markdown", label: "Markdown", count: 0, color: CHART_COLORS.ink },
      { id: "pdf", label: "PDF", count: 0, color: CHART_COLORS.mid },
      { id: "pending", label: "待归档", count: 0, color: CHART_COLORS.faint },
    ],
    archived: 0,
    total,
    completedBriefs,
    catalogError: state.catalogError,
    catalogLoading: state.catalogLoading,
  };
  if (state.catalogError || state.catalogLoading || catalog === undefined) return base;
  const available = new Map(catalog.filter((document) => document.available).map((document) => [document.relative_path, true]));
  for (const source of sources) {
    if (!available.has(source.name)) {
      base.slices[2].count += 1;
      continue;
    }
    base.archived += 1;
    const format = (source.format || (source.name.split(".").pop() ?? "")).toLowerCase();
    if (format === "md" || format === "markdown") base.slices[0].count += 1;
    else if (format === "pdf") base.slices[1].count += 1;
    else base.slices[2].count += 1;
  }
  return base;
}

/** 已知文件时间的天数占比过低（或全部缺失）时，主图需要一层明确标注的「示意」平滑线。 */
export function needsSchematic(series: DayPoint[]) {
  const known = series.filter((point) => point.files !== null).length;
  return known > 0 && known <= Math.floor(series.length / 2);
}

/** Y 轴刻度上限：取不小于峰值的简洁刻度（1/2/5×10^k）。 */
export function niceMax(value: number) {
  const target = Math.max(1, value);
  const magnitude = 10 ** Math.floor(Math.log10(target));
  for (const step of [1, 2, 5, 10]) {
    if (step * magnitude >= target) return step * magnitude;
  }
  return 10 * magnitude;
}
