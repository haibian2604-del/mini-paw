// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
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
  // 快速记录照常渲染，但弹窗只能用静态示例、零请求（SSR 下不打开）。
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

test("live: the dashboard only reads sources, documents and health via useLoad", () => {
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

test("the canvas hosts the welcome headline, three action cards and a mode-aware composer", () => {
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  expect(markup).toContain("今天想处理什么？");
  const canvas = markup.split('aria-label="开始新工作"')[1]!;
  // 三张行动卡：开始 Agent / 导入资料 / 快速记录（导入复用同一上传链路）。
  expect(canvas).toMatch(/<button[^>]*>.*?开始 Agent.*?<\/button>/);
  expect(canvas).toMatch(/<button[^>]*>.*?导入资料.*?<\/button>/);
  expect(canvas).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>.*?快速记录.*?<\/button>/);
  expect(markup).toMatch(/<input[^>]+type="file"[^>]+accept="\.pdf,\.md"[^>]+multiple=""/);
  // composer：Chat/Agent 模式切换、占位文案、主按钮与选材入口。
  const composer = canvas.split('class="home-composer"')[1]!;
  expect(composer).toMatch(/aria-label="工作方式"/);
  expect(composer).toMatch(/aria-pressed="true"[^>]*>Chat</);
  expect(composer).toMatch(/aria-pressed="false"[^>]*>Agent</);
  expect(composer).toContain("例如，帮我梳理这几份资料里的决策和待确认事项");
  expect(composer).toMatch(/开始 Chat/);
  expect(composer).toContain("选择资料");
});

test("the activity panel hosts four record tabs with search and a new-chat action", () => {
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  const panel = markup.split('id="recent-panel"')[1]!.split("</aside>")[0]!;
  expect(panel).toContain("最近工作");
  for (const tab of ["对话历史", "任务", "资料", "简报"]) {
    expect(panel).toContain(`>${tab}</button>`);
  }
  expect(panel).toMatch(/aria-label="搜索当前记录"/);
  expect(panel).toContain("搜索对话历史");
  expect(panel).toContain("新建对话");
  expect(panel).toContain("收起");
});

test("the home no longer renders the command card, KPI stats or the recent-documents block", () => {
  const markup = html(<Dashboard briefs={[]} preview={false} />);
  expect(markup).not.toContain("AI 快捷指令");
  expect(markup).not.toContain("近期资料与简报");
  expect(markup).not.toContain("本机资料库");
  expect(markup).not.toContain("dashboard-kpi");
  expect(markup).not.toContain("#/briefs/new");
  expect(hrefs(markup)).not.toContain("#/briefs/new");
});

test("the recent documents tab annotates pending and unavailable records", async () => {
  load.mockImplementation((url) => {
    if (url === "/api/sources") {
      return { refresh() {}, data: { items: [{ name: "待归档资料.md", format: "md", size: 12 }, { name: "失效资料.md", format: "md", size: 12 }] } };
    }
    if (url === "/api/documents") {
      return { refresh() {}, data: { items: [{ id: "d2", relative_path: "失效资料.md", tags: [], available: false }] } };
    }
    return { refresh() {}, data: { items: [] } };
  });
  // useActivityList 走真实 fetch（jsdom 下会连 localhost 而刷 ECONNREFUSED），这里静默为空列表。
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ items: [] }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Dashboard briefs={[]} preview={false} />));
    await act(async () => {});
    // 切到「资料」页签：不在目录里的记录标「待归档」，available=false 标「原文件不可用」。
    const docsTab = [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === "资料")!;
    await act(async () => docsTab.click());
    await act(async () => {});
    expect(host.textContent).toContain("待归档资料.md");
    expect(host.textContent).toContain("待归档");
    expect(host.textContent).toContain("失效资料.md");
    expect(host.textContent).toContain("原文件不可用");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    fetchSpy.mockRestore();
  }
});
