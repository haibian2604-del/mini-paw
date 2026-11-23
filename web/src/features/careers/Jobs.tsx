import { useState, type FormEvent } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Reminders } from "@/features/reminders/Reminders";
import { Applications } from "./Applications";
import { api, changedFields, statuses, useLoad, type Document, type Job, type JobDetail } from "./api";

function JobForm({ initial, onSaved }: { initial?: Job; onSaved: (job: Job) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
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
      onSaved(await api<Job>(initial ? `/api/jobs/${initial.id}` : "/api/jobs", initial ? "PATCH" : "POST", fields));
    } catch (error) {
      setError(error instanceof Error ? error.message : "保存失败。");
    } finally { setBusy(false); }
  }
  return (
    <form className="space-y-3" onSubmit={save}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">公司<input className="work-input" name="company" defaultValue={initial?.company} required maxLength={200} disabled={busy} /></label>
        <label className="grid gap-1">岗位名称<input className="work-input" name="title" defaultValue={initial?.title} required maxLength={200} disabled={busy} /></label>
      </div>
      <label className="grid gap-1">岗位链接<input className="work-input" type="url" name="url" defaultValue={initial?.url} maxLength={2000} disabled={busy} /></label>
      <label className="grid gap-1">职位描述<textarea className="work-input min-h-32" name="description" defaultValue={initial?.description} maxLength={20000} disabled={busy} /></label>
      <label className="grid gap-1">进度<select className="work-input" name="status" defaultValue={initial?.status ?? "to_apply"} disabled={busy}>
        {Object.entries(statuses).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
      <label className="grid gap-1">备注<textarea className="work-input" name="notes" defaultValue={initial?.notes} maxLength={4000} disabled={busy} /></label>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button type="submit" disabled={busy}>{busy ? "保存中…" : initial ? "保存岗位" : "创建岗位"}</Button>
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
      {catalog.error && <p role="alert">{catalog.error} <Button onClick={catalog.refresh}>重试</Button></p>}
      {catalog.data?.items.map((document) => (
        <label key={document.id} className="flex items-start gap-2 wrap-anywhere">
          <input type="checkbox" checked={selected.includes(document.id)} disabled={busy} onChange={(event) =>
            setSelected(event.target.checked ? [...selected, document.id] : selected.filter((id) => id !== document.id))} />
          {document.relative_path}{!document.available && " · 不可用"}
        </label>
      ))}
      {catalog.data?.items.length === 0 && <a className="work-link" href="#/documents">前往资料页归档文件</a>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button variant="outline" onClick={save} disabled={busy || !catalog.data}>保存资料关联</Button>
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
          <label className="text-sm">状态<select className="work-input ml-2" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">全部</option>
            {Object.entries(statuses).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select></label>
        </div>
        {list.error && <p role="alert">{list.error} <Button onClick={list.refresh}>重试</Button></p>}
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
  if (detail.error) return <p role="alert">{detail.error} <Button onClick={detail.refresh}>重试</Button></p>;
  if (!detail.data) return <p role="status">正在读取岗位详情…</p>;
  const job = detail.data;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between gap-3">
        <p className="wrap-anywhere text-lg font-medium">{job.company} · {job.title} <span className="work-tag">{statuses[job.status]}</span></p>
        <a className={buttonVariants({ variant: "outline" })} href="#/jobs">返回岗位列表</a>
      </div>
      <div className="work-grid">
        <section className="work-pane space-y-4"><h2 className="pane-title">岗位信息</h2>
          <JobForm initial={job} onSaved={detail.refresh} />
        </section>
        <JobDocuments key={job.id + JSON.stringify(job.documents)} job={job} onSaved={detail.refresh} />
      </div>
      <Applications job={job} onSaved={detail.refresh} />
      <Reminders jobId={job.id} />
    </div>
  );
}
