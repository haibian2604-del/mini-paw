import { expect, test } from "vitest";
import type { Brief } from "@/features/workspace/examples";
import { activitySeries, buildOverview, fileTimeDistribution, needsSchematic, niceMax, todayFileCount } from "./dashboardData";

const today = new Date(2026, 11, 4, 12, 0, 0); // 2026-12-04 本地时区
const brief = (id: string, date: string, status?: Brief["status"]): Brief => ({ id, title: id, date, status, sources: [], markdown: "" });

test("activitySeries maps file mtimes to days and leaves unrecorded days as unknown", () => {
  const sources = [
    { name: "a.md", format: "md", updated_at: Math.floor(new Date(2026, 11, 4, 9, 0).getTime() / 1000) },
    { name: "b.pdf", format: "pdf", updated_at: Math.floor(new Date(2026, 11, 4, 10, 0).getTime() / 1000) },
    { name: "c.md", format: "md", updated_at: Math.floor(new Date(2026, 11, 2, 8, 0).getTime() / 1000) },
  ];
  const series = activitySeries(sources, [], 7, today);
  expect(series).toHaveLength(7);
  expect(series[6]).toMatchObject({ files: 2, briefs: 0 }); // 今天
  expect(series[4]).toMatchObject({ files: 1 }); // 12-02
  expect(series[0]?.files).toBeNull(); // 无记录的日子不作断言
  expect(series[0]?.briefs).toBe(0);
});

test("activitySeries counts completed briefs by their real date and skips other statuses", () => {
  const briefs = [brief("b1", "2026-12-04T09:00:00"), brief("b2", "2026-12-04T15:00:00"), brief("b3", "2026-12-01T09:00:00", "failed"), brief("b4", "2026-11-20T09:00:00")];
  const series = activitySeries([], briefs, 7, today);
  expect(series[6]?.briefs).toBe(2);
  expect(series[3]?.briefs).toBe(0); // 失败的简报不计入
  // 窗口外的简报不会污染任何一天
  expect(series.reduce((sum, point) => sum + point.briefs, 0)).toBe(2);
});

test("todayFileCount only counts files with a file-time record today", () => {
  const nowSeconds = Math.floor(today.getTime() / 1000);
  const known = todayFileCount([
    { name: "a.md", format: "md", updated_at: nowSeconds },
    { name: "b.pdf", format: "pdf", updated_at: nowSeconds - 60 },
    { name: "c.md", format: "md", updated_at: Math.floor(new Date(2026, 10, 1).getTime() / 1000) },
  ], today);
  expect(known).toEqual({ count: 2, known: true });
  // 完全没有文件时间记录时不显示「今日」角标
  expect(todayFileCount([{ name: "a.md", format: "md" }], today)).toEqual({ count: 0, known: false });
});

test("overview slices are mutually exclusive: archived md/pdf versus pending", () => {
  const catalog = [
    { id: "1", relative_path: "笔记.md", tags: [], available: true },
    { id: "2", relative_path: "报告.pdf", tags: [], available: true },
    { id: "3", relative_path: "旧文件.md", tags: [], available: false },
  ];
  const overview = buildOverview(
    [
      { name: "笔记.md", format: "md" },
      { name: "报告.pdf", format: "pdf" },
      { name: "旧文件.md", format: "md" },
      { name: "未索引.md", format: "md" },
    ],
    catalog,
    [brief("b1", "2026-12-04T09:00:00"), brief("b2", "2026-12-03T09:00:00", "running")],
    { catalogLoading: false },
  );
  expect(overview.slices.map(({ id, count }) => ({ id, count }))).toEqual([
    { id: "markdown", count: 1 },
    { id: "pdf", count: 1 },
    { id: "pending", count: 2 },
  ]);
  // 三项互斥：总和等于资料总数
  expect(overview.slices.reduce((sum, slice) => sum + slice.count, 0)).toBe(4);
  expect(overview.archived).toBe(2);
  expect(overview.total).toBe(4);
  expect(overview.completedBriefs).toBe(1);
});

test("overview handles zero data, loading and catalog failure without inventing counts", () => {
  const empty = buildOverview([], [], [], { catalogLoading: false });
  expect(empty.slices.every((slice) => slice.count === 0)).toBe(true);
  expect(empty.completedBriefs).toBe(0);

  const loading = buildOverview([{ name: "a.md", format: "md" }], undefined, [], { catalogLoading: true });
  expect(loading.slices.find(({ id }) => id === "pending")?.count).toBe(0);
  expect(loading.catalogLoading).toBe(true);

  const failed = buildOverview([{ name: "a.md", format: "md" }], undefined, [], { catalogError: "连接已断开", catalogLoading: false });
  expect(failed.catalogError).toBe("连接已断开");
  expect(failed.slices.every((slice) => slice.count === 0)).toBe(true);
});

test("fileTimeDistribution returns zeros for unrecorded days and null when nothing is dated", () => {
  const nowSeconds = Math.floor(today.getTime() / 1000);
  expect(fileTimeDistribution([{ name: "a.md", format: "md", updated_at: nowSeconds }], 7, today))
    .toEqual([0, 0, 0, 0, 0, 0, 1]);
  expect(fileTimeDistribution([{ name: "a.md", format: "md" }], 7, today)).toBeNull();
});

test("schematic layer is only needed when file-time coverage is sparse", () => {
  const dated = (day: number) => ({ name: `f${day}.md`, format: "md", updated_at: Math.floor(new Date(2026, 11, day, 9).getTime() / 1000) });
  const full = activitySeries([1, 2, 3, 4].map(dated), [], 7, today);
  expect(needsSchematic(full)).toBe(false);
  const sparse = activitySeries([4].map(dated), [], 7, today);
  expect(needsSchematic(sparse)).toBe(true);
  const nothing = activitySeries([], [], 7, today);
  expect(needsSchematic(nothing)).toBe(false); // 全无记录时给出空态说明而不是伪造形状
});

test("niceMax picks clean axis maximums", () => {
  expect(niceMax(1)).toBe(1);
  expect(niceMax(3)).toBe(5);
  expect(niceMax(7)).toBe(10);
  expect(niceMax(13)).toBe(20);
});
