import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { Dialog } from "@/components/ui/dialog";
import type { Note, NoteSummary } from "./api";
import { createNotesFlow, type NotesView } from "./notesFlow";
import { DeleteNoteConfirm, NotesList, NotesPage, NotesPageView, type NotesActions } from "./NotesPage";

// SSR 不跑 useEffect：预览零请求只能靠「控制器是否被构建」证明。
vi.mock("./notesFlow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./notesFlow")>();
  return { ...actual, createNotesFlow: vi.fn(actual.createNotesFlow) };
});
const createFlow = vi.mocked(createNotesFlow);
beforeEach(() => createFlow.mockClear());

const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const item = (id: string, overrides: Partial<NoteSummary> = {}): NoteSummary =>
  ({ id, title: `标题${id}`, excerpt: `摘要${id}`, updated_at: ago(30), ...overrides });
const reading: Note = {
  id: "n1", title: "计划", body: "# 计划\n\n<script>alert(1)</script>\n\n![远图](https://example.com/a.png)",
  created_at: ago(60), updated_at: ago(30),
};
const base: NotesView = {
  query: "", items: [], nextOffset: null, loading: false, loadingMore: false,
  readingBusy: false, dirty: false, saving: false, confirmClose: false, deleting: false,
};
const view = (overrides: Partial<NotesView> = {}): NotesView => ({ ...base, ...overrides });
const actions = (): NotesActions => ({
  load: vi.fn(), search: vi.fn(), loadMore: vi.fn(), open: vi.fn(), closeReader: vi.fn(),
  edit: vi.fn(), remove: vi.fn(), confirmDelete: vi.fn(), cancelDelete: vi.fn(),
  change: vi.fn(), save: vi.fn(), requestClose: vi.fn(), discard: vi.fn(), resume: vi.fn(),
});
const html = (element: React.ReactElement) => renderToStaticMarkup(element);
// Dialog 内容需要 Root 上下文；Root 在 SSR 中内联渲染 children（Portal 不渲染）。
const withinDialog = (element: React.ReactElement) => renderToStaticMarkup(<Dialog open>{element}</Dialog>);

test("summaries show title-or-excerpt, relative time and per-note actions", () => {
  const markup = html(
    <NotesList items={[item("n1"), item("n2", { title: null, excerpt: "正文首行作为摘要" })]}
      onOpen={actions().open} onEdit={actions().edit} onDelete={actions().remove} />,
  );
  expect(markup).toContain("标题n1");
  expect(markup).toContain("正文首行作为摘要");
  expect(markup).toContain("30 分钟前");
  expect(markup).toContain('aria-label="编辑随记：标题n1"');
  expect(markup).toContain('aria-label="删除随记：正文首行作为摘要"');
  expect(markup).not.toContain("加载更多");
});

test("加载更多 renders only with a next page and locks while loading", () => {
  const withMore = html(<NotesPageView view={view({ items: [item("n1")], nextOffset: 30 })} actions={actions()} />);
  expect(withMore).toContain("加载更多");
  const loading = html(<NotesPageView view={view({ items: [item("n1")], nextOffset: 30, loadingMore: true })} actions={actions()} />);
  expect(loading).toMatch(/<button[^>]*\bdisabled="[^"]*"[^>]*>正在加载…<\/button>/);
  const exhausted = html(<NotesPageView view={view({ items: [item("n1")] })} actions={actions()} />);
  expect(exhausted).not.toContain("加载更多");
});

test("empty and no-match states use the fixed copy", () => {
  expect(html(<NotesPageView view={view()} actions={actions()} />)).toContain("还没有随记，点击新建开始记录。");
  expect(html(<NotesPageView view={view({ query: "无匹配" })} actions={actions()} />)).toContain("没有匹配的随记。");
});

test("loading shows a status; failure shows an alert with 重试", () => {
  expect(html(<NotesPageView view={view({ loading: true })} actions={actions()} />)).toMatch(/role="status"[^>]*>正在读取随记…/);
  const failed = html(<NotesPageView view={view({ error: "连接失败" })} actions={actions()} />);
  expect(failed).toMatch(/role="alert"/);
  expect(failed).toContain("重试");
});

test("the reader renders safe markdown: raw HTML dropped, remote images as alt text", () => {
  const markup = html(<NotesPageView view={view({ reading, readingId: "n1" })} actions={actions()} />);
  expect(markup).toMatch(/<h1[^>]*>计划<\/h1>/);
  expect(markup).not.toContain("<script");
  expect(markup).not.toContain("alert(1)");
  expect(markup).not.toContain("<img");
  expect(markup).toContain("[图片：远图]");
  expect(markup).toContain("返回列表");
});

test("reader busy and failure states are announced; retry reuses the kept id", () => {
  expect(html(<NotesPageView view={view({ readingBusy: true })} actions={actions()} />)).toContain("正在读取随记…");
  const failed = html(<NotesPageView view={view({ readingError: "找不到该随记。", readingId: "n1" })} actions={actions()} />);
  expect(failed).toMatch(/role="alert"/);
  expect(failed).toContain("重试");
});

test("delete confirm names the note by title or excerpt", () => {
  const titled = withinDialog(<DeleteNoteConfirm view={view({ pendingDelete: item("n1") })} actions={actions()} />);
  expect(titled).toContain("删除随记？");
  expect(titled).toContain("将删除「标题n1」，删除后无法恢复。");
  const untitled = withinDialog(<DeleteNoteConfirm view={view({ pendingDelete: item("n2", { title: null, excerpt: "首行摘要" }) })} actions={actions()} />);
  expect(untitled).toContain("将删除「首行摘要」，删除后无法恢复。");
  const failing = withinDialog(<DeleteNoteConfirm view={view({ pendingDelete: item("n1"), deleteError: "删除失败。" })} actions={actions()} />);
  expect(failing).toMatch(/role="alert"/);
  const deleting = withinDialog(<DeleteNoteConfirm view={view({ pendingDelete: item("n1"), deleting: true })} actions={actions()} />);
  expect(deleting).toContain("删除中…");
});

test("main panels carry the shared subpage language: panel classes, field input, focus and 690px rules", () => {
  const markup = html(<NotesPageView view={view({ items: [item("n1")] })} actions={actions()} />);
  expect(markup).toMatch(/class="[^"]*\bprompt-filter\b/);
  expect(markup).toMatch(/class="[^"]*\bprompt-panel\b[^"]*\bprompt-card\b/);
  expect(markup).toMatch(/<input[^>]*class="[^"]*\bfield\b/);
  // 断点：双栏只在 lg 展开（列各自 min-w-0），文档页并排在 ≤940px 收成单列。
  expect(markup).toMatch(/class="[^"]*\bmin-w-0\b[^"]*\blg:col-span-7\b/);
  // CSS 审查：面板语言（圆角 surface / field / 焦点轮廓）与 690px 输入字号随类名落在 index.css。
  const css = readFileSync(new URL("../../../src/index.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.notes-surface \.prompt-card[\s\S]{0,120}?border-radius: 20px/);
  // 焦点轮廓规则必须带 .work-shell 前缀并镜像 :not() 形状，特异性 (0,4,1) 才能压过前面 (0,3,1) 的 :focus 规则（否则是死 CSS）。
  expect(css).toMatch(
    /\.work-shell :is\(\.notes-surface, \.settings-surface\) :is\(input:not\(\[type="checkbox"\], \[type="radio"\], \[type="range"\]\), textarea\):focus-visible[\s\S]{0,80}{[^}]*outline: 2px solid var\(--ring\)/,
  );
  expect(css).toMatch(/@media \(forced-colors: active\)[^{]*{[^}]*\.work-shell :is\(\.notes-surface, \.settings-surface\)[^}]*Highlight/);
  expect(css).toMatch(/@media \(max-width: 690px\)[^{]*{[^}]*?\.notes-surface :is\(input, textarea, \.field\)[^}]*?font-size: 16px/);
  expect(css).toMatch(/@media \(max-width: 940px\)[^{]*{[^}]*\.library-layout \{ grid-template-columns: minmax\(0, 1fr\)/);
});

test("preview: example notes render with disabled mutations, zero construction, zero fetch", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  try {
    const markup = html(<NotesPage preview />);
    expect(createFlow).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(markup).toContain("工作站验收清单");
    expect(markup).toContain("随记标题可以留空");
    expect(markup).toContain('aria-label="编辑随记：工作站验收清单"');
    expect(markup).toMatch(/<button[^>]*\bdisabled="[^"]*"[^>]*>[\s\S]*?新建随记<\/button>/);
  } finally {
    fetchSpy.mockRestore();
  }
});
