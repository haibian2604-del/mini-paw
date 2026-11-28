import { useRef, useState, useEffect, useMemo, useReducer } from "react";
import { ArrowRight, ArrowUpRight, FileText, FolderOpen, NotebookPen, Plus, Send, Sparkles, Radio, Library, CalendarDays, Upload } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { api, useLoad, type Job } from "@/features/careers/api";
import { NoteEditor, type NoteEditorActions } from "@/features/notes/NoteEditor";
import * as notesApi from "@/features/notes/api";
import { createNotesFlow, type NoteDraft, type NotesView } from "@/features/notes/notesFlow";
import { bringToChat } from "@/features/prompts/api";
import { classifyReminders, localDate, localDueTime } from "@/features/reminders/time";
import { workspaceHealthState, type WorkspaceHealth } from "@/features/workspace/health";
import { exampleDocuments, type Brief } from "@/features/workspace/examples";
import { githubApi } from "@/features/github/api";
import { exampleSummary } from "@/features/github/examples";
import { createGithubCard, GithubSummaryCard, githubCardState } from "./GithubSummaryCard";

type Source = { name: string; format: string; updated_at?: number };
type Reminder = { id: string; job_id: string; company: string; title: string; kind: string; due_at: string; is_due: boolean };
const when = (date: string | number) => new Date(date).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

// 工作台不轮询：挂载时读一次 summary；预览用静态示例，零请求、零控制器构建。
function GithubSummaryCardLive({ preview }: { preview: boolean }) {
  const [, force] = useReducer((count: number) => count + 1, 0);
  const card = useMemo(() => (preview ? null : createGithubCard({ summary: githubApi.summary }, force)), [preview]);
  useEffect(() => { void card?.init(); }, [card]);
  return <GithubSummaryCard view={preview ? githubCardState(exampleSummary) : card!.view()} />;
}

// 预览下点开的示例编辑器视图：静态空草稿，零请求。
const exampleNoteView: NotesView = {
  query: "", items: [], nextOffset: null, loading: false, loadingMore: false,
  readingBusy: false, dirty: false, saving: false, confirmClose: false, deleting: false,
  draft: { title: "", body: "" },
};

export function Dashboard({ briefs, preview, health: sharedHealth }: {
  briefs: Brief[];
  preview: boolean;
  health?: WorkspaceHealth;
}) {
  const sources = useLoad<{ items: Source[] }>(preview ? undefined : "/api/sources");
  const settings = useLoad<{ workspace: { source_dir: string } }>(preview ? undefined : "/api/settings");
  const prompts = useLoad<{ items: unknown[] }>(preview ? undefined : "/api/prompts");
  const reminders = useLoad<{ items: Reminder[] }>(preview ? undefined : "/api/reminders");
  const newsTodos = useLoad<{ items: { id: string; title: string; due_at: string }[] }>(preview ? undefined : "/api/daily-todos");
  const jobs = useLoad<{ items: Job[] }>(preview ? undefined : "/api/jobs");
  const pageHealth = useLoad<{ status: string }>(preview || sharedHealth ? undefined : "/api/health");
  const health = sharedHealth ?? pageHealth;
  const [command, setCommand] = useState("");
  const [creating, setCreating] = useState(false);
  const [jobId, setJobId] = useState("");
  const [kind, setKind] = useState("follow_up");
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
  const items: Reminder[] = [
    ...(reminders.data?.items ?? []),
    ...(newsTodos.data?.items ?? []).map((todo) => ({
      ...todo, job_id: "", company: "新闻行动", kind: "follow_up",
      is_due: new Date(todo.due_at) <= new Date(),
    })),
  ];
  const groups = classifyReminders(items);
  const recent = [...(docs ?? [])].sort((a: Source, b: Source) => (b.updated_at ?? 0) - (a.updated_at ?? 0)).slice(0, 4);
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
    setNotice(results.join("；"));
    setBusy(false);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function saveReminder(form: HTMLFormElement) {
    setBusy(true);
    setNotice("");
    try {
      const values = new FormData(form);
      await api(`/api/jobs/${encodeURIComponent(jobId)}/reminders`, "POST", {
        kind, due_at: localDueTime(String(values.get("date")), String(values.get("time"))),
      });
      reminders.refresh();
      setCreating(false);
    } catch (error) { setNotice(error instanceof Error ? error.message : "创建失败"); }
    finally { setBusy(false); }
  }

  async function complete(id: string, news: boolean) {
    setBusy(true);
    try { await api(news ? `/api/daily-todos/${id}` : `/api/reminders/${id}`, "PATCH", { completed: true }); reminders.refresh(); newsTodos.refresh(); }
    catch (error) { setNotice(error instanceof Error ? error.message : "操作失败"); }
    finally { setBusy(false); }
  }

  const kpis = [
    { title: "已索引文档", value: docs?.length, detail: settings.data?.workspace.source_dir ?? (preview ? "示例材料目录" : "本机资料目录"), href: "/documents", icon: FolderOpen },
    { title: "今日待办 / 面试", value: preview ? 0 : reminders.data ? groups.today.length + groups.overdue.length : undefined, detail: reminders.data || preview ? `未来七天 ${groups.upcoming.length} 场面试` : "面试提醒待加载", href: "/connections/activity", icon: CalendarDays },
    { title: "沉淀资产库", value: preview ? 0 : prompts.data?.items.length, detail: "Prompt 模板 · Skills / 工作流待接入", href: "/assets/prompts", icon: Library },
    { title: "未读变更流", value: undefined, detail: "连接 GitHub 与外部平台", href: "/settings?section=integrations", icon: Radio },
  ];
  return (
    <div className="dashboard space-y-4">
      <div className="dashboard-heading">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1"><h1>工作台</h1></div>
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button className={`dashboard-status ${healthState === "ready" ? "is-ready" : ""}`} onClick={health.refresh} disabled={preview}>
            <span aria-hidden="true" />{preview ? "示例数据预览" : healthState === "ready" ? "本机服务已就绪" : healthState === "failed" ? "服务连接失败 · 重试" : "正在连接服务"}
          </button>
          <time>{new Date().toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit", weekday: "short" })}</time>
        </div>
      </div>
      {(notice || sources.error || settings.error || prompts.error || reminders.error || newsTodos.error || jobs.error) && <p role="status" className="text-sm text-destructive">
        {notice || sources.error || settings.error || prompts.error || reminders.error || newsTodos.error || jobs.error}
        <Button variant="ghost" size="sm" onClick={() => { sources.refresh(); settings.refresh(); prompts.refresh(); reminders.refresh(); newsTodos.refresh(); jobs.refresh(); }}>刷新数据</Button>
      </p>}
      <div className="grid items-stretch gap-4 lg:grid-cols-12">
        <section className="dashboard-card dashboard-command lg:col-span-8" data-enter="once">
          <h2 className="pane-title flex items-center gap-2"><Sparkles className="size-5 text-primary" />AI 快捷指令台</h2>
          <p className="dashboard-command-lead">问 AI，或从本机资料开始。</p>
          <form className="mt-4 rounded-xl border bg-white p-3" onSubmit={(event) => { event.preventDefault(); if (command.trim()) bringToChat(command.trim()); }}>
            <Textarea aria-label="AI 快捷指令" placeholder="今天想完成什么？例如，帮我梳理本周工作重点…" rows={2} maxLength={4000} value={command} onChange={(event) => setCommand(event.target.value)} className="resize-none border-0 shadow-none" />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <a href="#/documents" className="text-xs text-muted-foreground">@引用文档 · 在对话中确认资料片段</a>
              <Button type="submit" size="sm" disabled={preview || !command.trim()}><Send className="size-4" />开始对话</Button>
            </div>
          </form>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {[{ href: "/documents", text: "从本机资料新建简报", icon: FileText }, { href: "/daily", text: "查看今日 AI 日报", icon: Sparkles }].map(({ href, text, icon: Icon }) => <a key={href} className="dashboard-shortcut" href={`#${href}`}><Icon className="size-5 text-primary" />{text}<ArrowUpRight className="ml-auto size-4" /></a>)}
            <button className="dashboard-shortcut" disabled={preview || busy} onClick={() => fileInput.current?.click()}><Upload className="size-5 text-primary" />导入本机文件<ArrowUpRight className="ml-auto size-4" /></button>
            <button className="dashboard-shortcut" aria-haspopup="dialog" onClick={() => (preview ? setExampleNoteOpen(true) : notesFlow?.edit())}>
              <NotebookPen className="size-5 text-primary" />快速记录
            </button>
          </div>
          {noteView?.notice && !noteView.draft && <p role="status" className="mt-2 text-sm text-muted-foreground">{noteView.notice}<a className="ml-2 work-link text-xs" href="#/notes">前往随记查看 →</a></p>}
        </section>
        <section className="dashboard-card flex flex-col lg:col-span-4">
          <div className="pane-heading"><h2 className="pane-title">最近资料</h2><a className="work-link text-xs" href="#/documents">查看全部</a></div>
          <ul className="my-2 flex-1 divide-y">
            {recent.map(({ name, format, updated_at }: Source) => <li key={name}><a href="#/documents" className="flex items-center gap-2 py-2.5">
              <span className="work-tag">{format.toUpperCase()}</span><span className="min-w-0 flex-1 truncate text-sm" title={name}>{name}</span>
              <time className="shrink-0 text-xs text-muted-foreground">{updated_at ? when(updated_at * 1000) : "示例"}</time>
            </a></li>)}
          </ul>
          {!recent.length && <p className="my-3 text-sm text-muted-foreground">{docs ? "添加第一份资料，开始积累你的工作空间。" : sources.error ? "资料暂时无法读取" : "正在读取资料…"}</p>}
          <input ref={fileInput} type="file" accept=".pdf,.md" multiple hidden onChange={(event) => void upload(event.target.files)} />
          <button className="dashboard-empty text-xs" disabled={preview || busy} onClick={() => fileInput.current?.click()}
            onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void upload(event.dataTransfer.files); }}>
            <Plus className="size-4" />{busy ? "正在保存…" : "拖拽或点击添加 PDF / Markdown"}
          </button>
        </section>
      </div>
      <div className="dashboard-summary grid grid-cols-2 lg:grid-cols-4">
        {kpis.map(({ title, value, detail, href, icon: Icon }) => <a key={title} href={`#${href}`} className="dashboard-kpi">
          <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">{title}<Icon className="size-4" /></div>
          <strong className="block text-3xl font-semibold tabular-nums">{value ?? "—"}</strong>
          <p className="truncate text-xs text-muted-foreground" title={detail}>{detail}</p>
        </a>)}
      </div>
      <section className="dashboard-card space-y-3">
        <div className="pane-heading"><h2 className="pane-title">今日待办与面试</h2><Button size="sm" variant="outline" aria-label="新建待办" disabled={preview} onClick={() => setCreating(!creating)}><Plus />新建待办</Button></div>
        {creating && <form className="grid items-end gap-3 rounded-xl bg-muted p-3 sm:grid-cols-2 lg:grid-cols-5" onSubmit={(event) => { event.preventDefault(); void saveReminder(event.currentTarget); }}>
          <label className="grid gap-1 text-xs">关联岗位<ChoiceSelect aria-label="关联岗位" value={jobId} onValueChange={setJobId} items={(jobs.data?.items ?? []).map((job) => ({ value: job.id, label: `${job.company} · ${job.title}` }))} /></label>
          <label className="grid gap-1 text-xs">类型<ChoiceSelect value={kind} onValueChange={setKind} items={[{value:"follow_up",label:"待办跟进"},{value:"interview",label:"面试"}]} /></label>
          <label className="grid gap-1 text-xs">日期<Input type="date" name="date" required defaultValue={localDate(new Date())} /></label>
          <label className="grid gap-1 text-xs">时间<Input type="time" name="time" required defaultValue="18:00" /></label>
          <Button type="submit" disabled={busy || !jobId}>保存待办</Button>
          {!jobs.data?.items.length && <a href="#/jobs" className="text-xs work-link sm:col-span-2">先添加一个岗位，再安排跟进或面试 →</a>}
        </form>}
        <div className="grid gap-4 lg:grid-cols-3">
          {[{title:"到期未处理",values:groups.overdue,empty:"添加跟进提醒",urgent:true},{title:"今日待办",values:groups.today,empty:"添加今日第一条待办",urgent:false},{title:"未来七天面试",values:groups.upcoming,empty:"添加面试日程",urgent:false}].map(({title,values,empty,urgent}) => <div key={title} className="min-w-0">
            <h3 className={`mb-2 text-sm font-medium ${urgent && values.length ? "text-[#B91C1C]" : ""}`}>{title}<span className="ml-2 text-xs text-muted-foreground">{values.length}</span></h3>
            {values.length ? <ul className="divide-y">{values.slice(0,3).map((item) => <li className="flex items-start gap-2 py-2" key={item.id}>
              <Checkbox aria-label={`完成 ${item.company} ${item.title}`} checked={false} disabled={busy} onCheckedChange={() => void complete(item.id, !item.job_id)} />
              <div className="min-w-0 text-sm"><a className="work-link wrap-anywhere" href={item.job_id ? `#/jobs/${item.job_id}` : "#/daily"}>{item.company} · {item.title}</a><p className="text-xs text-muted-foreground">{when(item.due_at)}</p></div>
            </li>)}{values.length > 3 && <li><a href="#/connections/activity" className="work-link text-xs">查看全部 {values.length} 项 →</a></li>}</ul> :
              <button className="dashboard-empty w-full text-xs" disabled={preview} onClick={() => setCreating(true)}><Plus className="size-4" />{empty}</button>}
          </div>)}
        </div>
      </section>
      <div className="grid items-stretch gap-4 lg:grid-cols-12">
        <section className="dashboard-card lg:col-span-7">
          <div className="pane-heading"><h2 className="pane-title">近期简报</h2><a className="work-link text-xs" href="#/briefs">查看历史</a></div>
          {briefs.length ? <ul className="mt-2 divide-y">{briefs.slice(0,3).map((brief) => <li key={brief.id}><a href={`#/briefs/${brief.id}`} className="block py-2.5">
            <p className="flex items-center justify-between gap-2 text-sm font-medium">{brief.title}<ArrowRight className="size-4 shrink-0" /></p>
            <p className="line-clamp-1 text-xs text-muted-foreground">{brief.markdown.replace(/[#*\[\]]/g,"") || "打开查看生成结果"}</p>
            <p className="mt-1 text-xs text-muted-foreground">{brief.sources.length} 份来源 · {when(brief.date)}</p>
          </a></li>)}</ul> : <a className="dashboard-empty mt-3" href="#/documents"><Plus className="size-4" />选择资料，生成第一份简报</a>}
        </section>
        <section className="dashboard-card lg:col-span-5">
          <div className="pane-heading"><h2 className="pane-title">变更与消息流</h2><Radio className="size-4 text-muted-foreground" /></div>
          <GithubSummaryCardLive preview={preview} />
          <p className="my-3 text-sm text-muted-foreground">连接 GitHub 或外部平台后，在这里集中查看仓库变更与消息。</p>
          <a className={buttonVariants({variant:"outline",size:"sm"})} href="#/settings?section=integrations"><Plus />连接数据源</a>
          <a href="#/connections/activity" className="ml-3 text-xs work-link">查看站内提醒 →</a>
        </section>
      </div>
      {noteEditorView && <NoteEditor view={noteEditorView} actions={noteActions} preview={preview} />}
    </div>
  );
}
