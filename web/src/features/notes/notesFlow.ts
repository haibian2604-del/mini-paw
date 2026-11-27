import type { Note, NoteInput, NoteSummary, NotesResult } from "./api";

export type NotesDeps = {
  listNotes(params: { q?: string; tag?: string; offset?: number }): Promise<NotesResult>;
  getNote(id: string): Promise<Note>;
  createNote(input: NoteInput): Promise<Note>;
  updateNote(id: string, input: NoteInput): Promise<Note>;
  deleteNote(id: string): Promise<void>;
};

// 弹窗里正在编辑的草稿；id 为空表示新建。
export type NoteDraft = { id?: string; title: string; body: string; tagsText?: string };

export type NotesView = {
  query: string;
  tag?: string;
  tags?: string[];
  items: NoteSummary[];
  nextOffset: number | null;
  loading: boolean;
  loadingMore: boolean;
  error?: string;
  moreError?: string;
  reading?: Note;
  readingId?: string;
  readingBusy: boolean;
  readingError?: string;
  draft?: NoteDraft;
  dirty: boolean;
  draftError?: string;
  saving: boolean;
  confirmClose: boolean;
  pendingDelete?: NoteSummary;
  deleting: boolean;
  deleteError?: string;
  notice?: string;
};

const fallback = (err: unknown, message: string) => (err instanceof Error ? err.message : message);

export function createNotesFlow(deps: NotesDeps, notify: () => void) {
  let query = "";
  let tag = "";
  let tags: string[] = [];
  let items: NoteSummary[] = [];
  let nextOffset: number | null = null;
  let loading = false;
  let loadingMore = false;
  let error: string | undefined;
  let moreError: string | undefined;
  let reading: Note | undefined;
  let readingId: string | undefined;
  let readingBusy = false;
  let readingError: string | undefined;
  let draft: NoteDraft | undefined;
  let baseline: NoteDraft = { title: "", body: "" };
  let draftError: string | undefined;
  let saving = false;
  let confirmClose = false;
  let pendingDelete: NoteSummary | undefined;
  let deleting = false;
  let deleteError: string | undefined;
  let notice: string | undefined;
  // 迟到响应按 seq 丢弃：换搜索词或翻页后，旧请求的结果一律不算数。
  let seq = 0;
  let readerSeq = 0;
  // 工作台快速记录不加载列表；保存后只有列表已加载过才刷新第 1 页。
  let loaded = false;

  function view(): NotesView {
    return {
      query, tag, tags, items, nextOffset, loading, loadingMore, error, moreError,
      reading, readingId, readingBusy, readingError,
      draft,
      dirty: !!draft && (draft.title !== baseline.title || draft.body !== baseline.body || (draft.tagsText ?? "") !== (baseline.tagsText ?? "")),
      draftError, saving, confirmClose,
      pendingDelete, deleting, deleteError, notice,
    };
  }

  async function load(): Promise<void> {
    const id = ++seq;
    loading = true;
    loadingMore = false;
    error = undefined;
    moreError = undefined;
    notify();
    try {
      const page = await deps.listNotes({ q: query || undefined, ...(tag ? { tag } : {}), offset: 0 });
      if (id !== seq) return;
      items = page.items;
      tags = page.tags ?? [];
      if (tag && !tags.includes(tag)) { tag = ""; return load(); }
      nextOffset = page.next_offset;
      loaded = true;
    } catch (err) {
      if (id !== seq) return;
      error = fallback(err, "无法读取随记。");
    } finally {
      if (id === seq) {
        loading = false;
        notify();
      }
    }
  }

  function search(next: string, nextTag = tag) {
    if (next === query && nextTag === tag && !error) return;
    query = next;
    tag = nextTag;
    return load();
  }

  async function loadMore() {
    if (loading || loadingMore || nextOffset == null) return;
    const id = ++seq;
    loadingMore = true;
    moreError = undefined;
    notify();
    try {
      const page = await deps.listNotes({ q: query || undefined, ...(tag ? { tag } : {}), offset: nextOffset });
      if (id !== seq) return;
      items = [...items, ...page.items];
      nextOffset = page.next_offset;
    } catch (err) {
      if (id !== seq) return;
      moreError = fallback(err, "读取更多失败。");
    } finally {
      if (id === seq) {
        loadingMore = false;
        notify();
      }
    }
  }

  async function openReader(id: string) {
    if (draft) return;
    const id_ = ++readerSeq;  // 迟到的详情响应不得覆盖后点的笔记
    readingId = id;
    reading = undefined;
    readingBusy = true;
    readingError = undefined;
    notify();
    try {
      const note = await deps.getNote(id);
      if (id_ !== readerSeq) return;
      reading = note;
    } catch (err) {
      if (id_ !== readerSeq) return;
      readingError = fallback(err, "无法读取随记。");
    } finally {
      if (id_ === readerSeq) { readingBusy = false; notify(); }
    }
  }

  function closeReader() {
    readerSeq++;
    readingId = undefined;
    readingBusy = false;
    reading = undefined;
    readingError = undefined;
    notify();
  }

  async function edit(summary?: NoteSummary) {
    if (draft) return;
    notice = undefined;
    if (!summary) {
      readerSeq++;
      readingBusy = false;
      draft = { title: "", body: "" };
      baseline = { title: "", body: "" };
      draftError = undefined;
      notify();
      return;
    }
    const version = ++readerSeq;
    readingBusy = true;
    readingError = undefined;
    notify();
    try {
      const note = reading?.id === summary.id ? reading : await deps.getNote(summary.id);
      if (version !== readerSeq || draft) return;
      reading = note;
      readingId = note.id;
      draft = { id: note.id, title: note.title ?? "", body: note.body, ...(note.tags?.length ? { tagsText: note.tags.join(", ") } : {}) };
      baseline = { ...draft };
      draftError = undefined;
    } catch (err) {
      if (version !== readerSeq) return;
      reading = undefined;
      readingError = fallback(err, "无法读取随记。");
      readingId = summary.id;
    } finally {
      if (version === readerSeq) { readingBusy = false; notify(); }
    }
  }

  function change(patch: Partial<NoteDraft>) {
    if (!draft) return;
    draft = { ...draft, ...patch };
    // 用户把内容改回基线后就不再拦截关闭。
    if (confirmClose && !view().dirty) confirmClose = false;
    notify();
  }

  function closeEditor() {
    draft = undefined;
    draftError = undefined;
    confirmClose = false;
    notify();
  }

  function requestClose() {
    if (saving) return;
    if (view().dirty) { confirmClose = true; notify(); }
    else closeEditor();
  }

  async function save() {
    if (!draft || saving) return;
    if (!draft.body.trim()) {
      draftError = "请填写正文。";
      notify();
      return;
    }
    const parsedTags = [...new Set((draft.tagsText ?? "").split(/[,，]/).map((tag) => tag.trim()).filter(Boolean))];
    if (parsedTags.length > 10 || parsedTags.some((tag) => Array.from(tag).length > 40)) {
      draftError = "最多添加 10 个标签，每个不超过 40 字符。";
      notify();
      return;
    }
    saving = true;
    draftError = undefined;
    notify();
    const input: NoteInput = { title: draft.title.trim(), body: draft.body, ...(draft.tagsText !== undefined ? { tags: parsedTags } : {}) };
    const editing = !!draft.id;
    try {
      const saved = draft.id ? await deps.updateNote(draft.id, input) : await deps.createNote(input);
      if (loaded || editing) {
        ++readerSeq;
        reading = saved;
        readingId = saved.id;
        readingBusy = false;
        readingError = undefined;
      }
      draft = undefined;
      confirmClose = false;
      notice = editing ? "已保存修改。" : "已保存随记。";
      // 工作台快速记录未加载过列表，无需刷新；随记页按当前搜索词回到第 1 页。
      if (loaded) void load();
    } catch (err) {
      // 失败时保留已填写的内容，只提示服务端消息。
      draftError = fallback(err, "保存失败，请重试。");
    } finally {
      saving = false;
      notify();
    }
  }

  function discard() {
    closeEditor();
  }

  function resume() {
    confirmClose = false;
    notify();
  }

  function requestDelete(summary: NoteSummary) {
    pendingDelete = summary;
    deleteError = undefined;
    notify();
  }

  function cancelDelete() {
    pendingDelete = undefined;
    deleteError = undefined;
    notify();
  }

  async function confirmDelete() {
    if (!pendingDelete || deleting) return;
    deleting = true;
    deleteError = undefined;
    notify();
    const id = pendingDelete.id;
    try {
      await deps.deleteNote(id);
      items = items.filter((item) => item.id !== id);
      if (readingId === id) closeReader();
      if (loaded) void load();
      notice = "已删除随记。";
      pendingDelete = undefined;
    } catch (err) {
      // 失败时条目留在列表，对话框保留，供用户重试。
      deleteError = fallback(err, "删除失败，请重试。");
    } finally {
      deleting = false;
      notify();
    }
  }

  return { view, load, search, loadMore, openReader, closeReader, edit, change, save, requestClose, discard, resume, requestDelete, cancelDelete, confirmDelete };
}

export type NotesFlow = ReturnType<typeof createNotesFlow>;
