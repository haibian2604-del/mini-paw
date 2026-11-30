import { useRef, useState, useEffect, useMemo, useReducer } from "react";
import { ArrowRight, FileText, FolderOpen, NotebookPen, Plus, MessageSquare, Upload, Monitor } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { api, useLoad, type Document, type Job } from "@/features/careers/api";
import { NoteEditor, type NoteEditorActions } from "@/features/notes/NoteEditor";
import * as notesApi from "@/features/notes/api";
import { createNotesFlow, type NoteDraft, type NotesView } from "@/features/notes/notesFlow";
import { bringToChat } from "@/features/prompts/api";
import { localDate, localDueTime } from "@/features/reminders/time";
import { workspaceHealthState, type WorkspaceHealth } from "@/features/workspace/health";
import { exampleDocuments, type Brief } from "@/features/workspace/examples";
import { githubApi } from "@/features/github/api";
import { exampleSummary } from "@/features/github/examples";
import { createGithubCard, GithubSummaryCard, githubCardState } from "./GithubSummaryCard";

type Source = { name: string; format: string; updated_at?: number };
type Reminder = { id: string; job_id: string; company: string; title: string; due_at: string; is_due: boolean };
type DashboardReminder = Omit<Reminder, "job_id"> & { source: "reminders" | "daily-todos"; href: string };
const when = (date: string | number) => new Date(date).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

// 工作台不轮询：挂载时读一次 summary；预览用静态示例，零请求、零控制器构建。
function GithubSummaryCardLive({ preview }: { preview: boolean }) {
  const [, force] = useReducer((count: number) => count + 1, 0);
  const card = useMemo(() => (preview ? null : createGithubCard({ summary: githubApi.summary }, force)), [preview]);
  useEffect(() => { void card?.init(); }, [card]);
  return <GithubSummaryCard view={card?.view() ?? githubCardState(exampleSummary)} />;
}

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
  const items: DashboardReminder[] = [
    ...(reminders.data?.items ?? []).map((item) => ({
      ...item, source: "reminders" as const,
      href: item.job_id ? `#/jobs/${encodeURIComponent(item.job_id)}` : "#/connections/activity",
    })),
    ...(newsTodos.data?.items ?? []).map((todo) => ({
      ...todo, company: "新闻行动", source: "daily-todos" as const, href: "#/daily",
      is_due: new Date(todo.due_at) <= new Date(),
    })),
  ];
  const now = new Date();
  const sortedReminders = items.sort((a, b) => new Date(a.due_at).getTime() - new Date(b.due_at).getTime());
  const due = sortedReminders.filter((item) => item.is_due || new Date(item.due_at) <= now);
  const upcoming = sortedReminders.filter((item) => !item.is_due && new Date(item.due_at) > now);
  const completed = briefs.filter((brief) => (brief.status ?? "completed") === "completed");
  const counts = new Map<string, number>();
  for (const brief of completed) {
    const finished = new Date(brief.finishedAt ?? (preview && brief.example ? brief.date : ""));
    if (!Number.isNaN(finished.getTime())) {
      const date = localDate(finished);
      counts.set(date, (counts.get(date) ?? 0) + 1);
    }
  }
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now);
    date.setDate(now.getDate() - 6 + index);
    return { date, count: counts.get(localDate(date)) ?? 0 };
  });
  const maxCount = Math.max(1, ...days.map(({ count }) => count));
  const chartTotal = days.reduce((sum, { count }) => sum + count, 0);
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

  async function complete({ id, source }: DashboardReminder) {
    setBusy(true);
    try { await api(`/api/${source}/${encodeURIComponent(id)}`, "PATCH", { completed: true }); reminders.refresh(); newsTodos.refresh(); }
    catch (error) { setNotice(error instanceof Error ? error.message : "操作失败"); }
    finally { setBusy(false); }
  }

  const dataError = sources.error || catalog.error || reminders.error || newsTodos.error || jobs.error;
  const reminderError = reminders.error || newsTodos.error;
  const remindersLoaded = preview || (reminders.data && newsTodos.data);
  const briefStatus = { running: "生成中", completed: "已完成", failed: "生成失败", cancelled: "已取消" };
  function openChat() {
    if (!preview && command.trim()) bringToChat(command.trim());
    else location.hash = "/chat";
  }

  return (
    <div className="dashboard space-y-4">
      <div className="dashboard-heading">
        <div><h1>工作台</h1><time className="text-sm text-muted-foreground">{now.toLocaleDateString("zh-CN", { year: "numeric", month: "long", day: "numeric", weekday: "short" })}</time></div>
        {!preview && healthState === "failed" && <button className="dashboard-status text-xs" onClick={health.refresh}>
          <span aria-hidden="true" />服务连接失败 · 重试
        </button>}
      </div>
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {dataError && <p role="status" className="text-sm text-destructive">
        {dataError}
        <Button variant="ghost" size="sm" onClick={() => { sources.refresh(); catalog.refresh(); reminders.refresh(); newsTodos.refresh(); jobs.refresh(); }}>刷新数据</Button>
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
              <Button type="submit" size="sm" disabled={preview || !command.trim()}>问 AI <ArrowRight /></Button>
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
            <section className="dashboard-card dashboard-chart">
              <div className="pane-heading"><h2 className="pane-title">近 7 天简报产出</h2>{!briefLoading && !briefError && <span className="text-xs text-muted-foreground">{chartTotal} 份</span>}</div>
              {briefError ? <p role="status" className="text-xs text-destructive">读取简报失败 · {briefError} <button className="work-link" onClick={briefHistory?.retry}>重试</button></p> :
                briefLoading ? <p role="status" className="text-xs text-muted-foreground">正在读取简报…</p> :
                  <ol className="dashboard-bars">{days.map(({ date, count }) => <li key={localDate(date)} aria-label={`${localDate(date)} · ${count} 份`}>
                    <div className="dashboard-bar-track" aria-hidden="true"><div style={{ height: count ? `${count / maxCount * 100}%` : 2 }} /></div>
                    <time dateTime={localDate(date)}>{date.getMonth() + 1}/{date.getDate()}</time>
                  </li>)}</ol>}
            </section>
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
              <p className="my-3 text-sm text-muted-foreground">{briefError ? "简报暂时无法读取" : briefLoading ? "正在读取简报…" : "暂无简报"}</p>}
            <input ref={fileInput} type="file" accept=".pdf,.md" multiple hidden onChange={(event) => void upload(event.target.files)} />
            <button className="dashboard-empty mt-3 w-full text-xs" disabled={preview || busy} onClick={() => fileInput.current?.click()}
              onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void upload(event.dataTransfer.files); }}>
              <Plus className="size-4" />{busy ? "正在保存…" : "拖拽 PDF / Markdown 或选择文件"}
            </button>
          </section>
          <section className="dashboard-card dashboard-connections flex flex-col">
            <div className="pane-heading"><h2 className="pane-title">GitHub 与连接动态</h2></div>
            <div className="dashboard-github"><GithubSummaryCardLive preview={preview} /></div>
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-xs">
              <a className="work-link" href="#/connections/github?view=notifications">GitHub 通知</a>
              <a className="work-link" href="#/connections/trending">GitHub 热榜</a>
              <a className="work-link" href="#/settings?section=integrations">连接设置</a>
              <a className="work-link" href="#/daily">今日 AI 日报</a>
              <a className="work-link" href="#/assets/prompts">Prompt 模板</a>
            </div>
            {!briefLoading && !briefError && <div className="dashboard-connection-summary">
              <span>今日简报</span><strong>{counts.get(localDate(now)) ?? 0} 份</strong>
              <a className="work-link" href="#/briefs/new">新建简报 →</a>
            </div>}
          </section>
        </div>
        <aside className="dashboard-card dashboard-actions" aria-label="行动栏">
          <div className="flex items-center gap-3 border-b pb-4">
            <span className="dashboard-profile-icon"><Monitor className="size-5" /></span>
            <div><h2 className="pane-title">个人工作站</h2><p className="mt-1 text-xs text-muted-foreground">单用户本地模式 · 仅发送你确认的片段</p></div>
          </div>
          <h2 className="pane-title mt-4">快捷操作</h2>
          <div className="dashboard-quick-grid">
            <button className="dashboard-shortcut" aria-haspopup="dialog" onClick={() => (preview ? setExampleNoteOpen(true) : notesFlow?.edit())}><NotebookPen />记随记</button>
            <button className="dashboard-shortcut" disabled={preview || busy} onClick={() => fileInput.current?.click()}><Upload />传资料</button>
            <a className="dashboard-shortcut" href="#/briefs/new"><FileText />新简报</a>
            <button className="dashboard-shortcut" onClick={openChat}><MessageSquare />问 AI</button>
          </div>
          {noteView?.notice && !noteView.draft && <p role="status" className="mt-2 text-sm text-muted-foreground">{noteView.notice}<a className="ml-2 work-link text-xs" href="#/notes">前往随记查看 →</a></p>}
          <section className="mt-5 space-y-3 border-t pt-4">
            <div className="pane-heading flex-wrap"><h2 className="pane-title">待办与提醒</h2><Button size="sm" variant="outline" disabled={preview} aria-expanded={creating} onClick={() => setCreating(!creating)}><Plus />新建待办</Button></div>
        {creating && <form className="grid items-end gap-3 rounded-xl bg-muted p-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void saveReminder(event.currentTarget); }}>
          <label className="grid gap-1 text-xs">关联岗位<ChoiceSelect aria-label="关联岗位" value={jobId} onValueChange={setJobId} items={(jobs.data?.items ?? []).map((job) => ({ value: job.id, label: `${job.company} · ${job.title}` }))} /></label>
          <label className="grid gap-1 text-xs">类型<ChoiceSelect value={kind} onValueChange={setKind} items={[{value:"follow_up",label:"待办跟进"},{value:"interview",label:"面试"}]} /></label>
          <label className="grid gap-1 text-xs">日期<Input type="date" name="date" required defaultValue={localDate(new Date())} /></label>
          <label className="grid gap-1 text-xs">时间<Input type="time" name="time" required defaultValue="18:00" /></label>
          <Button type="submit" disabled={busy || !jobId}>保存待办</Button>
          {!jobs.data?.items.length && <a href="#/jobs" className="text-xs work-link sm:col-span-full">先添加一个岗位，再安排跟进或面试 →</a>}
        </form>}
            {reminderError ? <p role="status" className="text-xs text-destructive">部分提醒无法读取 · {reminderError}</p> :
              !remindersLoaded && <p role="status" className="text-xs text-muted-foreground">正在读取提醒…</p>}
            {[{ title: "已到期", values: due }, { title: "即将到来", values: upcoming }].map(({ title, values }) => <section key={title} aria-label={title} className="dashboard-timeline">
              <h3>{title}</h3>
              {values.length ? <ul>{values.slice(0, 3).map((item) => <li className="flex items-start gap-2 py-2" key={`${item.source}:${item.id}`}>
                <Checkbox aria-label={`完成 ${item.company} ${item.title}`} checked={false} disabled={busy} onCheckedChange={() => void complete(item)} />
                <div className="min-w-0 text-sm"><a className="work-link wrap-anywhere" href={item.href}>{item.company} · {item.title}</a><p className="text-xs text-muted-foreground">{when(item.due_at)}</p></div>
              </li>)}</ul> : remindersLoaded && !reminderError && <p className="py-2 text-xs text-muted-foreground">暂无{title}的提醒</p>}
            </section>)}
            <a href="#/connections/activity" className="work-link text-xs">查看全部提醒 →</a>
            {remindersLoaded && !reminderError && items.length === 0 && <div className="dashboard-reminder-hint">
              <p className="text-sm font-medium">安排下一步</p>
              <p className="mt-1 text-xs text-muted-foreground">为岗位添加跟进或面试提醒，让重要事项有迹可循。</p>
              <button className="work-link mt-2 text-xs" disabled={preview} onClick={() => setCreating(true)}>新建待办 →</button>
            </div>}
          </section>
        </aside>
      </div>
      {noteEditorView && <NoteEditor view={noteEditorView} actions={noteActions} preview={preview} />}
    </div>
  );
}
