import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { NoteDraft, NotesView } from "./notesFlow";

export type NoteEditorActions = {
  change(patch: Partial<NoteDraft>): void;
  save(): void;
  requestClose(): void;
  discard(): void;
  resume(): void;
};

// 表单本体（Dialog 内容）：无 jsdom 时 SSR 渲染不出 Portal，静态断言直接针对它。
export function NoteEditorFields({ view, actions, preview, inline = false }: { view: NotesView; actions: NoteEditorActions; preview?: boolean; inline?: boolean }) {
  const { draft } = view;
  if (!draft) return null;
  return (
    <form className="space-y-3" aria-label={draft.id ? "编辑随记" : "新建随记"} noValidate
      onSubmit={(event) => { event.preventDefault(); actions.save(); }}>
      {inline ? <h2 className="pane-title">{draft.id ? "编辑随记" : "新建随记"}</h2> : <DialogHeader>
        <DialogTitle>{draft.id ? "编辑随记" : "新建随记"}</DialogTitle>
        <DialogDescription>{draft.id ? "保存后更新时间将刷新。" : "标题可选，写好正文即可保存。"}</DialogDescription>
      </DialogHeader>}
      <label className="grid gap-1.5 text-sm font-medium">标题（可选）
        <Input value={draft.title} maxLength={120} disabled={view.saving}
          onChange={(event) => actions.change({ title: event.target.value })} />
      </label>
      <label className="grid gap-1.5 text-sm font-medium">正文
        <Textarea autoFocus={inline} aria-required="true" rows={10} maxLength={20000} value={draft.body} disabled={view.saving}
          placeholder="支持 Markdown 语法…" className="min-h-40"
          onChange={(event) => actions.change({ body: event.target.value })} />
      </label>
      <label className="grid gap-1.5 text-sm font-medium">标签（可选）
        <Input value={draft.tagsText ?? ""} maxLength={420} disabled={view.saving} placeholder="用逗号分隔，例如：工作, 想法"
          onChange={(event) => actions.change({ tagsText: event.target.value })} />
      </label>
      {view.draftError && <p role="alert" className="text-sm text-destructive">{view.draftError}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={view.saving} onClick={actions.requestClose}>{view.dirty ? "取消" : "关闭"}</Button>
        <Button type="submit" disabled={preview || view.saving}>{view.saving ? "保存中…" : "保存"}</Button>
      </DialogFooter>
    </form>
  );
}

// 「丢弃未保存的内容？」确认内容（Dialog 内容）。
export function NoteEditorConfirm({ actions }: { actions: Pick<NoteEditorActions, "discard" | "resume"> }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>丢弃未保存的内容？</DialogTitle>
        <DialogDescription>关闭后，未保存的修改将丢失。</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={actions.resume}>继续编辑</Button>
        <Button type="button" variant="destructive" onClick={actions.discard}>丢弃</Button>
      </DialogFooter>
    </>
  );
}

// 随记页与工作台「快速记录」共用的编辑弹窗；状态由控制器（notesFlow）持有。
export function NoteEditor({ view, actions, preview, inline = false }: { view: NotesView; actions: NoteEditorActions; preview?: boolean; inline?: boolean }) {
  useEffect(() => {
    // 脏态离开守卫：浏览器关闭/刷新走原生提示；站内导航在捕获阶段拦下带 hash 的链接，确认后才放行。
    // 无 jsdom 测不到 DOM 事件，注册逻辑由控制器的 dirty 断言钉住（本 effect 只依赖 dirty）。
    if (!view.dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const guard = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest("a[href^='#']");
      if (!anchor) return;
      if (anchor.getAttribute("href") === window.location.hash) return;
      if (!window.confirm("有未保存的内容，确定要离开吗？")) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guard, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guard, true);
    };
  }, [view.dirty]);

  if (!view.draft) return null;
  return (
    <>
      {inline ? <NoteEditorFields view={view} actions={actions} preview={preview} inline /> : <Dialog open onOpenChange={(open) => { if (!open) actions.requestClose(); }}>
        <DialogContent showCloseButton={false} className="sm:max-w-lg">
          <NoteEditorFields view={view} actions={actions} preview={preview} />
        </DialogContent>
      </Dialog>}
      {view.confirmClose && (
        <Dialog open onOpenChange={(open) => { if (!open) actions.resume(); }}>
          <DialogContent showCloseButton={false}>
            <NoteEditorConfirm actions={actions} />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
