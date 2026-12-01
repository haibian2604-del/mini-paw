import { useRef, useState, useMemo, useReducer } from "react";
import { ArrowRight, Bot, FileText, FolderOpen, MessageSquare, Monitor, NotebookPen, Plus, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useLoad, type Document } from "@/features/careers/api";
import { NoteEditor, type NoteEditorActions } from "@/features/notes/NoteEditor";
import * as notesApi from "@/features/notes/api";
import { createNotesFlow, type NoteDraft, type NotesView } from "@/features/notes/notesFlow";
import { bringToChat } from "@/features/prompts/api";
import { workspaceHealthState, type WorkspaceHealth } from "@/features/workspace/health";
import { exampleDocuments, type Brief } from "@/features/workspace/examples";

type Source = { name: string; format: string; updated_at?: number };
const when = (date: string | number) => new Date(date).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

// 预览下点开的示例编辑器视图：静态空草稿，零请求。
const exampleNoteView: NotesView = {
  query: "", items: [], nextOffset: null, loading: false, loadingMore: false,
  readingBusy: false, dirty: false, saving: false, confirmClose: false, deleting: false,
  draft: { title: "", body: "" },
};

export function Dashboard({ briefs, preview, health: sharedHealth, briefHistory }: {
  briefs: Brief[];
  preview: boolean;
  health?: WorkspaceHealth;
  briefHistory?: { loading: boolean; listError: string; retry: () => void };
}) {
  const sources = useLoad<{ items: Source[] }>(preview ? undefined : "/api/sources");
  const catalog = useLoad<{ items: Document[] }>(preview ? undefined : "/api/documents");
  const pageHealth = useLoad<{ status: string }>(preview || sharedHealth ? undefined : "/api/health");
  const health = sharedHealth ?? pageHealth;
  const [command, setCommand] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  // 快速记录：与随记页共用同一个 notesFlow + NoteEditor（同一个 createNote POST）。
  const [exampleNoteOpen, setExampleNoteOpen] = useState(false);
  const [, noteForce] = useReducer((count: number) => count + 1, 0);
  const notesFlow = useMemo(() => (preview ? undefined : createNotesFlow(notesApi, noteForce)), [preview]);
  const noteView = notesFlow?.view();
  const noteEditorView = preview ? (exampleNoteOpen ? exampleNoteView : undefined) : noteView;
  const noteActions: NoteEditorActions = notesFlow
    ? {
        change: (patch: Partial<NoteDraft>) => notesFlow.change(patch),
        save: () => void notesFlow.save(),
        requestClose: () => notesFlow.requestClose(),
        discard: () => notesFlow.discard(),
        resume: () => notesFlow.resume(),
      }
    : {
        change: () => {}, save: () => {},
        requestClose: () => setExampleNoteOpen(false), discard: () => setExampleNoteOpen(false), resume: () => {},
      };
  const docs = preview ? [...exampleDocuments] : sources.data?.items;
  const completed = briefs.filter((brief) => (brief.status ?? "completed") === "completed");
  const archived = preview || catalog.error ? [] : catalog.data?.items ?? [];
  const index = new Map(archived.map((document) => [document.relative_path, document.available]));
  const unavailable = archived.filter((document) => !document.available);
  const briefError = !preview && briefHistory?.listError;
  const briefLoading = !preview && briefHistory?.loading;
  const recentBriefs = [...briefs].sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)).slice(0, 3);
  const recent = (docs ?? []).filter(({ name }) => index.get(name) !== false).sort((a: Source, b: Source) => (b.updated_at ?? 0) - (a.updated_at ?? 0)).slice(0, 4);
  const healthState = workspaceHealthState(health);

  async function upload(files: FileList | null) {
    if (!files?.length || preview || busy) return;
    setBusy(true);
    setNotice("");
    const results: string[] = [];
    for (const file of Array.from(files)) {
      try {
        if (!/\.(pdf|md)$/i.test(file.name) || file.size > 10 * 1024 * 1024 || !file.size) throw Error("请选择 10 MiB 以内的 PDF / Markdown 文件");
        const response = await fetch(`/api/sources/import?name=${encodeURIComponent(file.name)}`, {
          method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file,
        });
        const data = await response.json();
        if (!response.ok) throw Error(data.error?.message ?? "导入失败");
        results.push(`${file.name} 已导入`);
      } catch (error) { results.push(`${file.name} · ${error instanceof Error ? error.message : "导入失败"}`); }
    }
    sources.refresh();
    catalog.refresh();
    setNotice(results.join("；"));
    setBusy(false);
    if (fileInput.current) fileInput.current.value = "";
  }

  const dataError = sources.error || catalog.error;
  const briefStatus = { running: "生成中", completed: "已完成", failed: "生成失败", cancelled: "已取消" };
  function openChat() {
    if (!preview && command.trim()) bringToChat(command.trim());
    else location.hash = "/chat";
  }

  return (
    <div className="dashboard space-y-4">
      <div className="dashboard-heading">
        <div><h1>工作台</h1><time className="text-sm text-muted-foreground">{new Date().toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "short" })}</time></div>
        {!preview && healthState === "failed" && <button className="dashboard-status text-xs" onClick={health.refresh}>
          <span aria-hidden="true" />服务连接失败 · 重试
        </button>}
      </div>
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {dataError && <p role="status" className="text-sm text-destructive">
        {dataError}
        <Button variant="ghost" size="sm" onClick={() => { sources.refresh(); catalog.refresh(); }}>刷新数据</Button>
      </p>}
      <div className="dashboard-layout">
        <div className="dashboard-main">
          <section className="dashboard-card dashboard-command" data-enter="once">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="dashboard-chip"><MessageSquare className="size-4" />AI 快捷指令</h2>
              <a href="#/documents" className="text-xs hover:underline">仅发送你确认的片段</a>
            </div>
            <p className="dashboard-command-lead">让助手帮你汇总资料、整理想法</p>
            <form className="dashboard-command-form" onSubmit={(event) => { event.preventDefault(); if (command.trim()) openChat(); }}>
              <Textarea aria-label="AI 快捷指令" placeholder="例如，帮我梳理本周工作重点…" rows={2} maxLength={4000} value={command} onChange={(event) => setCommand(event.target.value)} className="resize-none border-0 shadow-none" />
              <Button type="submit" size="sm" disabled={preview || !command.trim()}>开始 Chat <ArrowRight /></Button>
            </form>
            <a href="#/documents" className="text-xs hover:underline">@引用文档 · 在对话中确认资料片段</a>
          </section>
          <div className="dashboard-stats">
            <a className="dashboard-card dashboard-kpi" href="#/documents">
              <span>本地资料库 <FolderOpen /></span><strong>{sources.error ? "—" : docs?.length ?? "—"}</strong>
              <small>{sources.error ? "资料读取失败" : docs ? "PDF 与 Markdown" : "正在读取资料…"}</small>
            </a>
            <a className="dashboard-card dashboard-kpi" href="#/briefs">
              <span>已生成简报 <FileText /></span><strong>{briefError || briefLoading ? "—" : completed.length}</strong>
              <small>{briefError ? "简报读取失败" : briefLoading ? "正在读取简报…" : "已完成的简报"}</small>
            </a>
          </div>
          <section className="dashboard-card dashboard-recent">
            <div className="pane-heading"><h2 className="pane-title">最近资料与简报</h2><a className="work-link text-xs" href="#/documents">全部资料 →</a></div>
            {recent.length ? <ul className="my-2 divide-y">
              {recent.map(({ name, format, updated_at }: Source) => <li key={name}><a href="#/documents" className="dashboard-record">
                <span className="work-tag">{format.toUpperCase()}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm" title={name}>{name}</span>
                  <span className="text-xs text-muted-foreground">{updated_at !== undefined ? when(updated_at * 1000) : preview ? "示例" : "更新时间未知"}</span>
                </span>
                <span className="text-xs text-muted-foreground">{preview ? "示例资料" : catalog.error ? "索引状态不可用" : !catalog.data ? "读取索引…" : index.get(name) === true ? "已归档 · 可用" : "待归档"}</span>
              </a></li>)}
            </ul> : <p className="my-3 text-sm text-muted-foreground">{sources.error ? "资料暂时无法读取" : docs ? "暂无可读取的本地资料。" : "正在读取资料…"}</p>}
            {unavailable.length > 0 && <section aria-label="原文件不可用的归档">
              <div className="pane-heading mt-3"><h3 className="text-sm font-medium">原文件不可用</h3><a className="work-link text-xs" href="#/documents">查看归档（{unavailable.length}）→</a></div>
              <ul className="my-2 divide-y">{unavailable.slice(0, 3).map(({ id, relative_path }) =>
                <li key={id}><a className="dashboard-record block wrap-anywhere text-sm" href="#/documents">{relative_path}</a></li>)}</ul>
            </section>}
            <div className="pane-heading mt-3"><h3 className="text-sm font-medium">近期简报</h3><a className="work-link text-xs" href="#/briefs">查看历史 →</a></div>
            {recentBriefs.length ? <ul className="my-2 divide-y">{recentBriefs.map((brief) => <li key={brief.id}><a href={`#/briefs/${brief.id}`} className="dashboard-record">
              <span className="work-tag">简报</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm" title={brief.title}>{brief.title}</span>
                {(brief.summary || brief.markdown) && <span className="block truncate text-xs text-muted-foreground">{(brief.summary || brief.markdown).replace(/[#*\[\]]/g, "")}</span>}
                <span className="text-xs text-muted-foreground">{brief.sources.length} 份来源{Number.isNaN(Date.parse(brief.date)) ? "" : ` · ${when(brief.date)}`}</span>
              </span>
              <span className="text-xs text-muted-foreground">{brief.example ? "示例" : briefStatus[brief.status ?? "completed"]}</span>
            </a></li>)}</ul> :
              <p className="my-3 text-sm text-muted-foreground">{briefError ? `简报暂时无法读取 · ${briefError}` : briefLoading ? "正在读取简报…" : "暂无简报"}</p>}
            {briefError && <button className="work-link text-xs" onClick={briefHistory?.retry}>重试</button>}
            <input ref={fileInput} type="file" accept=".pdf,.md" multiple hidden onChange={(event) => void upload(event.target.files)} />
            <button className="dashboard-empty mt-3 w-full text-xs" disabled={preview || busy} onClick={() => fileInput.current?.click()}
              onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void upload(event.dataTransfer.files); }}>
              <Plus className="size-4" />{busy ? "正在保存…" : "拖拽 PDF / Markdown 或选择文件"}
            </button>
          </section>
        </div>
        <aside className="dashboard-card dashboard-actions" aria-label="行动栏">
          <div className="flex items-center gap-3 border-b pb-4">
            <span className="dashboard-profile-icon"><Monitor className="size-5" /></span>
            <div><h2 className="pane-title">个人工作站</h2><p className="mt-1 text-xs text-muted-foreground">单用户本地模式 · 仅发送你确认的片段</p></div>
          </div>
          <h2 className="pane-title mt-4">快捷操作</h2>
          <div className="dashboard-quick-grid">
            <button className="dashboard-shortcut" onClick={openChat}><MessageSquare />开始 Chat</button>
            <a className="dashboard-shortcut" href="#/task"><Bot />开始 Agent</a>
            <button className="dashboard-shortcut" disabled={preview || busy} onClick={() => fileInput.current?.click()}><Upload />导入资料</button>
            <button className="dashboard-shortcut" aria-haspopup="dialog" onClick={() => (preview ? setExampleNoteOpen(true) : notesFlow?.edit())}><NotebookPen />快速记录</button>
          </div>
          {noteView?.notice && !noteView.draft && <p role="status" className="mt-2 text-sm text-muted-foreground">{noteView.notice}<a className="ml-2 work-link text-xs" href="#/notes">前往随记查看 →</a></p>}
        </aside>
      </div>
      {noteEditorView && <NoteEditor view={noteEditorView} actions={noteActions} preview={preview} />}
    </div>
  );
}
