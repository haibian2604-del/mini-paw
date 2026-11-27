import { useEffect, useMemo, useReducer, useState } from "react";
import { NotebookPen, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatRelative } from "@/features/github/githubView";
import { SafeMarkdown } from "@/features/tasks/TaskPage";
import * as api from "./api";
import type { Note, NoteSummary } from "./api";
import { exampleNoteSummaries, exampleNotes } from "./examples";
import { NoteEditor } from "./NoteEditor";
import { createNotesFlow, type NotesDeps, type NoteDraft, type NotesView } from "./notesFlow";

const relative = (at: string) => formatRelative(at, Date.now());

export function NotesList({ items, preview, onOpen, onEdit, onDelete }: {
  items: NoteSummary[];
  preview?: boolean;
  onOpen: (id: string) => void;
  onEdit: (item: NoteSummary) => void;
  onDelete: (item: NoteSummary) => void;
}) {
  return (
    <ul className="space-y-3" aria-label="随记列表">
      {items.map((item) => {
        const name = item.title || item.excerpt;
        return (
          <li key={item.id} className="prompt-card space-y-2">
            <div className="flex items-start justify-between gap-3">
              <button type="button" className="min-w-0 text-left font-semibold wrap-anywhere hover:text-primary" onClick={() => onOpen(item.id)}>{name}</button>
              <time className="shrink-0 pt-0.5 text-xs text-muted-foreground" dateTime={item.updated_at}>{relative(item.updated_at)}</time>
            </div>
            <div className="flex gap-1.5 border-t pt-2">
              <Button variant="ghost" size="sm" disabled={preview} aria-label={`编辑随记：${name}`} onClick={() => onEdit(item)}><Pencil />编辑</Button>
              <Button variant="ghost" size="sm" disabled={preview} aria-haspopup="dialog" aria-label={`删除随记：${name}`} onClick={() => onDelete(item)}><Trash2 />删除</Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export type NotesActions = {
  load(): void;
  search(q: string): void;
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

export function NotesPageView({ view, actions, preview }: { view: NotesView; actions: NotesActions; preview?: boolean }) {
  const [searchDraft, setSearchDraft] = useState(view.query);
  const commit = () => { if (searchDraft !== view.query) actions.search(searchDraft); };
  return (
    <div className="prompt-page space-y-4">
      <div className="prompt-header">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">随记</h1>
          <p className="mt-1 text-sm text-muted-foreground">随手记录文字，稍后搜索、阅读或继续编辑。</p>
        </div>
        <Button disabled={preview} onClick={() => actions.edit()}><Plus />新建随记</Button>
      </div>
      <div className="prompt-filter">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input className="pl-9 bg-white" aria-label="搜索随记" placeholder="搜索标题或正文（回车或移开焦点生效）"
            value={searchDraft} onChange={(event) => setSearchDraft(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); commit(); } }}
            onBlur={commit} />
        </div>
      </div>
      {view.notice && !view.draft && <p role="status" className="text-sm text-muted-foreground">{view.notice}</p>}
      {view.error && <p role="alert" className="text-sm text-destructive">{view.error}
        <Button className="ml-2" variant="outline" size="sm" onClick={actions.load}>重试</Button></p>}
      <div className="grid items-start gap-4 lg:grid-cols-12">
        <section className="min-w-0 space-y-3 lg:col-span-7" aria-label="随记列表">
          {view.loading && <p role="status">正在读取随记…</p>}
          {!view.loading && !view.error && (view.items.length ? (
            <>
              <NotesList items={view.items} preview={preview} onOpen={actions.open} onEdit={actions.edit} onDelete={actions.remove} />
              {view.moreError && <p role="alert" className="text-sm text-destructive">{view.moreError}</p>}
              {view.nextOffset != null && (
                <Button variant="outline" disabled={view.loadingMore} onClick={actions.loadMore}>{view.loadingMore ? "正在加载…" : "加载更多"}</Button>
              )}
            </>
          ) : (
            <div className="prompt-card flex flex-col items-center gap-2 py-10 text-center">
              <NotebookPen className="size-8 text-primary" />
              <p className="font-medium">{view.query ? "没有匹配的随记。" : "还没有随记，点击新建开始记录。"}</p>
            </div>
          ))}
        </section>
        <aside className="prompt-panel prompt-card min-w-0 lg:col-span-5">
          {view.reading ? (
            <section className="space-y-3" aria-label="随记阅读">
              <div className="flex items-start justify-between gap-3">
                <h2 className="pane-title wrap-anywhere">{view.reading.title ?? "无标题随记"}</h2>
                <Button variant="outline" size="sm" onClick={actions.closeReader}>返回列表</Button>
              </div>
              <p className="text-xs text-muted-foreground">更新于 {relative(view.reading.updated_at)}</p>
              <SafeMarkdown text={view.reading.body} />
            </section>
          ) : view.readingBusy ? <p role="status">正在读取随记…</p>
            : view.readingError ? <p role="alert">{view.readingError}
              <Button className="ml-2" variant="outline" size="sm" onClick={() => view.readingId && actions.open(view.readingId)}>重试</Button></p>
            : <p className="py-6 text-center text-sm text-muted-foreground">点开一条随记开始阅读。</p>}
        </aside>
      </div>
      <NoteEditor view={view} actions={actions} />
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
  useEffect(() => { void flow?.load(); }, [flow]);
  const view = preview ? { ...previewNotesView, reading: exampleReading } : flow!.view();
  const actions: NotesActions = flow
    ? {
        load: () => void flow.load(),
        search: (q) => void flow.search(q),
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
        load: () => {}, search: () => {}, loadMore: () => {},
        open: (id) => setExampleReading(exampleNotes.find((note) => note.id === id)),
        closeReader: () => setExampleReading(undefined),
        edit: () => {}, remove: () => {}, confirmDelete: () => {}, cancelDelete: () => {},
        change: () => {}, save: () => {}, requestClose: () => {}, discard: () => {}, resume: () => {},
      };
  return <NotesPageView view={view} actions={actions} preview={preview} />;
}
