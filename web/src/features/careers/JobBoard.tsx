import { useState } from "react";
import { ArrowUpRight, ClipboardList, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { bringToChat } from "@/features/prompts/api";
import { ResumeSuggestions } from "./ResumeSuggestions";
import { JobTrackingForm, jdKeywords } from "./JobTrackingForm";
import { api, statuses, useLoad, type Job, type ResumeOptions, type ResumeVersion } from "./api";
import { formatCareerTime } from "./time";

export function JobBoard() {
  const query = useLoad<{ items: Job[] }>("/api/jobs");
  const versions = useLoad<{ items: ResumeVersion[] }>("/api/resume-versions");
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

  function openForm(value: Job | "new") {
    setForm(value);
    requestAnimationFrame(() => {
      const panel = document.getElementById("job-workbench");
      panel?.focus({ preventScroll: true });
      if (matchMedia("(max-width: 1023px)").matches) panel?.scrollIntoView({ block: "start" });
    });
  }

  return <div className="space-y-4">
    <header className="prompt-header">
      <div><h2 className="text-3xl font-semibold tracking-tight">求职管理</h2><p className="text-sm text-muted-foreground">追踪投递进度、简历版本和面试安排。</p></div>
      <Button onClick={() => openForm("new")}><Plus />登记投递</Button>
    </header>
    <div className="prompt-filter flex flex-wrap gap-2" role="group" aria-label="投递阶段">
      {[["", "全部"], ...Object.entries(statuses).filter(([value]) => value !== "closed" || items.some((item) => item.status === "closed"))].map(([value, label]) => <Button size="sm" key={label} className="rounded-full"
        variant={filter === value ? "default" : "outline"} aria-pressed={filter === value} onClick={() => setFilter(value)}>
        {label} <span className="tabular-nums">{value ? items.filter((item) => item.status === value).length : items.length}</span>
      </Button>)}
    </div>
    {query.error && <p role="alert">{query.error}<Button variant="ghost" onClick={query.refresh}>重试</Button></p>}
    <div className="grid items-start gap-4 lg:grid-cols-12">
      <section className="min-w-0 space-y-3 lg:col-span-7">
        <div className="pane-heading"><h3 className="pane-title">投递记录</h3><span className="text-xs text-muted-foreground">{visible.length} 条</span></div>
        <div className="relative"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input className="bg-white pl-9" aria-label="搜索投递记录" placeholder="搜索公司、岗位或标签" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
        {!query.data && !query.error && <p role="status">正在读取投递记录…</p>}
        {query.data && !visible.length && <div className="prompt-card space-y-3 py-10 text-center">
          <ClipboardList className="mx-auto size-7 text-primary" />
          <p>{items.length ? "没有匹配的记录，试试其他搜索条件。" : "登记第一条投递记录，开始跟进求职进度。"}</p>
          <Button onClick={() => openForm("new")}><Plus />登记投递</Button>
        </div>}
        <ul className="space-y-3">{visible.map((job) => <li className={`prompt-card space-y-2 ${current?.id === job.id ? "prompt-selected" : ""}`} key={job.id}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0"><p className="text-xs text-muted-foreground wrap-anywhere">{job.company}</p><h3 className="font-semibold wrap-anywhere">{job.title}</h3></div>
            <span className="work-tag">{statuses[job.status]}</span>
          </div>
          <p className="text-xs text-muted-foreground wrap-anywhere">
            {[job.channel, job.submitted_at && `投递 ${formatCareerTime(job.submitted_at)}`, job.interview_at && `面试 ${formatCareerTime(job.interview_at)}`, job.resume_label && `简历 ${job.resume_label}`].filter(Boolean).join(" · ") || "暂无投递安排"}
          </p>
          <div className="flex flex-wrap gap-1">{job.tags?.map((tag) => <span key={tag} className="work-tag">#{tag}</span>)}</div>
          <div className="flex flex-wrap items-center gap-2 border-t pt-2">
            <Button variant="ghost" size="sm" onClick={() => {
              setSelected(job.id); setForm(undefined);
              requestAnimationFrame(() => {
                const panel = document.getElementById("job-workbench");
                panel?.focus({ preventScroll: true });
                if (matchMedia("(max-width: 1023px)").matches) panel?.scrollIntoView({ block: "start" });
              });
            }}>查看详情</Button>
            {job.url && <a className="work-link inline-flex items-center gap-1 text-xs" href={job.url} target="_blank" rel="noreferrer">岗位原链接<ArrowUpRight className="size-3" /></a>}
            <Button variant="ghost" size="sm" className="ml-auto" onClick={() => { setError(""); setDeleting(job); }}><Trash2 />删除</Button>
          </div>
        </li>)}</ul>
      </section>
      <aside id="job-workbench" tabIndex={-1} className="prompt-card prompt-panel min-w-0 lg:col-span-5">
        {form ? <JobTrackingForm key={form === "new" ? "new" : form.id} job={form === "new" ? undefined : form} versions={versions}
          onCancel={() => setForm(undefined)} onSaved={(saved) => { setSelected(saved.id); setForm(undefined); setFilter(""); setSearch(""); query.refresh(); }} />
          : current ? <JobWorkbench key={current.id} job={current} versions={versions} onEdit={() => openForm(current)} refresh={query.refresh} />
          : <p className="py-5 text-center text-sm text-muted-foreground">选择一条记录查看详情，或登记新的投递。</p>}
      </aside>
    </div>
    {deleting && <Dialog open onOpenChange={(open) => { if (!open && !deletingBusy) setDeleting(undefined); }}>
      <DialogContent showCloseButton={false}><DialogHeader><DialogTitle>删除「{deleting.company} · {deleting.title}」？</DialogTitle>
        <DialogDescription>记录会从列表移除，相关提醒也会隐藏。历史投递快照会保留。</DialogDescription></DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button variant="outline" disabled={deletingBusy} onClick={() => setDeleting(undefined)}>取消</Button>
          <Button variant="destructive" disabled={deletingBusy} onClick={async () => {
            setDeletingBusy(true);
            try { await api(`/api/jobs/${deleting.id}`, "DELETE"); setDeleting(undefined); setForm(undefined); query.refresh(); }
            catch (problem) { setError(problem instanceof Error ? problem.message : "删除失败"); }
            finally { setDeletingBusy(false); }
          }}>确认删除</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </div>;
}

function JobWorkbench({ job, versions, onEdit, refresh }: {
  job: Job; versions: ResumeOptions; onEdit: () => void; refresh: () => void;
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
      <Button size="sm" variant="outline" onClick={onEdit}>编辑</Button></div>
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">进度<ChoiceSelect value={job.status} disabled={busy} onValueChange={(value) => void patch({status:value as Job["status"]})}
        items={Object.entries(statuses).map(([value,label]) => ({value,label}))} /></label>
      <label className="grid gap-1 text-sm">关联简历版本<ChoiceSelect value={job.tracked_resume_id ?? ""} disabled={busy || !versions.data} onValueChange={(value) => void patch({tracked_resume_id:value || null})}
        items={[{value:"",label:job.resume_label ? `历史 · ${job.resume_label}` : "尚未选择"}, ...(versions.data?.items ?? []).map(({id,label}) => ({value:id,label}))]} /></label>
    </div>
    <p className="text-xs text-muted-foreground">{job.submitted_at ? `投递日期 · ${formatCareerTime(job.submitted_at)}` : "待登记投递日期"}</p>
    <div className="space-y-2 rounded-xl bg-[#F4F1EA] p-3"><h4 className="text-sm font-semibold">职位描述（JD）</h4><p className="whitespace-pre-wrap wrap-anywhere text-sm">{job.description || "暂无职位描述。"}</p></div>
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
