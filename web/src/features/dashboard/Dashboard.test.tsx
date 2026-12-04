import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { useLoad } from "../../lib/api";
import * as notesApi from "../notes/api";
import { createNotesFlow } from "../notes/notesFlow";
import { Dashboard } from "./Dashboard";

// SSR 不跑 useEffect：预览零请求只能靠「控制器是否被构建」证明。
vi.mock("../notes/notesFlow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../notes/notesFlow")>();
  return { ...actual, createNotesFlow: vi.fn(actual.createNotesFlow) };
});
vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return { ...actual, useLoad: vi.fn(actual.useLoad) };
});
const load = vi.mocked(useLoad);
const createNotesFlowMock = vi.mocked(createNotesFlow);
beforeEach(() => {
  load.mockReset();
  createNotesFlowMock.mockClear();
});

const html = (element: React.ReactElement) => renderToStaticMarkup(element);
const hrefs = (markup: string) => [...markup.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);

test("preview: zero controller construction, zero requests", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  const markup = html(<Dashboard briefs={[]} preview />);
  expect(createNotesFlowMock).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
  // 快速记录按钮照常渲染，但弹窗只能用静态示例、零请求（SSR 下不打开）。
  expect(markup).toContain("快速记录");
  expect(load.mock.calls.every(([url]) => url === undefined)).toBe(true);
  fetchSpy.mockRestore();
});

test("live: quick capture drives the same notes flow the notes page uses", () => {
  html(<Dashboard briefs={[]} preview={false} />);
  expect(createNotesFlowMock).toHaveBeenCalledTimes(1);
  // 同一条创建链路：deps 就是随记页用的 api 模块，保存走同一个 POST。
  const [deps] = createNotesFlowMock.mock.calls[0]!;
  expect(deps.createNote).toBe(notesApi.createNote);
});

test("live: the dashboard only reads sources, documents and health", () => {
  load.mockImplementation((url) => ({ refresh() {}, data: { items: [] } }));
  html(<Dashboard briefs={[]} preview={false} />);
  const urls = load.mock.calls.map(([url]) => url);
  expect(new Set(urls)).toEqual(new Set(["/api/sources", "/api/documents", "/api/health"]));
  for (const removed of ["/api/reminders", "/api/daily-todos", "/api/jobs"]) {
    expect(urls).not.toContain(removed);
  }
});

test.each([
  { data: { status: "ok" }, error: "offline" },
  { data: { status: "degraded" } },
])("offers a retry for a failed or unhealthy check (%j)", (response) => {
  const markup = html(<Dashboard briefs={[]} preview={false} health={{ ...response, refresh() {} }} />);
  expect(markup).toContain("服务连接失败 · 重试");
  expect(markup).not.toContain("本机服务已就绪");
});

test("renders the four quick actions with their targets", () => {
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  const actions = markup.split('aria-label="行动栏"')[1]!;
  // 开始 Chat：不带指令时直接进入对话页。
  const chat = actions.match(/<button[^>]+dashboard-shortcut[^>]*>.*?开始 Chat<\/button>/)!;
  expect(chat).toBeTruthy();
  // 开始 Agent / 导入资料：Agent 走任务流路由，导入资料复用同一导入链路。
  expect(actions).toMatch(/<a[^>]+href="#\/task"[^>]*>.*?开始 Agent<\/a>/);
  expect(actions).toMatch(/<button[^>]+dashboard-shortcut[^>]*>.*?导入资料<\/button>/);
  expect(markup).toMatch(/<input[^>]+type="file"[^>]+accept="\.pdf,\.md"[^>]+multiple=""/);
  // 快速记录：打开与随记页共用的编辑器。
  expect(actions).toMatch(/<button[^>]+dashboard-shortcut[^>]*aria-haspopup="dialog"[^>]*>.*?快速记录<\/button>/);
});

test("the AI command card hands off to chat and no longer offers a direct new-brief entry", () => {
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  expect(markup).toContain("AI 快捷指令");
  expect(markup).not.toContain("#/briefs/new");
});

test("recent briefs link to their detail routes", () => {
  const markup = html(<Dashboard briefs={[{ id: "b1", title: "上周回顾", date: "2026-11-30", sources: [], markdown: "" }]} preview={false} />);
  expect(hrefs(markup)).toContain("#/briefs/b1");
});

test("the dashboard no longer renders chart, reminders or connection cards", () => {
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  expect(markup).not.toContain("近 7 天简报产出");
  expect(markup).not.toContain("dashboard-bars");
  expect(markup).not.toContain("待办与提醒");
  expect(markup).not.toContain("GitHub 与连接动态");
  expect(hrefs(markup)).not.toContain("#/connections/github?view=notifications");
  expect(hrefs(markup)).not.toContain("#/daily");
  expect(hrefs(markup)).not.toContain("#/briefs/new");
});

test("brief history loading and failure states stay visible", () => {
  const loading = html(<Dashboard preview={false} briefs={[]} briefHistory={{ listError: "", loading: true, retry() {} }} />);
  expect(loading).toContain("正在读取简报…");
  const failed = html(<Dashboard preview={false} briefs={[]} briefHistory={{ listError: "连接已断开", loading: false, retry() {} }} />);
  expect(failed).toContain("连接已断开");
});

test("shows catalog availability for local documents", () => {
  load.mockImplementation((url) => ({
    refresh() {},
    data: {
      items: url === "/api/sources" ? ["可引用.md", "待归档.md"].map((name) => ({ name, format: "md" }))
        : url === "/api/documents" ? [{ id: "ready", relative_path: "可引用.md", available: true }, { id: "missing", relative_path: "不可用.md", available: false }] : [],
    },
  }));
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  expect(markup).toMatch(/可引用.md.*?已归档 · 可用<\/span>/);
  expect(markup).toMatch(/待归档.md.*?待归档<\/span>/);
  expect(markup).toMatch(/aria-label="原文件不可用的归档".*?不可用.md.*?<\/section>/);
});

test("the library card shows the real count, today's file-time badge and estimation wording", () => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  load.mockImplementation((url) => ({
    refresh() {},
    data: {
      items: url === "/api/sources" ? [
        { name: "今天.md", format: "md", updated_at: nowSeconds },
        { name: "今天2.pdf", format: "pdf", updated_at: nowSeconds - 30 },
        { name: "更早.md", format: "md", updated_at: nowSeconds - 60 * 60 * 24 * 9 },
      ] : [],
    },
  }));
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  const library = markup.split('aria-label="资料库"')[1]!.split('aria-label="资料与简报概览"')[0]!;
  expect(library).toContain("<strong>3</strong>"); // KPI 总数保持真值
  expect(library).toContain("今日 2"); // 今日只按真实当日文件时间计数
  expect(library).toContain("按文件时间估算");
  expect(library).not.toContain("入库"); // 不把文件时间称为精确入库事件
  expect(library).toContain("切片进度未跟踪"); // 没有切片证据时不得声称完成切片
});

test("the overview legend counts archived md, pdf and pending sources exclusively", () => {
  load.mockImplementation((url) => ({
    refresh() {},
    data: {
      items: url === "/api/sources" ? [
        { name: "笔记.md", format: "md" },
        { name: "报告.pdf", format: "pdf" },
        { name: "旧文件.md", format: "md" },
      ] : url === "/api/documents" ? [
        { id: "1", relative_path: "笔记.md", tags: [], available: true },
        { id: "2", relative_path: "报告.pdf", tags: [], available: true },
        { id: "3", relative_path: "旧文件.md", tags: [], available: false },
      ] : [],
    },
  }));
  const markup = html(<Dashboard briefs={[{ id: "b1", title: "周报", date: "2026-11-30", sources: [], markdown: "" }]} preview={false} />);
  const overview = markup.split('aria-label="资料与简报概览"')[1]!.split('aria-label="活跃度趋势"')[0]!;
  expect(overview).toMatch(/Markdown<\/span><strong>1<\/strong>/);
  expect(overview).toMatch(/PDF<\/span><strong>1<\/strong>/);
  expect(overview).toMatch(/待归档<\/span><strong>1<\/strong>/);
  expect(overview).toContain("已归档 2 份");
  expect(overview).toContain("完成简报");
});

test("overview handles zero data and catalog failure with explicit empty states", () => {
  load.mockImplementation((url) => ({ refresh() {}, data: { items: [] } }));
  const empty = html(<Dashboard briefs={[]} preview={false} />);
  expect(empty).toContain("暂无资料，导入后可见格式分布");
  load.mockImplementation((url) => ({
    refresh() {},
    error: url === "/api/documents" ? "索引读取失败" : undefined,
    data: url === "/api/sources" ? { items: [{ name: "a.md", format: "md" }] } : undefined,
  }));
  const catalogFailed = html(<Dashboard briefs={[]} preview={false} />);
  expect(catalogFailed).toContain("索引状态不可用，暂无法区分归档状态");
});

test("the trend chart exposes range buttons and labels file counts as file-time estimates", () => {
  load.mockImplementation((url) => ({ refresh() {}, data: { items: [] } }));
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  expect(markup).toContain("近7天");
  expect(markup).toContain("近14天");
  expect(markup).toContain("资料按文件时间估算，简报按完成日期");
  // 完全没有文件时间记录：给出空态说明而不是伪造形状。
  expect(markup).toContain("缺少文件时间记录，暂无法绘制近 7 天分布");
  expect(markup).not.toContain("缺少历史 · 示意");
});

test("sparse file-time history renders a labeled schematic layer", () => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  load.mockImplementation((url) => ({
    refresh() {},
    data: { items: url === "/api/sources" ? [{ name: "三天前.md", format: "md", updated_at: nowSeconds - 60 * 60 * 24 * 3 }] : [] },
  }));
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  expect(markup).toContain("缺少历史 · 示意");
  expect(markup).toContain("按文件时间估算");
});
