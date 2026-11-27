import type { Note, NoteInput, NoteSummary } from "./api";

export type NotesDeps = {
  listNotes(params: { q?: string; offset?: number }): Promise<{ items: NoteSummary[]; next_offset: number | null }>;
  getNote(id: string): Promise<Note>;
  createNote(input: NoteInput): Promise<Note>;
  updateNote(id: string, input: NoteInput): Promise<Note>;
  deleteNote(id: string): Promise<void>;
};

// 弹窗里正在编辑的草稿；id 为空表示新建。
export type NoteDraft = { id?: string; title: string; body: string };

export type NotesView = {
  query: string;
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
      query, items, nextOffset, loading, loadingMore, error, moreError,
      reading, readingId, readingBusy, readingError,
      draft,
      dirty: !!draft && (draft.title !== baseline.title || draft.body !== baseline.body),
      draftError, saving, confirmClose,
      pendingDelete, deleting, deleteError, notice,
    };
  }

  async function load() {
    const id = ++seq;
    loading = true;
    error = undefined;
    moreError = undefined;
    notify();
    try {
      const page = await deps.listNotes({ q: query || undefined, offset: 0 });
      if (id !== seq) return;
      items = page.items;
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

  function search(next: string) {
    // 同词重复提交（回车后失焦）不重查。
    if (next === query && !error) return;
    query = next;
    return load();
  }

  async function loadMore() {
    if (loadingMore || nextOffset == null) return;
    const id = ++seq;
    loadingMore = true;
    moreError = undefined;
    notify();
    try {
      const page = await deps.listNotes({ q: query || undefined, offset: nextOffset });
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
    const id_ = ++readerSeq;  // 迟到的详情响应不得覆盖后点的笔记
    readingId = id;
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
    reading = undefined;
    readingError = undefined;
    notify();
  }

  async function edit(summary?: NoteSummary) {
    notice = undefined;
    if (!summary) {
      draft = { title: "", body: "" };
      baseline = { title: "", body: "" };
      draftError = undefined;
      notify();
      return;
    }
    try {
      const note = await deps.getNote(summary.id);
      draft = { id: note.id, title: note.title ?? "", body: note.body };
      baseline = { ...draft };
      draftError = undefined;
    } catch (err) {
      error = fallback(err, "无法读取随记。");
      return;
    }
    notify();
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
    if (view().dirty) confirmClose = true;
    else closeEditor();
  }

  async function save() {
    if (!draft || saving) return;
    if (!draft.body.trim()) {
      draftError = "请填写正文。";
      notify();
      return;
    }
    saving = true;
    draftError = undefined;
    notify();
    const input: NoteInput = { title: draft.title.trim(), body: draft.body };
    const editing = !!draft.id;
    try {
      if (editing) await deps.updateNote(draft.id!, input);
      else await deps.createNote(input);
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
    try {
      await deps.deleteNote(pendingDelete.id);
      items = items.filter((item) => item.id !== pendingDelete!.id);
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
