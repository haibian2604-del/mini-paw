import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { useLoad } from "../careers/api";
import * as notesApi from "../notes/api";
import { createNotesFlow } from "../notes/notesFlow";
import { Dashboard } from "./Dashboard";

// SSR 不跑 useEffect：预览零请求只能靠「控制器是否被构建」证明。
vi.mock("../notes/notesFlow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../notes/notesFlow")>();
  return { ...actual, createNotesFlow: vi.fn(actual.createNotesFlow) };
});
vi.mock("../careers/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../careers/api")>();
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
