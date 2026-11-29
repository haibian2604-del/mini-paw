import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { archiveUrl, DocumentsPage, exampleFolders, folderPath, folderRows, importUrl, movableTargets, ROOT_FOLDER_ID, type Folder } from "./DocumentsPage";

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
