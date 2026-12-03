import { useEffect, useRef, useMemo, useReducer, useState } from "react";
import { Copy, MessageSquare, NotebookPen, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { bringToChat } from "@/features/prompts/api";
import { formatRelative } from "@/lib/relativeTime";
import { SafeMarkdown } from "@/features/tasks/TaskPage";
import * as api from "./api";
import type { Note, NoteSummary } from "./api";
import { exampleNoteSummaries, exampleNotes } from "./examples";
import { NoteEditor } from "./NoteEditor";
import { createNotesFlow, type NotesDeps, type NoteDraft, type NotesView } from "./notesFlow";

const relative = (at: string) => formatRelative(at, Date.now());

export function NotesList({ items, preview, selectedId, editing, onOpen, onEdit, onDelete }: {
  items: NoteSummary[];
  preview?: boolean;
  selectedId?: string;
  editing?: boolean;
  onOpen: (id: string) => void;
  onEdit: (item: NoteSummary) => void;
  onDelete: (item: NoteSummary) => void;
}) {
  return (
    <ul className="space-y-3" aria-label="随记列表">
      {items.map((item) => {
        const name = item.title || item.excerpt;
        return (
          <li key={item.id} className={`prompt-card space-y-2 ${selectedId === item.id ? "prompt-selected" : ""}`}>
            <div className="flex items-start justify-between gap-3">
              <button type="button" className="min-w-0 text-left font-semibold wrap-anywhere hover:text-primary" aria-current={selectedId === item.id ? "true" : undefined} disabled={editing} onClick={() => onOpen(item.id)}>{name}</button>
              <time className="shrink-0 pt-0.5 text-xs text-muted-foreground" dateTime={item.updated_at}>{relative(item.updated_at)}</time>
            </div>
            {!!item.title && <p className="line-clamp-2 text-sm text-muted-foreground wrap-anywhere">{item.excerpt}</p>}
            {!!item.tags?.length && <ul className="flex flex-wrap gap-1.5" aria-label="标签">
              {item.tags.map((tag) => <li key={tag} className="work-tag wrap-anywhere">{tag}</li>)}
            </ul>}
            <div className="flex gap-1.5 border-t pt-2">
              <Button variant="ghost" size="sm" disabled={preview || editing} aria-label={`编辑随记：${name}`} onClick={() => onEdit(item)}><Pencil />编辑</Button>
              <Button variant="ghost" size="sm" disabled={preview || editing} aria-haspopup="dialog" aria-label={`删除随记：${name}`} onClick={() => onDelete(item)}><Trash2 />删除</Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export type NotesActions = {
  load(): void;
  search(q: string, tag?: string): void;
  loadMore(): void;
  open(id: string): void;
  closeReader(): void;
  edit(item?: NoteSummary): void;
  remove(item: NoteSummary): void;
  confirmDelete(): void;
  cancelDelete(): void;
  change(patch: Partial<NoteDraft>): void;
  save(): void;
  requestClose(): void;
  discard(): void;
  resume(): void;
};

const previewNotesView: NotesView = {
  query: "", items: exampleNoteSummaries, nextOffset: null, loading: false, loadingMore: false,
  readingBusy: false, dirty: false, saving: false, confirmClose: false, deleting: false,
};

// 展示层只吃 view + actions：控制器状态机在 notesFlow 单测里覆盖。
// 删除确认内容（Dialog 内容）：展示标题或摘要，失败时留在对话框供重试。
export function DeleteNoteConfirm({ view, actions }: { view: NotesView; actions: NotesActions }) {
  if (!view.pendingDelete) return null;
  return (
    <>
      <DialogHeader>
        <DialogTitle>删除随记？</DialogTitle>
        <DialogDescription>将删除「{view.pendingDelete.title || view.pendingDelete.excerpt}」，删除后无法恢复。</DialogDescription>
      </DialogHeader>
      {view.deleteError && <p role="alert" className="text-sm text-destructive">{view.deleteError}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={view.deleting} onClick={actions.cancelDelete}>取消</Button>
        <Button variant="destructive" disabled={view.deleting} onClick={actions.confirmDelete}>{view.deleting ? "删除中…" : "删除"}</Button>
      </DialogFooter>
    </>
  );
}

function ReaderActions({ note, preview, actions, copyStatus, setCopyStatus }: {
  note: Note; preview?: boolean; actions: NotesActions; copyStatus: string; setCopyStatus: (status: string) => void;
}) {
  const summary = { ...note, excerpt: note.body.trim().slice(0, 80) };
  const fullText = note.title ? `${note.title}\n\n${note.body}` : note.body;
  const characters = Array.from(fullText);
  return <div className="flex flex-wrap items-center gap-2 border-b pb-3">
    <Button size="sm" variant="outline" disabled={preview} onClick={() => actions.edit(summary)}><Pencil />编辑</Button>
    <Button size="sm" variant="ghost" onClick={async () => {
      try { await navigator.clipboard.writeText(fullText); setCopyStatus("已复制全文"); }
      catch { setCopyStatus("复制失败，请手动选取正文。"); }
    }}><Copy />复制全文</Button>
    <Button size="sm" variant="ghost" disabled={preview} onClick={() => bringToChat(characters.slice(0, 4000).join(""),
      characters.length > 4000 ? "随记超过 4,000 字，已带入前 4,000 字，请检查后发送。" : "已带入随记，请检查内容后发送。"
    )}><MessageSquare />带入 AI 助手</Button>
    <Button size="sm" variant="ghost" className="text-destructive" disabled={preview} onClick={() => actions.remove(summary)}><Trash2 />删除</Button>
    {copyStatus && <span role="status" className="basis-full text-xs text-muted-foreground">{copyStatus}</span>}
  </div>;
}

export function NotesPageView({ view, actions, preview }: { view: NotesView; actions: NotesActions; preview?: boolean }) {
  const [searchDraft, setSearchDraft] = useState(view.query);
  const searchInput = useRef<HTMLInputElement>(null);
  const [composing, setComposing] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const panel = useRef<HTMLElement>(null);
  const editing = Boolean(view.draft);
  useEffect(() => {
    if (composing || searchDraft.trim() === view.query) return;
    const timer = window.setTimeout(() => actions.search(searchDraft.trim(), view.tag), 180);
    return () => window.clearTimeout(timer);
  }, [actions.search, composing, searchDraft, view.query, view.tag]);
  useEffect(() => {
    setCopyStatus("");
    if ((view.readingId || editing) && window.matchMedia("(max-width: 959px)").matches) {
      panel.current?.focus();
    }
  }, [view.readingId, editing]);
  const showDetail = Boolean(editing || view.readingId);
  function clearSearch() {
    setSearchDraft("");
    actions.search("", view.tag);
    searchInput.current?.focus();
  }
  return (
    <div className="space-y-4">
      <div className="prompt-header">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">随记</h1>
          <p className="mt-1 text-sm text-muted-foreground">随手记录文字，稍后搜索、阅读或继续编辑。</p>
        </div>
        <Button disabled={preview || !!view.draft} onClick={() => actions.edit()}><Plus />新建随记</Button>
      </div>
      <div className={`prompt-filter space-y-3 ${showDetail ? "max-[959px]:hidden" : ""}`}>
        <div className="relative">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-2 size-4 text-muted-foreground" />
          <Input ref={searchInput} className="field pr-10 pl-9" aria-label="搜索随记" placeholder="搜索标题、正文或标签"
            maxLength={200} value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)}
            onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)} />
          {searchDraft && <Button size="icon-sm" variant="ghost" aria-label="清空搜索词"
            className="absolute top-0.5 right-1" onClick={clearSearch}><X aria-hidden="true" /></Button>}
        </div>
        {!!view.tags?.length && <div role="group" aria-label="按标签筛选" className="flex flex-wrap gap-2">
          {["", ...view.tags].map((tag) => <Button key={tag} size="sm" variant={(view.tag ?? "") === tag ? "secondary" : "outline"}
            className="max-w-full rounded-full whitespace-normal wrap-anywhere" aria-pressed={(view.tag ?? "") === tag}
            onClick={() => actions.search(searchDraft.trim(), tag)}>{tag || "全部标签"}</Button>)}
        </div>}
      </div>
      {view.notice && !view.draft && <p role="status" className="text-sm text-muted-foreground">{view.notice}</p>}
      {view.error && <p role="alert" className="text-sm text-destructive">{view.error}
        <Button className="ml-2" variant="outline" size="sm" onClick={actions.load}>重试</Button></p>}
      <div className="grid items-start gap-4 min-[960px]:grid-cols-12">
        <section className={`min-w-0 space-y-3 min-[960px]:col-span-5 ${showDetail ? "max-[959px]:hidden" : ""}`} aria-label="随记列表">
          {view.loading && <p role="status">正在读取随记…</p>}
          {!view.loading && !view.error && (view.items.length ? (
            <>
              <NotesList items={view.items} preview={preview} selectedId={view.draft?.id ?? view.readingId} editing={!!view.draft} onOpen={actions.open} onEdit={actions.edit} onDelete={actions.remove} />
              {view.moreError && <p role="alert" className="text-sm text-destructive">{view.moreError}</p>}
              {view.nextOffset != null && (
                <Button variant="outline" disabled={view.loadingMore} onClick={actions.loadMore}>{view.loadingMore ? "正在加载…" : "加载更多"}</Button>
              )}
            </>
          ) : (
            <div className="prompt-card flex flex-col items-center gap-2 py-10 text-center">
              <NotebookPen className="size-8 text-primary" />
              <p className="font-medium">{view.query || view.tag ? "没有匹配的随记。" : "还没有随记，点击新建开始记录。"}</p>
              {view.query || view.tag ? <Button variant="outline" size="sm" onClick={() => { setSearchDraft(""); actions.search("", ""); }}>清除筛选</Button>
                : null}
            </div>
          ))}
        </section>
        <aside ref={panel} tabIndex={-1} hidden={!showDetail && !view.items.length} className={`prompt-panel prompt-card min-w-0 scroll-mt-4 min-[960px]:col-span-7 ${showDetail ? "" : "max-[959px]:hidden"}`}>
          <NoteEditor view={view} actions={actions} preview={preview} inline />
          {!view.draft && (view.reading ? (
            <section className="space-y-3" aria-label="随记阅读">
              <div className="flex items-start justify-between gap-3">
                <h2 className="pane-title wrap-anywhere">{view.reading.title ?? "无标题随记"}</h2>
                <Button variant="outline" size="sm" className="min-h-11" onClick={() => { actions.closeReader(); requestAnimationFrame(() => searchInput.current?.focus()); }}>返回列表</Button>
              </div>
              <p className="text-xs text-muted-foreground">更新于 {relative(view.reading.updated_at)}</p>
              {!!view.reading.tags?.length && <ul className="flex flex-wrap gap-2" aria-label="随记标签">
                {view.reading.tags.map((tag) => <li key={tag} className="work-tag wrap-anywhere">{tag}</li>)}
              </ul>}
              <ReaderActions key={view.reading.id} note={view.reading} preview={preview}
                actions={actions} copyStatus={copyStatus} setCopyStatus={setCopyStatus} />
              <SafeMarkdown text={view.reading.body} />
            </section>
          ) : view.readingBusy ? <p role="status">正在读取随记…</p>
            : view.readingError ? <p role="alert">{view.readingError}
              <Button className="ml-2" variant="outline" size="sm" onClick={() => view.readingId && actions.open(view.readingId)}>重试</Button></p>
            : view.items.length > 0 && <div className="space-y-3 py-6 text-center">
              <p className="text-sm text-muted-foreground">点开一条随记开始阅读。</p>
            </div>)}
        </aside>
      </div>
      {view.pendingDelete && (
        <Dialog open onOpenChange={(open) => { if (!open && !view.deleting) actions.cancelDelete(); }}>
          <DialogContent showCloseButton={false}>
            <DeleteNoteConfirm view={view} actions={actions} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function NotesPage({ preview }: { preview: boolean }) {
  const [, force] = useReducer((count: number) => count + 1, 0);
  // 预览零请求：不构建控制器，直接用静态示例（测试以 mock 证明）。
  const flow = useMemo(() => (preview ? undefined : createNotesFlow(api satisfies NotesDeps, force)), [preview]);
  const [exampleReading, setExampleReading] = useState<Note>();
  const [exampleFilter, setExampleFilter] = useState({ query: "", tag: "" });
  const exampleTags = [...new Set(exampleNotes.flatMap((note) => note.tags ?? []))];
  useEffect(() => { void flow?.load(); }, [flow]);
  const view = preview ? {
    ...previewNotesView, ...exampleFilter, tags: exampleTags, reading: exampleReading, readingId: exampleReading?.id,
    items: exampleNoteSummaries.filter((item) => {
      const note = exampleNotes.find(({ id }) => id === item.id);
      return (!exampleFilter.tag || item.tags?.includes(exampleFilter.tag)) &&
        [item.title, note?.body, ...(item.tags ?? [])].some((part) => part?.toLowerCase().includes(exampleFilter.query.toLowerCase()));
    }),
  } : flow!.view();
  const actions: NotesActions = flow
    ? {
        load: () => void flow.load(),
        search: flow.search,
        loadMore: () => void flow.loadMore(),
        open: (id) => void flow.openReader(id),
        closeReader: () => flow.closeReader(),
        edit: (item) => void flow.edit(item),
        remove: (item) => flow.requestDelete(item),
        confirmDelete: () => void flow.confirmDelete(),
        cancelDelete: () => flow.cancelDelete(),
        change: (patch) => flow.change(patch),
        save: () => void flow.save(),
        requestClose: () => flow.requestClose(),
        discard: () => flow.discard(),
        resume: () => flow.resume(),
      }
    : {
        load: () => {}, search: (query, tag = "") => setExampleFilter({ query, tag }), loadMore: () => {},
        open: (id) => setExampleReading(exampleNotes.find((note) => note.id === id)),
        closeReader: () => setExampleReading(undefined),
        edit: () => {}, remove: () => {}, confirmDelete: () => {}, cancelDelete: () => {},
        change: () => {}, save: () => {}, requestClose: () => {}, discard: () => {}, resume: () => {},
      };
  return <NotesPageView view={view} actions={actions} preview={preview} />;
}
