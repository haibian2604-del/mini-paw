import { expect, test, vi } from "vitest";
import type { Note, NoteInput, NoteSummary } from "./api";
import { createNotesFlow, type NotesDeps } from "./notesFlow";

const AT = "2026-01-01T00:00:00Z";
const PAGE = 2; // 每页 2 条，让分页在测试里可观察

function note(id: string, overrides: Partial<Note> = {}): Note {
  return { id, title: `标题${id}`, body: `正文${id}`, created_at: AT, updated_at: AT, ...overrides };
}

function toSummary(item: Note): NoteSummary {
  return {
    id: item.id, title: item.title, updated_at: item.updated_at,
    excerpt: item.title ?? item.body.split("\n").map((line) => line.trim()).find(Boolean)?.slice(0, 80) ?? "",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

// 内存随记库：q 按包含匹配（简化 LIKE），镜像后端列表行为的关键部分。
function noteStore(initial: Note[] = []) {
  const items = [...initial];
  const calls: { q?: string; offset?: number }[] = [];
  return {
    items,
    calls,
    listNotes: vi.fn(async ({ q, offset = 0 }: { q?: string; offset?: number } = {}) => {
      calls.push({ q, offset });
      const matched = q ? items.filter((item) => (item.title ?? "").includes(q) || item.body.includes(q)) : items;
      return { items: matched.slice(offset, offset + PAGE).map(toSummary), next_offset: offset + PAGE < matched.length ? offset + PAGE : null };
    }),
    getNote: vi.fn(async (id: string) => {
      const found = items.find((item) => item.id === id);
      if (!found) throw new Error("找不到该随记。");
      return found;
    }),
    createNote: vi.fn(async (input: NoteInput) => {
      const created = note(`n${items.length + 1}`, { title: input.title ?? null, body: input.body });
      items.push(created);
      return created;
    }),
    updateNote: vi.fn(async (id: string, input: NoteInput) => {
      const found = items.find((item) => item.id === id);
      if (!found) throw new Error("找不到该随记。");
      Object.assign(found, { title: input.title ?? null, body: input.body });
      return found;
    }),
    deleteNote: vi.fn(async (id: string) => {
      const index = items.findIndex((item) => item.id === id);
      if (index < 0) throw new Error("找不到该随记。");
      items.splice(index, 1);
    }),
  };
}

type Store = ReturnType<typeof noteStore>;

function flow(store: Store, overrides: Partial<NotesDeps> = {}): ReturnType<typeof createNotesFlow> {
  return createNotesFlow({ ...store, ...overrides } as NotesDeps, () => {});
}

const flush = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

test("a late response from a replaced search is discarded (seq idiom)", async () => {
  const gates = [deferred<{ items: NoteSummary[]; next_offset: number | null }>(), deferred<{ items: NoteSummary[]; next_offset: number | null }>()];
  let requests = 0;
  const listNotes = vi.fn(() => gates[requests++].promise);
  const f = flow({ listNotes } as unknown as Store);
  const boot = f.load(); // 第一页读取悬在半空
  const replaced = f.search("新词"); // 搜索立即重开第 1 页，seq 前进
  gates[1].resolve({ items: [toSummary(note("fresh"))], next_offset: null });
  await replaced;
  gates[0].resolve({ items: [toSummary(note("stale"))], next_offset: 2 }); // 迟到的旧响应
  await boot;
  await flush();
  expect(f.view().items.map((item) => item.id)).toEqual(["fresh"]);
  expect(f.view().query).toBe("新词");
  expect(f.view().loading).toBe(false);
  expect(f.view().error).toBeUndefined();
});

test("load: first page lists summaries; 加载更多 appends; a new search resets to page 1", async () => {
  const store = noteStore([note("n1"), note("n2"), note("n3")]);
  const f = flow(store);
  await f.load();
  expect(f.view().items.map((item) => item.id)).toEqual(["n1", "n2"]);
  expect(f.view().nextOffset).toBe(PAGE);
  expect(f.view().error).toBeUndefined();

  await f.loadMore();
  expect(f.view().items.map((item) => item.id)).toEqual(["n1", "n2", "n3"]);
  expect(f.view().nextOffset).toBeNull();

  await f.search("n2");
  expect(f.view().items.map((item) => item.id)).toEqual(["n2"]);
  expect(f.view().nextOffset).toBeNull();
  expect(store.calls.at(-1)).toEqual({ q: "n2", offset: 0 });
});

test("a failed 加载更多 keeps the loaded items and shows its own error", async () => {
  const listNotes = vi.fn()
    .mockResolvedValueOnce({ items: [toSummary(note("n1"))], next_offset: 2 })
    .mockRejectedValueOnce(new Error("读取失败。"));
  const f = flow({ listNotes } as unknown as Store);
  await f.load();
  await f.loadMore();
  expect(f.view().items).toHaveLength(1);
  expect(f.view().moreError).toBe("读取失败。");
  expect(f.view().error).toBeUndefined();
});

test("save failure keeps the draft and shows the server message; retry closes and refreshes page 1 with the current search", async () => {
  const store = noteStore();
  const createNote = vi.fn<NotesDeps["createNote"]>().mockRejectedValueOnce(new Error("正文过长。")).mockImplementation(store.createNote);
  const f = flow(store, { createNote });
  await f.load();
  await f.search("关键词");
  f.edit();
  f.change({ title: " 标题 ", body: "内容" });
  await f.save();
  expect(f.view().draft?.body).toBe("内容"); // 输入保留
  expect(f.view().draftError).toBe("正文过长。"); // 服务端消息
  expect(f.view().saving).toBe(false);

  await f.save();
  expect(f.view().draft).toBeUndefined();
  expect(f.view().notice).toBe("已保存随记。");
  // 保存后按当前搜索词刷新第 1 页
  expect(store.calls.at(-1)).toEqual({ q: "关键词", offset: 0 });
  expect(store.createNote).toHaveBeenCalledWith({ title: "标题", body: "内容" });
});

test("saving locks double submits (one request while in flight)", async () => {
  const gate = deferred<Note>();
  const createNote = vi.fn(() => gate.promise);
  const f = flow({ createNote } as unknown as Store);
  f.edit();
  f.change({ body: "内容" });
  const first = f.save();
  const second = f.save(); // 保存途中重复提交
  gate.resolve(note("n1"));
  await first;
  await second;
  expect(createNote).toHaveBeenCalledTimes(1);
});

test("a blank body is rejected locally without a request", async () => {
  const store = noteStore();
  const f = flow(store);
  f.edit();
  f.change({ body: "   " });
  await f.save();
  expect(store.createNote).not.toHaveBeenCalled();
  expect(f.view().draftError).toBe("请填写正文。");
  expect(f.view().draft).toBeDefined();
});

test("closing a clean editor closes directly; a dirty close asks, 继续编辑 keeps inputs, 丢弃 closes", async () => {
  const f = flow(noteStore());
  f.edit();
  expect(f.view().dirty).toBe(false);
  f.requestClose();
  expect(f.view().draft).toBeUndefined();

  f.edit();
  f.change({ title: "改动" });
  expect(f.view().dirty).toBe(true);
  f.requestClose();
  expect(f.view().confirmClose).toBe(true);
  expect(f.view().draft?.title).toBe("改动"); // 确认期间输入保留

  f.resume();
  expect(f.view().confirmClose).toBe(false);
  expect(f.view().draft?.title).toBe("改动");

  f.requestClose();
  f.discard();
  expect(f.view().draft).toBeUndefined();
  expect(f.view().confirmClose).toBe(false);
});

test("dirty clears again when the draft returns to the baseline", async () => {
  const store = noteStore([note("n1")]);
  const f = flow(store);
  await f.edit(toSummary(store.items[0]!));
  expect(f.view().draft).toEqual({ id: "n1", title: "标题n1", body: "正文n1" });
  expect(f.view().dirty).toBe(false);
  f.change({ body: "正文n1" }); // 与基线相同
  expect(f.view().dirty).toBe(false);
  f.change({ body: "新内容" });
  expect(f.view().dirty).toBe(true);
});

test("editing fetches the detail; saving goes through update and trims the title", async () => {
  const store = noteStore([note("n1")]);
  const f = flow(store);
  await f.load();
  await f.edit(toSummary(store.items[0]!));
  f.change({ title: " 新标题 ", body: "改" });
  await f.save();
  expect(store.getNote).toHaveBeenCalledWith("n1");
  expect(store.updateNote).toHaveBeenCalledWith("n1", { title: "新标题", body: "改" });
  expect(f.view().notice).toBe("已保存修改。");
});

test("delete failure keeps the item and the dialog for retry; success removes it", async () => {
  const store = noteStore([note("n1"), note("n2")]);
  const deleteNote = vi.fn(store.deleteNote);
  const f = flow(store, { deleteNote });
  await f.load();
  await f.openReader("n1");
  f.requestDelete(f.view().items[0]!);
  expect(f.view().pendingDelete?.id).toBe("n1");

  const gate = deferred<void>();
  deleteNote.mockImplementationOnce(async () => { await gate.promise; throw new Error("删除失败。"); });
  const first = f.confirmDelete();
  const second = f.confirmDelete(); // 删除途中重复提交
  gate.resolve();
  await first;
  await second;
  expect(deleteNote).toHaveBeenCalledTimes(1);
  expect(f.view().items).toHaveLength(2); // 条目留在列表
  expect(f.view().pendingDelete?.id).toBe("n1"); // 对话框仍开着，可重试
  expect(f.view().deleteError).toBe("删除失败。");

  await f.confirmDelete();
  expect(f.view().pendingDelete).toBeUndefined();
  expect(f.view().items.map((item) => item.id)).toEqual(["n2"]);
  expect(f.view().reading).toBeUndefined();
  expect(f.view().notice).toBe("已删除随记。");
});

test("reader opens with the detail, reports failures with the id kept for retry, and closes", async () => {
  const getNote = vi.fn<() => Promise<Note>>()
    .mockRejectedValueOnce(new Error("找不到该随记。"))
    .mockResolvedValueOnce(note("n1"));
  const f = flow({ getNote } as unknown as Store);
  await f.openReader("n1");
  expect(f.view().reading).toBeUndefined();
  expect(f.view().readingError).toBe("找不到该随记。");
  expect(f.view().readingId).toBe("n1");

  await f.openReader("n1"); // 重试
  expect(f.view().reading?.body).toBe("正文n1");
  expect(f.view().readingError).toBeUndefined();
  f.closeReader();
  expect(f.view().reading).toBeUndefined();
});

test("the leave guard's only input (dirty) flips with the draft", () => {
  // NoteEditor 的 beforeunload + click-capture 监听只依赖 view().dirty；无 jsdom 时在这里钉住该输入。
  const f = flow(noteStore());
  expect(f.view().dirty).toBe(false);
  f.edit();
  f.change({ body: "x" });
  expect(f.view().dirty).toBe(true);
  f.discard();
  expect(f.view().dirty).toBe(false);
});
