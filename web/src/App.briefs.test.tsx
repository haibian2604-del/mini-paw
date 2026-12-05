// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

test("brief list and detail styles: filter bar without gray frame, centered two-column detail, soft-green completed badge", () => {
  const css = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");
  // 列表：搜索 + 右侧筛选同排的紧凑筛选条（无 prompt-filter 浅灰外框）。
  expect(css).toMatch(/\.brief-filter-bar\s*\{[^}]*flex-wrap: wrap/);
  expect(css).toMatch(/\.brief-filter-bar > \.brief-filter-status\s*\{[^}]*margin-inline-start: auto/);
  // 详情：居中双列，左列正文最宽 820px，右列 260px 独立来源卡。
  expect(css).toMatch(/\.brief-detail-columns\s*\{[^}]*justify-content: center/);
  expect(css).toMatch(/\.brief-detail-main\s*\{[^}]*max-width: 820px/);
  expect(css).toMatch(/\.brief-sources\s*\{[^}]*width: 260px/);
  // 已完成徽章柔绿；窄屏来源卡退化全宽。
  expect(css).toMatch(/\.brief-status-completed\s*\{[^}]*background: #ecfdf3/);
  expect(css).toMatch(/@media \(max-width: 1023px\)\s*\{[\s\S]*?\.brief-sources\s*\{[^}]*width: 100%/);
});

async function switchToBriefs(host: HTMLElement) {
  // 资料类型胶囊已上移到顶栏（同一 URL 查询状态源）；这里点击「简报历史」锚点并派发 hashchange。
  const group = host.querySelector("[aria-label='资料类型']")!;
  const link = [...group.querySelectorAll("a")].find((node) => node.textContent === "简报历史") as HTMLElement;
  const oldURL = location.href;
  await act(async () => {
    link.click();
    window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: location.href }));
  });
  await act(async () => { await Promise.resolve(); });
}

async function type(host: HTMLElement, selector: string, value: string) {
  const input = host.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function buttonWithText(host: HTMLElement, text: string) {
  return [...host.querySelectorAll("button")].find((node) => node.textContent?.includes(text)) as HTMLElement;
}

test("documents page hosts a docs/briefs switcher with the brief list behind 简报历史", async () => {
  const { host, cleanup } = await renderAt("#/documents");
  cleanups.push(cleanup);
  // 胶囊在顶栏 Subheader 同一行（资料类型），激活态由 URL 查询驱动。
  const group = host.querySelector("[aria-label='资料类型']")!;
  const current = () => [...group.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("aria-current")]);
  // 默认「全部资料」态；简报历史收在切换器后面。
  expect(current()).toEqual([["全部资料", "page"], ["简报历史", null]]);
  expect(host.querySelector("[aria-label='简报历史']")).toBeNull();
  await switchToBriefs(host);
  expect(current()).toEqual([["全部资料", null], ["简报历史", "page"]]);
  expect(host.querySelector("[aria-label='简报历史']")).toBeTruthy();
  expect(host.textContent).toContain("工作站需求整理");
});

test("opening the embedded detail hides the pill bar; back restores it with the list state", async () => {
  const { host, cleanup } = await renderAt("#/documents");
  cleanups.push(cleanup);
  await switchToBriefs(host);
  await type(host, "input[aria-label='搜索简报']", "工作站");
  await act(async () => (host.querySelector("a.brief-card") as HTMLElement).click());
  await act(async () => { await Promise.resolve(); });
  // 嵌入详情打开：顶栏分段条隐藏。
  expect(host.querySelector("[aria-label='资料类型']")).toBeNull();
  expect(host.querySelector("[aria-label='简报详情']")).toBeTruthy();
  await act(async () => buttonWithText(host, "返回列表").click());
  await act(async () => { await Promise.resolve(); });
  // 返回后分段条恢复，搜索词保留。
  expect(host.querySelector("[aria-label='资料类型']")).toBeTruthy();
  expect((host.querySelector("input[aria-label='搜索简报']") as HTMLInputElement).value).toBe("工作站");
});

test("documents draft state survives switching to brief history and back", async () => {
  window.location.hash = "#/documents";
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url === "/api/briefs") return Response.json({ items: [run] });
    if (url === "/api/documents") return Response.json({ items: [{ id: "d1", relative_path: "notes/a.md", tags: [], available: true, folder_id: null }] });
    if (url === "/api/sources") return Response.json({ items: [{ name: "notes/a.md", format: "md", size: 128 }] });
    if (url === "/api/document-folders") return Response.json({ items: [{ id: "root", parent_id: null, name: "未分类", document_count: 1 }] });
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
    // 资料页做出「草稿」动作：搜索 + 勾选一份资料。
    const input = host.querySelector<HTMLInputElement>("input[aria-label='搜索文件名']")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "a.md");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => (host.querySelector("[role='checkbox']") as HTMLElement).click());
    await act(async () => { await Promise.resolve(); });
    expect(host.textContent).toContain("本轮选材 1 / 4");
    // 切到简报历史再切回：资料布局是隐藏而非卸载，草稿原样保留。
    await switchToBriefs(host);
    expect(host.textContent).toContain("工作站需求整理");
    await act(async () => {
      const group = host.querySelector("[aria-label='资料类型']")!;
      const link = [...group.querySelectorAll("a")].find((node) => node.textContent === "全部资料") as HTMLElement;
      const oldURL = location.href;
      link.click();
      window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: location.href }));
    });
    await act(async () => { await Promise.resolve(); });
    expect((host.querySelector("input[aria-label='搜索文件名']") as HTMLInputElement).value).toBe("a.md");
    expect(host.textContent).toContain("本轮选材 1 / 4");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("brief list renders full-width cards with title, summary, status, time and source count", async () => {
  const { host, cleanup } = await renderAt("#/documents");
  cleanups.push(cleanup);
  await switchToBriefs(host);
  // 列表视图带标题与深色新建入口。
  expect(host.textContent).toContain("简报与总结");
  const newLink = [...host.querySelectorAll("a")].find((node) => node.textContent?.includes("新建简报")) as HTMLAnchorElement;
  expect(newLink?.getAttribute("href")).toBe("#/briefs/new");
  // 整卡是一个链接：鼠标与键盘（Enter）都能打开详情。
  const card = host.querySelector("a.brief-card") as HTMLAnchorElement;
  expect(card?.getAttribute("href")).toBe("#/briefs/brief-1");
  expect(card?.textContent).toContain("工作站需求整理");
  expect(card?.textContent).toContain("已完成");
  expect(card?.textContent).toContain("1 份来源");
  // 简报历史独占全宽，不再处于两列布局网格里。
  expect(card.closest(".library-layout")).toBeNull();
});

test("brief history on documents opens the full-width detail with toolbar, 正文 and 来源", async () => {
  const { host, cleanup } = await renderAt("#/documents");
  cleanups.push(cleanup);
  await switchToBriefs(host);
  const card = host.querySelector("a.brief-card") as HTMLElement;
  expect(card).toBeTruthy();
  await act(async () => card.click());
  await act(async () => { await Promise.resolve(); });
  // 详情只显示全宽阅读区，列表视图卸载。
  expect(host.querySelector("[aria-label='简报详情']")).toBeTruthy();
  expect(host.querySelector("[aria-label='简报历史']")).toBeNull();
  expect(host.querySelector("[aria-label='简报详情']")!.textContent).toContain("首版工作流");
  // 详情双列：右列是独立来源卡，含来源数量，来源按钮可被正文引用定位。
  const sources = host.querySelector("[aria-label='引用来源明细']")!;
  expect(sources.classList.contains("brief-sources")).toBe(true);
  expect(host.querySelector(".brief-detail-columns")).toBeTruthy();
  expect(sources.querySelector(".brief-sources-count")?.textContent).toContain("1 份");
  expect(sources.querySelector("#brief-source-S1")).toBeTruthy();
  expect(sources.textContent).toContain("打开文档资料");
  // 桌面同样可用的返回列表与工具条。
  expect(buttonWithText(host, "返回列表")).toBeTruthy();
  expect(buttonWithText(host, "复制简报")).toBeTruthy();
  expect(buttonWithText(host, "带入 AI 助手")).toBeTruthy();
  expect(buttonWithText(host, "下载 Markdown")).toBeTruthy();
});

test("back from detail keeps search text and status filter", async () => {
  const { host, cleanup } = await renderAt("#/documents");
  cleanups.push(cleanup);
  await switchToBriefs(host);
  await type(host, "input[aria-label='搜索简报']", "工作站");
  await act(async () => buttonWithText(host, "已完成").click());
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelector("a.brief-card")).toBeTruthy();
  // 打开详情再返回。
  await act(async () => (host.querySelector("a.brief-card") as HTMLElement).click());
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelector("[aria-label='简报详情']")).toBeTruthy();
  await act(async () => buttonWithText(host, "返回列表").click());
  await act(async () => { await Promise.resolve(); });
  // 搜索词与筛选状态原样保留。
  expect(host.querySelector("[aria-label='简报历史']")).toBeTruthy();
  expect((host.querySelector("input[aria-label='搜索简报']") as HTMLInputElement).value).toBe("工作站");
  expect(buttonWithText(host, "已完成").getAttribute("aria-pressed")).toBe("true");
  expect(host.querySelector("a.brief-card")).toBeTruthy();
});

test("changing the filter to 生成中 empties the list with a recoverable state", async () => {
  const { host, cleanup } = await renderAt("#/documents");
  cleanups.push(cleanup);
  await switchToBriefs(host);
  await act(async () => buttonWithText(host, "生成中").click());
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelector("a.brief-card")).toBeNull();
  expect(host.textContent).toContain("没有符合条件的简报。");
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

test("/briefs/:id detail still renders 正文, download and a desktop back button", async () => {
  const { host, cleanup } = await renderAt("#/briefs/brief-1");
  cleanups.push(cleanup);
  await act(async () => { await Promise.resolve(); });
  expect(host.querySelector("[aria-label='简报详情']")).toBeTruthy();
  expect(host.textContent).toContain("首版工作流");
  expect(buttonWithText(host, "返回列表")).toBeTruthy();
  expect(buttonWithText(host, "下载 Markdown")).toBeTruthy();
});

test("deep-linked detail returns to the merged brief list via 返回列表", async () => {
  const { host, cleanup } = await renderAt("#/briefs/brief-1");
  cleanups.push(cleanup);
  await act(async () => { await Promise.resolve(); });
  const oldURL = location.href;
  await act(async () => {
    buttonWithText(host, "返回列表").click();
    window.dispatchEvent(new HashChangeEvent("hashchange", { oldURL, newURL: location.href }));
  });
  await act(async () => { await Promise.resolve(); });
  // /briefs 列表已并入资料页的简报历史：返回后落到该页签。
  expect(window.location.hash).toBe("#/documents?tab=briefs");
  expect(host.querySelector("[aria-label='简报历史']")).toBeTruthy();
  expect(host.textContent).toContain("工作站需求整理");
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
    await act(async () => (host.querySelector("a.brief-card") as HTMLElement).click());
    await act(async () => { await Promise.resolve(); });
    expect(host.querySelector("[role='alert']")?.textContent).toContain("无法读取简报");
    expect(buttonWithText(host, "重试")).toBeTruthy();
    expect(buttonWithText(host, "返回列表")).toBeTruthy();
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
    const download = buttonWithText(host, "下载 Markdown");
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
    expect(buttonWithText(host, "开始生成")).toBeTruthy();
    // 新建视图同样提供返回列表。
    expect(buttonWithText(host, "返回列表")).toBeTruthy();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
