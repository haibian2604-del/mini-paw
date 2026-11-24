import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { exampleDailyArchive, exampleDailyReport } from "@/features/workspace/examples";
import type { DailyReport } from "./api";
import { DailyArchiveList, DailyIssueView, DailyPage } from "./DailyPage";

test("preview renders examples and never fetches", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  try {
    const html = renderToStaticMarkup(<DailyPage preview />);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(html).toContain(exampleDailyReport.lead!.title);
    expect(html).toContain("AIHOT 日报");
    expect(html).toContain("往期日报");
    expect(html).toContain('aria-label="往期日报"');
    expect(html).toContain(exampleDailyReport.date);
  } finally {
    fetchSpy.mockRestore();
  }
});

test("DailyIssueView renders lead, highlights, sections, flashes and http(s)-only links", () => {
  const html = renderToStaticMarkup(<DailyIssueView report={exampleDailyReport} isLatest={false} />);
  expect(html).toContain("往期日报 · 2026-11-24");
  expect(html).toContain(exampleDailyReport.lead!.title);
  expect(html).toContain(exampleDailyReport.lead!.leadParagraph);
  expect(html).toContain("今日看点");
  expect(html).toContain(exampleDailyReport.highlights![0].title);
  expect(html).toContain("模型发布/更新");
  expect(html).toContain("推理模型评测新基准发布，长程任务表现差距拉大");
  expect(html).toContain("新基准覆盖多步工具调用场景，头部模型完成率领先开源模型约 20 个百分点。");
  expect(html).toContain("机器之心");
  expect(html).toContain("快讯");
  expect(html).toContain("07:56");
  expect(html).toContain('dateTime="2026-11-22T23:56:00.000Z">07:56</time>');
  expect(html).toContain("2 个栏目");
  expect(html).toContain("4 条报道");
  expect(html).toContain("3 条快讯");
  const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
  expect(hrefs.length).toBeGreaterThan(0);
  expect(hrefs.every((href) => /^https?:\/\//.test(href))).toBe(true);
  expect(html).toContain('rel="noreferrer"');
});

test("today's issue hides the latest marker", () => {
  const html = renderToStaticMarkup(<DailyIssueView report={exampleDailyReport} isLatest={true} />);
  expect(html).not.toContain("往期日报 ·");
});

test("null links render as plain text without anchors", () => {
  const plain: DailyReport = {
    ...exampleDailyReport,
    lead: null,
    highlights: undefined,
    sections: [{
      label: "模型与基准",
      items: [{ title: "纯文本条目", summary: "暂无原文链接", source: { name: "来源" }, links: { aihot: null, original: null } }],
    }],
    flashes: [],
  };
  const html = renderToStaticMarkup(<DailyIssueView report={plain} isLatest={true} />);
  expect(html).toContain("纯文本条目");
  expect(html.match(/href="/g)).toHaveLength(1);
});

test("archive list renders clickable date buttons", () => {
  const html = renderToStaticMarkup(<DailyArchiveList entries={exampleDailyArchive} onOpen={() => {}} />);
  expect(html).toContain("<button");
  expect(html).toContain("2026-11-21");
  expect(html).toContain("端侧模型周：手机厂商集体押注本地推理");
});

test("empty issue renders a placeholder without crashing", () => {
  const empty: DailyReport = {
    ...exampleDailyReport,
    date: "2026-11-19",
    lead: null,
    highlights: undefined,
    sections: [],
    flashes: [],
  };
  const html = renderToStaticMarkup(<DailyIssueView report={empty} isLatest={false} />);
  expect(html).toContain("本期无条目");
});
