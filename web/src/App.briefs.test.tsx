// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import App from "./App";

const run = {
  id: "brief-1",
  topic: "工作站需求整理",
  status: "completed" as const,
  created_at: "2026-11-22T12:00:00",
  sources: [{ source_id: "S1", name: "工作站需求笔记.md", excerpt: "生成简报前先核对片段。" }],
  result_markdown: "## 首版工作流\n\n核对片段后生成简报。[S1]",
  error_code: null,
};

const documentsPayload = { items: [] };

function fetchSpy() {
  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url === "/api/briefs") return Response.json({ items: [run] });
    if (url === "/api/briefs/brief-1") return Response.json(run);
    if (url.startsWith("/api/documents") || url.startsWith("/api/sources") || url.startsWith("/api/document-folders")) return Response.json(documentsPayload);
    return Response.json({});
  });
}

async function renderAt(hash: string, preview = false) {
  window.location.hash = hash;
  if (preview) window.location.search = "preview=1";
  const fetchMock = fetchSpy();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<App />));
  await act(async () => { await Promise.resolve(); });
  return { host, root, fetchMock, cleanup: async () => {
    await act(async () => root.unmount());
    host.remove();
    window.location.search = "";
    vi.unstubAllGlobals();
  } };
}

let cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups) await cleanup();
  cleanups = [];
});

async function switchToBriefs(host: HTMLElement) {
  const group = host.querySelector("[aria-label='资料类型']")!;
  const button = [...group.querySelectorAll("button")].find((node) => node.textContent === "简报历史") as HTMLElement;
  const oldURL = location.href;
  await act(async () => {
    button.click();
    window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: location.href }));
  });
  await act(async () => { await Promise.resolve(); });
}

test("documents page hosts a docs/briefs switcher with the brief list behind 简报历史", async () => {
  const { host, cleanup } = await renderAt("#/documents");
  cleanups.push(cleanup);
  const group = host.querySelector("[aria-label='资料类型']")!;
  const pressed = () => [...group.querySelectorAll("button")].map((button) => [button.textContent, button.getAttribute("aria-pressed")]);
  // 默认「全部资料」态；简报历史收在切换器后面。
  expect(pressed()).toEqual([["全部资料", "true"], ["简报历史", "false"]]);
  expect(host.querySelector("[aria-label='简报历史']")).toBeNull();
  await switchToBriefs(host);
  expect(pressed()).toEqual([["全部资料", "false"], ["简报历史", "true"]]);
  expect(host.querySelector("[aria-label='简报历史']")).toBeTruthy();
  expect(host.textContent).toContain("工作站需求整理");
});

test("brief history on documents opens 正文, 来源 and 下载 Markdown in the preview column", async () => {
  const { host, cleanup } = await renderAt("#/documents");
  cleanups.push(cleanup);
  await switchToBriefs(host);
  const row = [...host.querySelectorAll("table button, table a")].find((node) => node.textContent?.includes("工作站需求整理")) as HTMLElement;
  expect(row).toBeTruthy();
  await act(async () => row.click());
  await act(async () => { await Promise.resolve(); });
  const reader = host.querySelector("[aria-label='简报阅读']")!;
  expect(reader.textContent).toContain("首版工作流");
  expect(host.querySelector("[aria-label='引用来源明细']")).toBeTruthy();
  expect([...host.querySelectorAll("button")].some((button) => button.textContent?.includes("下载 Markdown"))).toBe(true);
});

test("legacy /briefs list link lands on documents brief history", async () => {
  const { host, cleanup } = await renderAt("#/briefs");
  cleanups.push(cleanup);
  await act(async () => { await Promise.resolve(); });
  expect(window.location.hash).toBe("#/documents?tab=briefs");
  expect(host.querySelector("[aria-label='简报历史']")).toBeTruthy();
  expect(host.textContent).toContain("工作站需求整理");
});

test("legacy /briefs/new without sources lands on documents selection", async () => {
  const { cleanup } = await renderAt("#/briefs/new");
  cleanups.push(cleanup);
  await act(async () => { await Promise.resolve(); });
  expect(window.location.hash).toBe("#/documents");
});

test("/briefs/:id detail still renders 正文 and download", async () => {
  const { host, cleanup } = await renderAt("#/briefs/brief-1");
  cleanups.push(cleanup);
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelector("[aria-label='简报详情']")).toBeTruthy();
  expect(host.textContent).toContain("首版工作流");
  expect([...host.querySelectorAll("button")].some((button) => button.textContent?.includes("下载 Markdown"))).toBe(true);
});

test("direct brief history URL renders after a reload in preview", async () => {
  const { host, cleanup } = await renderAt("#/documents?tab=briefs", true);
  cleanups.push(cleanup);
  expect(host.querySelector("[aria-label='简报历史']")).toBeTruthy();
  expect(host.textContent).toContain("个人工作站需求整理");
});

test("a failed detail fetch on documents shows the error with a retry button", async () => {
  window.location.hash = "#/documents";
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url === "/api/briefs") return Response.json({ items: [run] });
    if (url === "/api/briefs/brief-1") return Response.json({ error: { message: "无法读取简报。" } }, { status: 500 });
    if (url.startsWith("/api/documents") || url.startsWith("/api/sources") || url.startsWith("/api/document-folders")) return Response.json(documentsPayload);
    return Response.json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<App />));
    await act(async () => { await Promise.resolve(); });
    await switchToBriefs(host);
    const row = [...host.querySelectorAll("table a")].find((node) => node.textContent?.includes("工作站需求整理")) as HTMLElement;
    await act(async () => row.click());
    await act(async () => { await Promise.resolve(); });
    expect(host.querySelector("[role='alert']")?.textContent).toContain("无法读取简报");
    expect([...host.querySelectorAll("button")].some((button) => button.textContent?.includes("重试"))).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("download triggers a Markdown blob with the brief id as filename", async () => {
  const { host, cleanup } = await renderAt("#/briefs/brief-1");
  cleanups.push(cleanup);
  await act(async () => { await Promise.resolve(); });
  const created: string[] = [];
    const objectURL = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      created.push(blob instanceof Blob && blob.type.includes("markdown") ? "markdown" : "other");
      return "blob:mock";
    });
  const clicks: string[] = [];
  const originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function click() { clicks.push(this.download); };
  try {
    const download = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("下载 Markdown")) as HTMLElement;
    await act(async () => download.click());
    expect(clicks).toEqual(["brief-1.md"]);
    expect(created).toEqual(["markdown"]);
    expect(objectURL).toHaveBeenCalledTimes(1);
  } finally {
    HTMLAnchorElement.prototype.click = originalClick;
    objectURL.mockRestore();
  }
});

test("selecting sources on documents keeps the confirmation boundary and reaches the composer", async () => {
  window.location.hash = "#/documents";
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url === "/api/briefs") return Response.json({ items: [run] });
    if (url === "/api/documents") return Response.json({ items: [{ id: "d1", relative_path: "notes/a.md", tags: [], available: true, folder_id: null }] });
    if (url === "/api/sources") return Response.json({ items: [{ name: "notes/a.md", format: "md", size: 128 }] });
    if (url === "/api/document-folders") return Response.json({ items: [{ id: "root", parent_id: null, name: "未分类", document_count: 1 }] });
    if (url === "/api/sources/preview" && init?.method === "POST") {
      return Response.json({ items: [{ name: "notes/a.md", source_id: "S1", text: "片段内容", truncated: false }] });
    }
    if (/^\/api\/documents\/[^/]+\/chunks$/.test(url)) return Response.json({ items: [{ index: 1, characters: 4, text: "片段内容" }], truncated: false });
    return Response.json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<App />));
    await act(async () => { await Promise.resolve(); });
    const click = async (node: HTMLElement) => {
      await act(async () => node.click());
      await act(async () => { await Promise.resolve(); });
    };
    const checkbox = host.querySelector("[role='checkbox']") as HTMLElement;
    await click(checkbox);
    const drawerTrigger = [...host.querySelectorAll("button")].find((button) => button.textContent?.includes("本轮选材"))!;
    await click(drawerTrigger);
    const drawer = document;
    const toBrief = [...drawer.querySelectorAll("button")].find((button) => button.textContent?.includes("生成简报"))!;
    expect(toBrief).toBeTruthy();
    await click(toBrief);
    // 生成前的片段确认边界仍然存在。
    expect(document.body.textContent).toContain("确认待发送片段");
    const confirm = [...drawer.querySelectorAll("button")].find((button) => button.textContent?.includes("确认并进入简报"))!;
    await click(confirm);
    expect(window.location.hash).toBe("#/briefs/new");
    expect(host.textContent).toContain("已确认片段");
    expect([...host.querySelectorAll("button")].some((button) => button.textContent?.includes("开始生成"))).toBe(true);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
