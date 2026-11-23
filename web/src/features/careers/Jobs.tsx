import { ArrowLeft, Link2, RefreshCw, Save } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/native-select";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Reminders } from "@/features/reminders/Reminders";
import { ResumeSuggestions } from "./ResumeSuggestions";
import { Applications } from "./Applications";
import { api, changedFields, mergePristineFields, statuses, useLoad, type Document, type Job, type JobDetail, type ResumeVersion } from "./api";

function jobFields(job?: Job) {
  return {
    company: job?.company ?? "", title: job?.title ?? "",
    url: job?.url ?? "", description: job?.description ?? "",
    status: job?.status ?? "to_apply", notes: job?.notes ?? "",
  };
}

function JobForm({ initial, onSaved }: { initial?: Job; onSaved: (job: Job) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const incoming = jobFields(initial);
  const [values, setValues] = useState(incoming);
  const baseline = useRef(incoming);
  useEffect(() => {
    const previous = baseline.current;
    baseline.current = incoming;
    setValues((edited) => mergePristineFields(previous, edited, incoming));
  }, [initial]);
  function edit(field: keyof typeof incoming, value: string) {
    setValues((previous) => ({ ...previous, [field]: value }));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const fields = initial ? changedFields(initial, values) : values;
      if (initial && Object.keys(fields).length === 0) {
        onSaved(initial);
        return;
      }
      const saved = await api<Job>(initial ? `/api/jobs/${initial.id}` : "/api/jobs", initial ? "PATCH" : "POST", fields);
      baseline.current = jobFields(saved);
      setValues(baseline.current);
      onSaved(saved);
    } catch (error) {
      setError(error instanceof Error ? error.message : "保存失败。");
    } finally { setBusy(false); }
  }
  return (
    <form className="space-y-3" onSubmit={save}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">公司<Input className="w-full" name="company" value={values.company} onChange={(event) => edit("company", event.target.value)} required maxLength={200} disabled={busy} /></label>
        <label className="grid gap-1">岗位名称<Input className="w-full" name="title" value={values.title} onChange={(event) => edit("title", event.target.value)} required maxLength={200} disabled={busy} /></label>
      </div>
      <label className="grid gap-1">岗位链接<Input className="w-full" type="url" name="url" value={values.url} onChange={(event) => edit("url", event.target.value)} maxLength={2000} disabled={busy} /></label>
      <label className="grid gap-1">职位描述<Textarea className="min-h-32" name="description" value={values.description} onChange={(event) => edit("description", event.target.value)} maxLength={20000} disabled={busy} /></label>
      <label className="grid gap-1">进度<NativeSelect className="w-full" name="status" value={values.status} onChange={(event) => edit("status", event.target.value)} disabled={busy}>
        {Object.entries(statuses).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </NativeSelect></label>
      <label className="grid gap-1">备注<Textarea className="w-full" name="notes" value={values.notes} onChange={(event) => edit("notes", event.target.value)} maxLength={4000} disabled={busy} /></label>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button type="submit" disabled={busy}><Save aria-hidden="true" />{busy ? "保存中…" : initial ? "保存岗位" : "创建岗位"}</Button>
    </form>
  );
}

function JobDocuments({ job, onSaved }: { job: JobDetail; onSaved: () => void }) {
  const catalog = useLoad<{ items: Document[] }>("/api/documents");
  const [selected, setSelected] = useState(job.documents.map(({ id }) => id));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(`/api/jobs/${job.id}/documents`, "PUT", { document_ids: selected });
      onSaved();
    } catch (error) { setError(error instanceof Error ? error.message : "关联失败。"); }
    finally { setBusy(false); }
  }
  return (
    <section className="work-pane space-y-3">
      <h2 className="pane-title">关联资料</h2>
      {!catalog.data && !catalog.error && <p role="status">正在读取资料…</p>}
      {catalog.error && <p role="alert">{catalog.error} <Button onClick={catalog.refresh}><RefreshCw aria-hidden="true" />重试</Button></p>}
      {catalog.data?.items.map((document) => (
        <label key={document.id} className="flex items-start gap-2 wrap-anywhere">
          <Checkbox checked={selected.includes(document.id)} disabled={busy} onCheckedChange={(checked) =>
            setSelected(checked ? [...selected, document.id] : selected.filter((id) => id !== document.id))} />
          {document.relative_path}{!document.available && " · 不可用"}
        </label>
      ))}
      {catalog.data?.items.length === 0 && <a className="work-link" href="#/documents">前往资料页归档文件</a>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button variant="outline" onClick={save} disabled={busy || !catalog.data}><Link2 aria-hidden="true" />保存资料关联</Button>
    </section>
  );
}

export function Jobs({ id }: { id?: string }) {
  const [status, setStatus] = useState("");
  const list = useLoad<{ items: Job[] }>(`/api/jobs${status ? "?status=" + status : ""}`);
  if (id) return <JobPage key={id} id={id} />;
  return (
    <div className="work-grid">
      <section className="work-pane space-y-4">
        <div className="pane-heading"><h2 className="pane-title">岗位列表</h2>
          <label className="text-sm">状态<NativeSelect className="ml-2 inline-block align-middle" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">全部</option>
            {Object.entries(statuses).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </NativeSelect></label>
        </div>
        {list.error && <p role="alert">{list.error} <Button onClick={list.refresh}><RefreshCw aria-hidden="true" />重试</Button></p>}
        {!list.data && !list.error && <p role="status">正在读取岗位…</p>}
        {list.data?.items.length === 0 && <p className="text-muted-foreground">暂无匹配岗位。</p>}
        <ul className="divide-y">{list.data?.items.map((job) => (
          <li className="flex justify-between gap-3 py-3" key={job.id}>
            <div className="min-w-0"><a className="work-link wrap-anywhere" href={`#/jobs/${job.id}`}>{job.title}</a><p className="text-sm text-muted-foreground wrap-anywhere">{job.company}</p></div>
            <span className="work-tag self-start">{statuses[job.status]}</span>
          </li>
        ))}</ul>
      </section>
      <section className="work-pane space-y-4"><h2 className="pane-title">登记岗位</h2>
        <JobForm onSaved={(job) => { window.location.hash = `/jobs/${job.id}`; }} />
      </section>
    </div>
  );
}

export function JobPage({ id }: { id: string }) {
  const detail = useLoad<JobDetail>(`/api/jobs/${encodeURIComponent(id)}`);
  const versionQuery = useLoad<{ items: ResumeVersion[] }>("/api/resume-versions");
  const [createdVersions, setCreatedVersions] = useState<ResumeVersion[]>([]);
  const versions = { ...versionQuery, data: versionQuery.data && {
    items: [...createdVersions, ...versionQuery.data.items.filter(
      (version) => !createdVersions.some(({ id }) => id === version.id),
    )],
  } };
  if (detail.error && !detail.data) return <p role="alert">{detail.error} <Button onClick={detail.refresh}><RefreshCw aria-hidden="true" />重试</Button></p>;
  if (!detail.data) return <p role="status">正在读取岗位详情…</p>;
  const job = detail.data;
  return (
    <div className="space-y-4">
      {detail.error && <p role="alert">{detail.error} <Button onClick={detail.refresh}><RefreshCw aria-hidden="true" />重试</Button></p>}
      <div className="flex flex-wrap justify-between gap-3">
        <p className="wrap-anywhere text-lg font-medium">{job.company} · {job.title} <span className="work-tag">{statuses[job.status]}</span></p>
        <a className={buttonVariants({ variant: "outline" })} href="#/jobs"><ArrowLeft aria-hidden="true" />返回岗位列表</a>
      </div>
      <div className="work-grid">
        <section className="work-pane space-y-4"><h2 className="pane-title">岗位信息</h2>
          <JobForm initial={job} onSaved={detail.refresh} />
        </section>
        <JobDocuments key={job.id + JSON.stringify(job.documents)} job={job} onSaved={detail.refresh} />
      </div>
      <Applications job={job} onSaved={detail.refresh} versions={versions} />
      <Reminders jobId={job.id} />
      <ResumeSuggestions key={job.id} job={job} versions={versions} onCreated={(version) => setCreatedVersions((previous) => [version, ...previous])} />
    </div>
  );
}
