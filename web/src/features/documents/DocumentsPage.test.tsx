// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { ALL_FOLDER_ID, archiveUrl, DocumentsPage, exampleFolders, folderRows, importUrl, ROOT_FOLDER_ID, trashUrl, uploadFolderId, type Folder } from "./DocumentsPage";

const folders: Folder[] = [
  { id: ROOT_FOLDER_ID, parent_id: null, name: "未分类", document_count: 3 },
  { id: "f1", parent_id: ROOT_FOLDER_ID, name: "产品设计", document_count: 2 },
  { id: "f2", parent_id: ROOT_FOLDER_ID, name: "学习笔记", document_count: 1 },
];

test("folderRows lists the root first, then named folders flat at depth 0", () => {
  expect(folderRows([...folders]).map(({ folder, depth }) => [folder.name, depth]))
    .toEqual([["未分类", 0], ["产品设计", 0], ["学习笔记", 0]]);
});

test("example folders are flat: every named folder sits directly under the root", () => {
  for (const folder of exampleFolders) {
    expect(folder.parent_id === null || folder.parent_id === ROOT_FOLDER_ID, folder.id).toBe(true);
  }
});

test("aggregate view maps to the root folder for writes, other views keep their id", () => {
  expect(uploadFolderId(ALL_FOLDER_ID)).toBe(ROOT_FOLDER_ID);
  expect(uploadFolderId(ROOT_FOLDER_ID)).toBe(ROOT_FOLDER_ID);
  expect(uploadFolderId("f1")).toBe("f1");
  expect(importUrl("资料 1.md", "f1")).toBe(`/api/sources/import?name=${encodeURIComponent("资料 1.md")}&folder_id=f1`);
  expect(archiveUrl("f1")).toBe("/api/documents?verify_chunks=true&folder_id=f1");
});

test("trashUrl targets the trashed listing of the current folder, aggregate uses all", () => {
  expect(trashUrl("f1")).toBe(`/api/documents?trash=1&folder_id=${encodeURIComponent("f1")}`);
  expect(trashUrl(ALL_FOLDER_ID)).toBe(`/api/documents?trash=1&folder_id=${encodeURIComponent("all")}`);
});

test("preview renders flat example folders, fixed entries and the selection drawer trigger with zero requests", () => {
  // SSR 不跑 useEffect；预览分支只返回示例数据，fetch 只出现在事件回调里，静态渲染即证明零请求。
  const markup = renderToStaticMarkup(<DocumentsPage preview onContinue={() => undefined} />);
  expect(markup).toContain("全部资料");
  expect(markup).toContain("未分类");
  expect(markup).toContain("产品设计");
  expect(markup).toContain("访谈记录");
  expect(markup).toContain("新建文件夹");
  expect(markup).toContain("本轮选材");
  expect(markup).toContain("资料状态");
  expect(markup).toContain("待归档新文件");
});

const rootId = ROOT_FOLDER_ID;
const tree: Folder[] = [
  { id: rootId, parent_id: null, name: "未分类", document_count: 2 },
  { id: "f1", parent_id: rootId, name: "产品设计", document_count: 2 },
  { id: "f2", parent_id: rootId, name: "学习笔记", document_count: 1 },
];
const docs = [
  { id: "d1", relative_path: "notes/root-a.md", tags: [], available: true, folder_id: null, display_name: "根资料.md" },
  { id: "d2", relative_path: "notes/product-b.md", tags: [], available: true, folder_id: "f1", display_name: "产品笔记.md" },
  { id: "d3", relative_path: "notes/weekly.md", tags: [], available: true, folder_id: "f2", display_name: "周报.md" },
  { id: "d4", relative_path: "notes/weekly-copy.md", tags: [], available: true, folder_id: "f1", display_name: "周报.md" },
];
const chunk = { index: 1, characters: 4, text: "片段内容" };

function mockFetch(calls: Array<{ path: string; init?: RequestInit }>, overrides: Record<string, () => Response | Promise<Response>> = {}) {
  return vi.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    const override = overrides[path];
    if (override) return override();
    if (path.startsWith("/api/documents?trash=1")) return Response.json({ items: [] });
    if (path === "/api/documents") return Response.json({ items: docs });
    if (path === "/api/sources") return Response.json({
      items: [...docs.map(({ relative_path }) => ({ name: relative_path, format: "md" as const, size: 128 })), { name: "新上传.md", format: "md" as const, size: 128 }],
    });
    if (path === "/api/document-folders") return Response.json({ items: tree });
    if (/^\/api\/documents\/[^/]+\/chunks$/.test(path)) return Response.json({ items: [chunk], truncated: false });
    if (/^\/api\/documents\/[^/]+$/.test(path) && init?.method === "PATCH") {
      return Response.json({ error: { code: "display_name_conflict", message: "目标文件夹已有同名资料。" } }, { status: 409 });
    }
    throw new Error(`unexpected fetch ${path}`);
  });
}

async function setup(overrides: Record<string, () => Response | Promise<Response>> = {}) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  vi.stubGlobal("fetch", mockFetch(calls, overrides));
  const host = document.body.appendChild(document.createElement("div"));
  const created = createRoot(host);
  const rendered = <DocumentsPage preview={false} onContinue={() => undefined} />;
  await act(async () => created.render(rendered));
  // 等首轮扫描完成。
  await act(async () => {});
  const click = async (label: string, scope: ParentNode = document) => {
    // 目录按钮的可读名称带计数（如「未分类 2」），按精确文本或「标签 + 计数」前缀匹配。
    const button = [...scope.querySelectorAll<HTMLElement>("button, [role=\"checkbox\"]")].find((item) => {
      const text = item.textContent?.trim();
      return text === label || item.getAttribute("aria-label") === label || (!!text && text.startsWith(`${label} `));
    });
    expect(button, label).toBeDefined();
    await act(async () => button!.click());
    await act(async () => {});
  };
  const changeSelect = async (label: string, value: string, scope: ParentNode = document) => {
    const select = [...scope.querySelectorAll("select")].find((item) => item.getAttribute("aria-label") === label);
    expect(select, label).toBeDefined();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
      setter.call(select!, value);
      select!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {});
  };
  const upload = async (name: string) => {
    const input = host.querySelector<HTMLInputElement>("input[type=\"file\"]")!;
    expect(input).toBeDefined();
    await act(async () => {
      Object.defineProperty(input, "files", { value: [new File(["# hi"], name, { type: "text/markdown" })], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {});
  };
  return {
    calls, host, click, changeSelect, upload,
    cleanup: async () => {
      await act(async () => created.unmount());
      host.remove();
      vi.unstubAllGlobals();
    },
  };
}

test("aggregate, uncategorized and named folders show their own entries and counts", async () => {
  const { host, click, cleanup } = await setup();
  try {
    // 聚合视图：全部资料（4 份已归档 + 1 份未归档），未分类只显示根目录资料和未归档文件。
    expect(host.textContent).toContain("全部资料 5");
    expect(host.textContent).toContain("未分类 2");
    expect(host.textContent).toContain("根资料.md");
    expect(host.textContent).toContain("产品笔记.md");
    expect(host.textContent).toContain("新上传.md");
    await click("未分类");
    expect(host.textContent).toContain("根资料.md");
    expect(host.textContent).toContain("新上传.md");
    expect(host.textContent).not.toContain("产品笔记.md");
    await click("产品设计");
    expect(host.textContent).toContain("产品笔记.md");
    expect(host.textContent).toContain("周报.md");
    expect(host.textContent).not.toContain("根资料.md");
    expect(host.textContent).not.toContain("新上传.md");
  } finally { await cleanup(); }
});

test("sidebar regression: status entries stay library-wide, folders never duplicate the all view, trash round-trips", async () => {
  const { host, click, cleanup } = await setup();
  try {
    // 状态入口进入全库相应状态：已归档只显示已归档且本机可用的资料。
    await click("已归档 · 可引用");
    expect(host.textContent).toContain("产品笔记.md");
    expect(host.textContent).not.toContain("新上传.md");
    // 点文件夹退出状态筛选，文件夹计数与结果一致。
    await click("学习笔记");
    expect(host.querySelector('section[aria-label="统一资料库"] h3')!.textContent).toContain("学习笔记 1");
    expect(host.textContent).toContain("周报.md");
    expect(host.textContent).not.toContain("产品笔记.md");
    // 桌面文件夹区不再重复全部资料：侧栏只保留资料状态里的一个全库入口。
    const sidebar = host.querySelector('aside[aria-label="文件夹"]')!;
    expect([...sidebar.querySelectorAll("button")].filter((item) => item.textContent?.includes("全部资料"))).toHaveLength(1);
    expect([...sidebar.querySelectorAll("li > button")].some((item) => item.textContent?.includes("全部资料"))).toBe(false);
    // 回收站入口查询全库回收记录，全部资料可从回收站返回全库。
    await click("回收站");
    expect(host.textContent).toContain("回收站是空的");
    await click("全部资料");
    expect(host.textContent).toContain("根资料.md");
    expect(host.textContent).toContain("新上传.md");
    // 新建文件夹是图标按钮，可访问名称来自 title 与 aria-label。
    const createButton = [...sidebar.querySelectorAll("button")].find((item) => item.getAttribute("aria-label") === "新建文件夹");
    expect(createButton).toBeDefined();
    expect(createButton!.getAttribute("title")).toBe("新建文件夹");
  } finally { await cleanup(); }
});

test("uploads land in the current folder, aggregate uploads fall into uncategorized", async () => {
  const { calls, host, click, upload, cleanup } = await setup({
    "/api/sources/import?name=新笔记.md&folder_id=f1": () => Response.json({ id: "n1", relative_path: "notes/new.md", tags: [], available: true, folder_id: "f1" }),
    [`/api/sources/import?name=${encodeURIComponent("新笔记.md")}&folder_id=${rootId}`]: () => Response.json({ id: "n2", relative_path: "notes/new2.md", tags: [], available: true, folder_id: null }),
  });
  try {
    await upload("新笔记.md");
    expect(calls.some(({ path }) => path === `/api/sources/import?name=${encodeURIComponent("新笔记.md")}&folder_id=${rootId}`)).toBe(true);
    await click("产品设计");
    await upload("新笔记.md");
    expect(calls.some(({ path }) => path === `/api/sources/import?name=${encodeURIComponent("新笔记.md")}&folder_id=f1`)).toBe(true);
  } finally { await cleanup(); }
});

test("a 409 move conflict keeps the row, the selection and shows the error", async () => {
  const { calls, host, click, changeSelect, cleanup } = await setup();
  try {
    await click("选取 notes/product-b.md");
    expect(host.textContent).toContain("本轮选材 1 / 4");
    await changeSelect("移动 notes/product-b.md", "f2");
    const patch = calls.find(({ init }) => init?.method === "PATCH")!;
    expect(patch.init?.method).toBe("PATCH");
    expect(JSON.parse(patch.init!.body as string)).toEqual({ folder_id: "f2" });
    // 409 后：错误提示、行仍在、勾选仍保留。
    const alert = host.querySelector("[role=\"alert\"]")!;
    expect(alert.textContent).toContain("目标文件夹已有同名资料");
    expect(host.textContent).toContain("产品笔记.md");
    expect(host.textContent).toContain("本轮选材 1 / 4");
    const checkbox = [...host.querySelectorAll("[role=\"checkbox\"]")]
      .find((item) => item.getAttribute("aria-label") === "选取 notes/product-b.md")!;
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
  } finally { await cleanup(); }
});

test("move targets exclude the aggregate view and moving to uncategorized sends the root id", async () => {
  const { calls, changeSelect, cleanup } = await setup({
    "/api/documents/d2": () => Response.json({ id: "d2", relative_path: "notes/product-b.md", tags: [], available: true, folder_id: null, display_name: "产品笔记.md" }),
  });
  try {
    const select = [...document.querySelectorAll("select")].find((item) => item.getAttribute("aria-label") === "移动 notes/product-b.md")!;
    expect(select).toBeDefined();
    const values = [...select!.querySelectorAll("option")].map((option) => option.value);
    // 聚合视图只是筛选值，不是目录；写接口只能收到根 ID 或真实文件夹 ID。
    expect(values).not.toContain("all");
    expect(values).toContain(ROOT_FOLDER_ID);
    await changeSelect("移动 notes/product-b.md", ROOT_FOLDER_ID);
    const patch = calls.find(({ init }) => init?.method === "PATCH")!;
    expect(JSON.parse(patch.init!.body as string)).toEqual({ folder_id: ROOT_FOLDER_ID });
  } finally { await cleanup(); }
});

test("restore round-trip sends display_name, adding folder_id only when the target differs", async () => {
  const trashed = { id: "doc-1", relative_path: ".agent/x.md", tags: [], available: true, folder_id: null, display_name: "周报.md", trashed_at: "2026-01-02T00:00:00+00:00" };
  const { host, calls, click, changeSelect, cleanup } = await setup({
    "/api/documents?trash=1&folder_id=all": () => Response.json({ items: [trashed] }),
    "/api/documents/doc-1/restore": () => Response.json({ ...trashed, trashed_at: null }),
  });
  const setName = async (value: string) => {
    const input = document.querySelector("[role=\"dialog\"] input")!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  try {
    await click("回收站");
    expect(host.textContent).toContain("周报.md");
    await click("恢复 周报.md");
    const dialog = document.querySelector("[role=\"dialog\"]")!;
    expect(dialog.textContent).toContain("恢复资料");
    // 根目录在恢复弹窗中固定显示为「未分类」，不暴露 API 内部名称。
    const folderSelect = [...dialog.querySelectorAll("select")].find((item) => item.getAttribute("aria-label") === "目标文件夹")!;
    expect([...folderSelect.querySelectorAll("option")].map((option) => option.textContent)).toContain("未分类");
    await setName("周报恢复.md");
    // 资料原属未分类且目标未变：只发 display_name，不发 folder_id。
    await click("恢复", dialog);
    let restore = calls.find(({ path }) => path.endsWith("/restore"))!;
    expect(restore.init?.method).toBe("POST");
    expect(JSON.parse(restore.init!.body as string)).toEqual({ display_name: "周报恢复.md" });
    expect(host.textContent).toContain("已恢复");
    // 再次恢复并改选目录：folder_id 才随请求发送。
    await click("恢复 周报.md");
    await changeSelect("目标文件夹", "f1", document.querySelector("[role=\"dialog\"]")!);
    await setName("周报恢复.md");
    await click("恢复", document.querySelector("[role=\"dialog\"]")!);
    restore = calls.filter(({ path }) => path.endsWith("/restore")).at(-1)!;
    expect(JSON.parse(restore.init!.body as string)).toEqual({ display_name: "周报恢复.md", folder_id: "f1" });
  } finally { await cleanup(); }
});

test("same-name documents across folders stay distinct in the drawer and survive folder switches", async () => {
  const { host, click, cleanup } = await setup();
  try {
    await click("选取 notes/weekly.md");
    await click("选取 notes/weekly-copy.md");
    await click("本轮选材 2 / 4");
    const drawer = document.querySelector("[role=\"dialog\"]")!;
    expect(drawer.textContent).toContain("本轮选材");
    // 两份同名资料各自占一行（按 relative_path 区分）。
    const rows = [...drawer.querySelectorAll("li")].filter((item) => item.textContent?.includes("周报.md"));
    expect(rows.length).toBe(2);
    // 关闭抽屉再切换文件夹，选材保留。
    await click("关闭", drawer);
    expect(document.querySelector("[role=\"dialog\"]")).toBeNull();
    await click("学习笔记");
    expect(host.textContent).toContain("本轮选材 2 / 4");
    await click("本轮选材 2 / 4");
    const reopened = document.querySelector("[role=\"dialog\"]")!;
    expect([...reopened.querySelectorAll("li")].filter((item) => item.textContent?.includes("周报.md")).length).toBe(2);
    await click("移除 notes/weekly.md", reopened);
    expect(host.textContent).toContain("本轮选材 1 / 4");
  } finally { await cleanup(); }
});


test("selecting visible documents loads their first chunks and the bulk bar can clear them", async () => {
  const { host, calls, click, cleanup } = await setup();
  try {
    await click("全选可用文档");
    expect(host.textContent).toContain("已选 4 / 4 份");
    expect(host.textContent).toContain("预估 Token");
    expect(calls.filter(({ path }) => path.endsWith("/chunks"))).toHaveLength(4);
    await click("清空");
    expect(host.textContent).toContain("文档名称 / 语义切片");
    expect(host.textContent).toContain("本轮选材 0 / 4");
  } finally { await cleanup(); }
});

test("document preview opens its real chunks and can select a chunk", async () => {
  const { host, click, cleanup } = await setup();
  try {
    await click("切片 notes/product-b.md");
    const preview = host.querySelector('[aria-label="切片与预览"]')!;
    expect(preview.textContent).toContain("产品笔记.md");
    expect(preview.textContent).toContain("片段内容");
    await click("引用此片段", preview);
    expect(host.textContent).toContain("本轮选材 1 / 4");
    expect(preview.textContent).toContain("已选片段");
    expect(preview.classList.contains("is-open")).toBe(true);
    await click("关闭切片预览", preview);
    expect(preview.classList.contains("is-open")).toBe(false);
    await click("切片与预览");
    expect(preview.classList.contains("is-open")).toBe(true);
  } finally { await cleanup(); }
});


test("preview loading keeps the list interactive and a late response cannot replace the latest preview", async () => {
  let finish!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { finish = resolve; });
  const { host, click, cleanup } = await setup({ "/api/documents/d1/chunks": () => pending });
  try {
    await click("切片 notes/root-a.md");
    expect(host.textContent).toContain("正在加载切片");
    expect((host.querySelector('[aria-label="切片 notes/product-b.md"]') as HTMLButtonElement).disabled).toBe(false);
    await click("切片 notes/product-b.md");
    await act(async () => { finish(Response.json({ items: [chunk], truncated: false })); await pending; });
    const preview = host.querySelector('[aria-label="切片与预览"]')!;
    expect(preview.textContent).toContain("产品笔记.md");
    expect(preview.textContent).not.toContain("根资料.md");
  } finally { await cleanup(); }
});

test("file-list format badges keep the resume-format pill classes", () => {
  const markup = renderToStaticMarkup(<DocumentsPage preview onContinue={() => undefined} />);
  expect(markup).toContain("resume-format resume-format-md");
  expect(markup).toContain("resume-format-pdf");
});
