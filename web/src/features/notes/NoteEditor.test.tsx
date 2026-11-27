import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { Dialog } from "@/components/ui/dialog";
import { NoteEditor, NoteEditorConfirm, NoteEditorFields, type NoteEditorActions } from "./NoteEditor";
import type { NotesView } from "./notesFlow";

const actions = (): NoteEditorActions => ({
  change: vi.fn(), save: vi.fn(), requestClose: vi.fn(), discard: vi.fn(), resume: vi.fn(),
});
const base: NotesView = {
  query: "", items: [], nextOffset: null, loading: false, loadingMore: false,
  readingBusy: false, dirty: false, saving: false, confirmClose: false, deleting: false,
};
const view = (overrides: Partial<NotesView> = {}): NotesView => ({
  ...base, draft: { title: "", body: "" }, ...overrides,
});
const text = (html: string) => html.replace(/<svg.*?<\/svg>/gs, "");
// 没有 disabled 的按钮才是可点的。
// Dialog 内容需要 Root 上下文；Root 在 SSR 中内联渲染 children（Portal 不渲染）。
const withinDialog = (element: React.ReactElement) => renderToStaticMarkup(<Dialog open>{element}</Dialog>);
const enabledButtons = (html: string) => [...text(html).matchAll(/<button(?![^>]*\bdisabled=")[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);

// SSR 渲染不出 Dialog Portal：静态断言针对导出的弹窗内容组件（fields / confirm）。

test("the editor labels both fields, caps their lengths and marks only the body required", () => {
  const html = withinDialog(<NoteEditorFields view={view()} actions={actions()} />);
  expect(html).toContain("新建随记");
  expect(html).toContain("标题可选，写好正文即可保存。");
  expect(html).toMatch(/标题（可选）<input[^>]*\bmaxLength="120"/);
  expect(html).not.toMatch(/<input[^>]*\baria-required/);
  expect(html).toMatch(/正文<textarea[^>]*\bmaxLength="20000"/);
  expect(html).toMatch(/<textarea[^>]*\baria-required="true"/);
  // 校验只由控制器做：浏览器原生气泡与原生 required 都不要。
  expect(html).toMatch(/<form[^>]*\bnoValidate=""/);
  // 干净草稿直接关：只有保存/关闭两个可点按钮。
  expect(enabledButtons(html)).toEqual(["关闭", "保存"]);
});

test("editing an existing note retitles the dialog", () => {
  const html = withinDialog(<NoteEditorFields view={view({ draft: { id: "n1", title: "旧", body: "文" } })} actions={actions()} />);
  expect(html).toContain("编辑随记");
  expect(html).toContain('value="旧"');
});

test("a server error is announced and inputs stay; saving locks every button", () => {
  const failing = withinDialog(<NoteEditorFields view={view({ draftError: "正文过长。", draft: { title: "草稿", body: "保留" } })} actions={actions()} />);
  expect(failing).toMatch(/role="alert"/);
  expect(failing).toContain("正文过长。");
  expect(failing).toContain('value="草稿"');
  expect(enabledButtons(failing)).toEqual(["关闭", "保存"]);
  const saving = withinDialog(<NoteEditorFields view={view({ saving: true, draft: { title: "草稿", body: "保留" } })} actions={actions()} />);
  expect(saving).toContain("保存中…");
  expect(enabledButtons(saving)).toEqual([]);
});

test("a dirty close asks 丢弃未保存的内容？ with 继续编辑 keeping the draft", () => {
  const html = withinDialog(<NoteEditorConfirm actions={actions()} />);
  expect(html).toContain("丢弃未保存的内容？");
  expect(html).toContain("关闭后，未保存的修改将丢失。");
  expect(enabledButtons(html)).toEqual(["继续编辑", "丢弃"]);
});

test("preview keeps the entry open but saving disabled; the dialog renders nothing without a draft", () => {
  const preview = withinDialog(<NoteEditorFields view={view()} actions={actions()} preview />);
  expect(preview).toContain("新建随记");
  expect(enabledButtons(preview)).toEqual(["关闭"]);
  expect(renderToStaticMarkup(<NoteEditor view={base} actions={actions()} />)).toBe("");
});
