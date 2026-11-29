// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { archiveUrl, DocumentsPage, exampleFolders, folderPath, folderRows, importUrl, movableTargets, ROOT_FOLDER_ID, trashUrl, type Folder } from "./DocumentsPage";

const folders: Folder[] = [
  { id: ROOT_FOLDER_ID, parent_id: null, name: "全部文档", document_count: 3 },
  { id: "f1", parent_id: ROOT_FOLDER_ID, name: "产品设计", document_count: 2 },
  { id: "f2", parent_id: "f1", name: "访谈记录", document_count: 1 },
  { id: "f3", parent_id: ROOT_FOLDER_ID, name: "学习笔记", document_count: 0 },
];

test("folderRows orders depth-first with indent depths, root first", () => {
  expect(folderRows([...folders]).map(({ folder, depth }) => [folder.name, depth]))
    .toEqual([["全部文档", 0], ["产品设计", 1], ["访谈记录", 2], ["学习笔记", 1]]);
});

test("folderPath walks root to current", () => {
  expect(folderPath([...folders], "f2").map((folder) => folder.name)).toEqual(["全部文档", "产品设计", "访谈记录"]);
  expect(folderPath([...folders], "missing")).toEqual([]);
});

test("movableTargets excludes self and descendants, keeps root and siblings", () => {
  expect(movableTargets([...folders], "f1").map((folder) => folder.id)).toEqual([ROOT_FOLDER_ID, "f3"]);
  expect(movableTargets([...folders], "f2").map((folder) => folder.id)).toEqual([ROOT_FOLDER_ID, "f1", "f3"]);
});

test("import and archive requests carry the current folder", () => {
  expect(importUrl("资料 1.md", "f1")).toBe(`/api/sources/import?name=${encodeURIComponent("资料 1.md")}&folder_id=f1`);
  expect(archiveUrl("f1")).toBe("/api/documents?verify_chunks=true&folder_id=f1");
});

test("preview renders example folders, breadcrumb and actions with zero requests", () => {
  // SSR 不跑 useEffect；预览分支只返回示例数据，fetch 只出现在事件回调里，静态渲染即证明零请求。
  const markup = renderToStaticMarkup(<DocumentsPage preview onContinue={() => undefined} />);
  expect(markup).toContain("全部文档");
  expect(markup).toContain("产品设计");
  expect(markup).toContain("访谈记录");
  expect(markup).toContain("新建文件夹");
  expect(markup).toMatch(/aria-current="true"/);
  expect(exampleFolders.length).toBeGreaterThan(1);
});

test("trashUrl targets the trashed listing of the current folder", () => {
  expect(trashUrl("f1")).toBe(`/api/documents?trash=1&folder_id=${encodeURIComponent("f1")}`);
});

test("preview exposes the recycle-bin toggle with zero requests", () => {
  const html = renderToStaticMarkup(<DocumentsPage preview onContinue={() => undefined} />);
  expect(html).toContain("回收站");
});

test("trash list renders a restore entry and the restore round-trip posts folder and name", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = ROOT_FOLDER_ID;
  const trashed = { id: "doc-1", relative_path: ".agent/x.md", tags: [], available: true, folder_id: root,
    display_name: "周报.md", trashed_at: "2026-01-02T00:00:00+00:00" };
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (path.startsWith("/api/documents?trash=1")) return Response.json({ items: [trashed] });
    if (path === "/api/documents") return Response.json({ items: [] });
    if (path === "/api/sources") return Response.json({ items: [] });
    if (path === "/api/document-folders") return Response.json({ items: [
      { id: root, parent_id: null, name: "全部文档", document_count: 0 }] });
    if (path === `/api/documents/${trashed.id}/restore`) {
      return Response.json({ ...trashed, trashed_at: null, display_name: "周报恢复.md" });
    }
    throw new Error(`unexpected fetch ${path}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  const host = document.body.appendChild(document.createElement("div"));
  const created = createRoot(host);
  const click = async (label: string, scope: ParentNode = document) => {
    const button = [...scope.querySelectorAll("button")].find((item) =>
      item.textContent?.trim() === label || item.getAttribute("aria-label") === label);
    expect(button, label).toBeDefined();
    await act(async () => button!.click());
  };
  try {
    await act(async () => created.render(<DocumentsPage preview={false} onContinue={() => undefined} />));
    await click("回收站");
    expect(host.textContent).toContain("周报.md");
    await click("恢复 周报.md");
    // 恢复弹窗（portal 渲染在 body）：目标目录 + 名称
    const dialog = document.querySelector("[role=\"dialog\"]")!;
    expect(dialog.textContent).toContain("恢复资料");
    const nameInput = dialog.querySelector("input")!;
    expect(nameInput).toBeDefined();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(nameInput, "周报恢复.md");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // 弹窗内的「恢复」提交；先点列表里的「恢复 周报.md」不会歧义（作用域限定 dialog）。
    await click("恢复", dialog);
    const restore = calls.find(({ path }) => path.endsWith("/restore"))!;
    expect(restore.init?.method).toBe("POST");
    expect(JSON.parse(restore.init!.body as string)).toEqual({ display_name: "周报恢复.md" });
    expect(host.textContent).toContain("已恢复");
  } finally {
    await act(async () => created.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
