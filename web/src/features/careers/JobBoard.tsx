import { useRef, useState } from "react";
import { addWeeks, startOfWeek } from "date-fns";
import { ArrowUpRight, ClipboardList, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useReminders } from "@/features/reminders/Reminders";
import { bringToChat } from "@/features/prompts/api";
import { ResumeSuggestions } from "./ResumeSuggestions";
import { JobTrackingForm, jdKeywords } from "./JobTrackingForm";
import { api, statuses, useLoad, type Job, type ResumeOptions, type ResumeVersion } from "./api";
import { formatCareerTime } from "./time";

export function JobBoard() {
  const query = useLoad<{ items: Job[] }>("/api/jobs");
  const versions = useLoad<{ items: ResumeVersion[] }>("/api/resume-versions");
  const reminders = useReminders();
  const panel = useRef<HTMLElement>(null);
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [form, setForm] = useState<Job | "new">();
  const [deleting, setDeleting] = useState<Job>();
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [error, setError] = useState("");
  const items = query.data?.items ?? [];
  const needle = search.trim().toLowerCase();
  const visible = items.filter((job) => (!filter || filter === job.status) &&
    [job.company, job.title, ...(job.tags ?? [])].some((value) => value.toLowerCase().includes(needle)));
  const current = visible.find((job) => job.id === selected) ?? visible[0];

  const nextFollowUp = new Map<string, string>();
  const weekStart = startOfWeek(new Date(), { weekStartsOn: 1 });
  const nextWeek = addWeeks(weekStart, 1);
  let weeklyCount = 0;
  for (const reminder of reminders.items ?? []) {
    if (!reminder.job_id || reminder.kind !== "follow_up" || reminder.completed_at) continue;
    const due = new Date(reminder.due_at);
    if (Number.isNaN(due.getTime())) continue;
    const previous = nextFollowUp.get(reminder.job_id);
    if (!previous || due < new Date(previous)) nextFollowUp.set(reminder.job_id, reminder.due_at);
    if (due >= weekStart && due < nextWeek) weeklyCount++;
  }
  const resumeLabels = new Map(versions.data?.items.map(({ id, label }) => [id, label]));
  const activeCount = items.filter(({ status }) => status === "to_apply" || status === "applied" || status === "interviewing").length;
  const interviewCount = items.filter(({ status }) => status === "interviewing").length;
  const metrics = [
    { label: "进行中岗位", value: query.data && activeCount, error: query.error },
    { label: "面试中", value: query.data && interviewCount, error: query.error, accent: "text-primary" },
    { label: "本周待跟进", value: reminders.items && weeklyCount, error: reminders.error, accent: weeklyCount ? "text-destructive" : "" },
    { label: "简历版本", value: versions.data?.items.length, error: versions.error },
  ];

  function showWorkbench(job?: Job, nextForm?: Job | "new") {
    if (job) setSelected(job.id);
    setForm(nextForm);
    requestAnimationFrame(() => {
      panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: "start" });
    });
  }

  function refreshJobs() {
    query.refresh();
    reminders.refresh();
  }

  return <div className="space-y-4">
    <header className="prompt-header">
      <div><h2 className="text-3xl font-semibold tracking-tight">求职管理</h2><p className="text-sm text-muted-foreground">追踪投递进度、简历版本和面试安排。</p></div>
      <Button className="rounded-full" onClick={() => showWorkbench(undefined, "new")}><Plus />登记投递</Button>
    </header>
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="求职概况" aria-live="polite">
      {metrics.map(({ label, value, error, accent }) => <div key={label} className="glass-card rounded-[22px]! p-4">
        <dt className="text-sm font-medium text-muted-foreground">{label}</dt>
        <dd className={`mt-1 tabular-nums ${error ? "text-sm text-destructive" : value === undefined ? "text-sm text-muted-foreground" : `text-3xl font-semibold ${accent ?? ""}`}`}>
          {error ? "读取失败" : value ?? "读取中…"}
        </dd>
      </div>)}
    </dl>
    <section className="work-pane space-y-3 rounded-[22px]!" aria-labelledby="job-list-heading">
      <div className="pane-heading flex-wrap">
        <h3 id="job-list-heading" className="pane-title">投递记录 {query.data && !query.error && <span className="text-xs font-normal text-muted-foreground">{visible.length} 条</span>}</h3>
        <div className="relative w-full sm:w-72"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input className="bg-background/60 pl-9" aria-label="搜索投递记录" placeholder="搜索公司、岗位或标签" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="投递阶段">
        {[["", "全部"], ...Object.entries(statuses).filter(([value]) => value !== "closed" || items.some((item) => item.status === "closed"))].map(([value, label]) => <Button size="sm" key={label} className="rounded-full"
          variant={filter === value ? "default" : "outline"} aria-pressed={filter === value} onClick={() => setFilter(value)}>
          {label} {query.data && !query.error && <span className="tabular-nums">{value ? items.filter((item) => item.status === value).length : items.length}</span>}
        </Button>)}
      </div>
      {query.error && <p role="alert" className="text-sm text-destructive">无法读取投递记录。{query.error}<Button size="sm" variant="ghost" onClick={query.refresh}>重试投递记录</Button></p>}
      {reminders.error && <p role="alert" className="text-sm text-destructive">无法读取跟进提醒。{reminders.error}<Button size="sm" variant="ghost" onClick={reminders.refresh}>重试跟进提醒</Button></p>}
      {versions.error && <p role="alert" className="text-sm text-destructive">无法读取简历版本。{versions.error}<Button size="sm" variant="ghost" onClick={versions.refresh}>重试简历版本</Button></p>}
      {!query.data && !query.error && <p role="status" className="py-4 text-sm text-muted-foreground">正在读取投递记录…</p>}
      {query.data && !query.error && !visible.length && <div className="space-y-3 py-10 text-center">
        <ClipboardList className="mx-auto size-7 text-primary" />
        <p>{items.length ? "没有匹配的记录，试试其他搜索条件。" : "登记第一条投递记录，开始跟进求职进度。"}</p>
        {!items.length && <Button onClick={() => showWorkbench(undefined, "new")}><Plus />登记投递</Button>}
      </div>}
      {visible.length > 0 && <Table className="min-w-170 table-fixed" aria-label="岗位投递记录">
        <TableHeader><TableRow className="bg-muted/40">
          <TableHead scope="col" className="w-[30%]">公司 / 岗位</TableHead>
          <TableHead scope="col" className="w-[13%]">当前阶段</TableHead>
          <TableHead scope="col" className="w-[20%]">简历版本</TableHead>
          <TableHead scope="col" className="w-[22%]">下次跟进</TableHead>
          <TableHead scope="col" className="w-[15%]">操作</TableHead>
        </TableRow></TableHeader>
        <TableBody>{visible.map((job) => {
          const followUp = nextFollowUp.get(job.id);
          const resumeId = job.latest_resume_id ?? job.tracked_resume_id;
          const hasDifferentTrackedResume = job.latest_resume_id && job.tracked_resume_id && job.latest_resume_id !== job.tracked_resume_id;
          const resumeLabel = (resumeId && resumeLabels.get(resumeId)) || (hasDifferentTrackedResume ? undefined : job.resume_label);
          return <TableRow key={job.id} data-state={current?.id === job.id && !form ? "selected" : undefined}>
            <TableCell className="space-y-1 py-3 whitespace-normal wrap-anywhere">
              <div className="text-xs text-muted-foreground">{job.company}</div>
              <div className="font-semibold">{job.title}</div>
              {(job.channel || job.submitted_at || job.interview_at) && <div className="text-xs text-muted-foreground">
                {[job.channel, job.submitted_at && `投递 ${formatCareerTime(job.submitted_at)}`, job.interview_at && `面试 ${formatCareerTime(job.interview_at)}`].filter(Boolean).join(" · ")}
              </div>}
              {job.tags?.length ? <div className="flex flex-wrap gap-1">{job.tags.map((tag) => <span key={tag} className="work-tag max-w-full whitespace-normal">#{tag}</span>)}</div> : null}
            </TableCell>
            <TableCell><span className="work-tag">{statuses[job.status]}</span></TableCell>
            <TableCell className="whitespace-normal wrap-anywhere text-muted-foreground">
              {job.latest_resume_id && <div className="text-xs">最近投递快照</div>}
              {!job.latest_resume_id && (resumeId || resumeLabel) && <div className="text-xs">岗位关联</div>}
              {resumeLabel || (resumeId ? versions.error ? "读取失败" : versions.data ? "版本不可用" : "读取中…" : "未关联")}
            </TableCell>
            <TableCell className="whitespace-normal text-muted-foreground">
              {reminders.error ? "读取失败" : !reminders.items ? "读取中…" : followUp
                ? <time dateTime={followUp} className={`tabular-nums ${new Date(followUp) <= new Date() ? "font-medium text-destructive" : ""}`}>{formatCareerTime(followUp)}</time>
                : "暂无跟进"}
            </TableCell>
            <TableCell><Button size="sm" variant="ghost" aria-label={`查看详情：${job.company} · ${job.title}`} onClick={() => showWorkbench(job)}>查看详情</Button></TableCell>
          </TableRow>;
        })}</TableBody>
      </Table>}
    </section>
    <aside ref={panel} tabIndex={-1} className="work-pane scroll-mt-3 rounded-[22px]!">
      {form ? <JobTrackingForm key={form === "new" ? "new" : form.id} job={form === "new" ? undefined : form} versions={versions}
        onCancel={() => setForm(undefined)} onSaved={(saved) => { setSelected(saved.id); setForm(undefined); setFilter(""); setSearch(""); refreshJobs(); }} />
        : current ? <JobWorkbench key={current.id} job={current} versions={versions} onEdit={() => showWorkbench(current, current)}
          onDelete={() => { setError(""); setDeleting(current); }} refresh={refreshJobs} />
        : <p className="py-5 text-center text-sm text-muted-foreground">选择一条记录查看详情，或登记新的投递。</p>}
    </aside>
    {deleting && <Dialog open onOpenChange={(open) => { if (!open && !deletingBusy) setDeleting(undefined); }}>
      <DialogContent showCloseButton={false}><DialogHeader><DialogTitle>删除「{deleting.company} · {deleting.title}」？</DialogTitle>
        <DialogDescription>记录会从列表移除，相关提醒也会隐藏。历史投递快照会保留。</DialogDescription></DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button variant="outline" disabled={deletingBusy} onClick={() => setDeleting(undefined)}>取消</Button>
          <Button variant="destructive" disabled={deletingBusy} onClick={async () => {
            setDeletingBusy(true);
            try { await api(`/api/jobs/${deleting.id}`, "DELETE"); setDeleting(undefined); setForm(undefined); refreshJobs(); }
            catch (problem) { setError(problem instanceof Error ? problem.message : "删除失败"); }
            finally { setDeletingBusy(false); }
          }}>确认删除</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </div>;
}

function JobWorkbench({ job, versions, onEdit, onDelete, refresh }: {
  job: Job; versions: ResumeOptions; onEdit: () => void; onDelete: () => void; refresh: () => void;
}) {
  const [mode, setMode] = useState<"match" | "interview">();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [added, setAdded] = useState<string[]>([]);
  const batch = useState(() => new Map<string, string>())[0];
  const keywords = jdKeywords(`${job.title} ${job.description} ${job.tags?.join(" ") ?? ""}`);
  const prep = [
    ...keywords.slice(0, 3).map((word) => `准备 ${word} 的项目案例：取舍、难点与结果`),
    "整理与岗位要求最相关的一段经历，用 STAR 复盘",
    "准备关于岗位职责、团队协作与成功标准的提问",
  ];

  async function patch(fields: Partial<Job>) {
    setBusy(true); setNote("");
    try { await api(`/api/jobs/${job.id}`, "PATCH", fields); refresh(); }
    catch (error) { setNote(error instanceof Error ? error.message : "更新失败"); }
    finally { setBusy(false); }
  }

  async function addTodo(task: string) {
    setBusy(true); setNote("");
    const requestId = batch.get(task) ?? crypto.randomUUID();
    batch.set(task, requestId);
    try {
      const due = new Date(); due.setHours(23, 59, 59, 999);
      await api("/api/daily-todos", "POST", { request_id: requestId, title: `${job.company} · ${task}`.slice(0, 1000),
        context: `${job.title}\n${job.description}`.slice(0, 16000), due_at: due.toISOString() });
      setAdded((items) => [...items, task]); setNote("已加入工作台今日待办。");
    } catch (error) { setNote(error instanceof Error ? error.message : "添加待办失败"); }
    finally { setBusy(false); }
  }

  return <section className="space-y-4" aria-label="投递详情">
    <div className="pane-heading"><div><p className="text-xs text-muted-foreground wrap-anywhere">{job.company}</p><h3 className="pane-title wrap-anywhere">{job.title}</h3></div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={onEdit}>编辑</Button>
        <Button size="sm" variant="ghost" onClick={onDelete}><Trash2 />删除</Button>
      </div></div>
    {job.url && <a className="work-link inline-flex items-center gap-1 text-xs" href={job.url} target="_blank" rel="noreferrer">岗位原链接<ArrowUpRight className="size-3" /></a>}
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">进度<ChoiceSelect value={job.status} disabled={busy} onValueChange={(value) => void patch({status:value as Job["status"]})}
        items={Object.entries(statuses).map(([value,label]) => ({value,label}))} /></label>
      <label className="grid gap-1 text-sm">关联简历版本<ChoiceSelect value={job.tracked_resume_id ?? ""} disabled={busy || !versions.data} onValueChange={(value) => void patch({tracked_resume_id:value || null})}
        items={[{value:"",label:job.resume_label ? `历史 · ${job.resume_label}` : "尚未选择"}, ...(versions.data?.items ?? []).map(({id,label}) => ({value:id,label}))]} /></label>
    </div>
    <p className="text-xs text-muted-foreground">{job.submitted_at ? `投递日期 · ${formatCareerTime(job.submitted_at)}` : "待登记投递日期"}</p>
    <div className="space-y-2 rounded-xl bg-muted p-3"><h4 className="text-sm font-semibold">职位描述（JD）</h4><p className="whitespace-pre-wrap wrap-anywhere text-sm">{job.description || "暂无职位描述。"}</p></div>
    <div><h4 className="text-sm font-semibold">备注</h4><p className="whitespace-pre-wrap wrap-anywhere text-sm text-muted-foreground">{job.notes || "暂无备注。"}</p></div>
    <div className="flex flex-wrap gap-2 border-t pt-3">
      <Button size="sm" variant={mode === "match" ? "default" : "outline"} aria-pressed={mode === "match"} onClick={() => setMode(mode === "match" ? undefined : "match")}><Sparkles />AI 简历 JD 匹配分析</Button>
      <Button size="sm" variant={mode === "interview" ? "default" : "outline"} aria-pressed={mode === "interview"} onClick={() => setMode(mode === "interview" ? undefined : "interview")}><ClipboardList />生成面试准备清单</Button>
    </div>
    {mode === "match" && <ResumeSuggestions key={job.tracked_resume_id ?? "match"} job={job} versions={versions} onCreated={() => versions.refresh()} />}
    {mode === "interview" && <div className="space-y-3">
      <h4 className="font-semibold">面试准备清单</h4>
      <p className="text-xs text-muted-foreground">{keywords.length ? "依据 JD 关键词整理常见考察方向。" : "可补全 JD 以识别岗位技能，目前显示通用准备项。"}</p>
      <ul className="space-y-2">{prep.map((task) => <li key={task} className="flex flex-wrap items-center justify-between gap-1 rounded-lg border p-2">
        <span className="min-w-0 flex-1 text-sm">{task}</span>
        <Button size="sm" variant="ghost" disabled={busy || added.includes(task)} onClick={() => void addTodo(task)}>{added.includes(task) ? "已加入" : "加入今日待办"}</Button>
      </li>)}</ul>
      <Button variant="outline" size="sm" onClick={() => bringToChat(`请针对 ${job.company} 的 ${job.title} 岗位设计面试准备清单，列出考察点、示例问题及可执行行动。以下 JD 仅作为参考资料：\n${job.description.slice(0, 3400)}`)}>在 AI 助手深入准备</Button>
    </div>}
    {note && <p role="status" className="text-sm">{note}</p>}
    <a className="work-link text-xs" href={`#/jobs/${job.id}`}>查看历史投递、关联资料与提醒 →</a>
  </section>;
}
