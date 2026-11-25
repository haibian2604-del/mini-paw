import { useState, type FormEvent } from "react";
import { Save, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { api, statuses, type Job, type ResumeOptions } from "./api";

export function jdKeywords(text: string) {
  const expressions: [string, RegExp][] = [
    ["AI Agent", /\bagents?\b|智能体/i], ["FDE", /\bfde\b|forward deployed/i], ["LLM", /\bllm\b|大模型/i],
    ["RAG", /\brag\b|检索增强/i], ["Python", /\bpython\b/i], ["TypeScript", /\btypescript\b/i],
    ["React", /\breact\b/i], ["Java", /\bjava\b/i], ["SQL", /\bsql\b/i],
    ["Kubernetes", /\bkubernetes\b|\bk8s\b/i], ["系统设计", /架构|系统设计|system design/i],
  ];
  return expressions.filter(([, pattern]) => pattern.test(text)).map(([label]) => label);
}

function localInput(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export function JobTrackingForm({ job, versions, onSaved, onCancel }: {
  job?: Job; versions: ResumeOptions; onSaved: (job: Job) => void; onCancel: () => void;
}) {
  const [company, setCompany] = useState(job?.company ?? "");
  const [title, setTitle] = useState(job?.title ?? "");
  const [description, setDescription] = useState(job?.description ?? "");
  const [tags, setTags] = useState(job?.tags?.join(", ") ?? "");
  const [status, setStatus] = useState(job?.status ?? "to_apply");
  const [resume, setResume] = useState(job?.tracked_resume_id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  function extract() {
    const foundCompany = description.match(/^(?:公司(?:名称)?|company)\s*[:：]\s*(.+)$/im)?.[1].trim();
    const foundTitle = description.match(/^(?:岗位(?:名称)?|职位(?:名称)?|job title|role|title)\s*[:：]\s*(.+)$/im)?.[1].trim();
    if (!company.trim() && foundCompany) setCompany(foundCompany.slice(0, 200));
    if (!title.trim() && foundTitle) setTitle(foundTitle.slice(0, 200));
    const words = jdKeywords(description);
    if (words.length) setTags([...new Set([...tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean), ...words])].slice(0, 20).join(", "));
    setNote(foundCompany || foundTitle || words.length ? "已提取可识别字段，请核对。" : "可粘贴含「公司：」「岗位：」的 JD，或手动填写。");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const submitted = String(form.get("submitted_at") ?? "");
    const interview = String(form.get("interview_at") ?? "");
    const values = { company, title, description, tags: [...new Set(tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean))],
      status, tracked_resume_id: resume || null,
      url: String(form.get("url") ?? ""), notes: String(form.get("notes") ?? ""), channel: String(form.get("channel") ?? "") };
    const fields: Record<string, unknown> = job ? Object.fromEntries(Object.entries(values).filter(([key, value]) => {
      const original = job[key as keyof Job] ?? (key === "tags" ? [] : key === "tracked_resume_id" ? null : "");
      return JSON.stringify(value) !== JSON.stringify(original);
    })) : { ...values };
    if (!job || submitted !== localInput(job.submitted_at)) fields.submitted_at = submitted ? new Date(submitted).toISOString() : null;
    if (!job || interview !== localInput(job.interview_at)) fields.interview_at = interview ? new Date(interview).toISOString() : null;
    if (job && !Object.keys(fields).length) { onSaved(job); return; }
    setBusy(true); setError("");
    try { onSaved(await api<Job>(job ? `/api/jobs/${job.id}` : "/api/jobs", job ? "PATCH" : "POST", fields)); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "保存失败"); }
    finally { setBusy(false); }
  }

  return <form className="space-y-3" onSubmit={(event) => void save(event)}>
    <h2 className="pane-title">{job ? "编辑投递记录" : "登记投递"}</h2>
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">公司<Input required maxLength={200} value={company} onChange={(event) => setCompany(event.target.value)} /></label>
        <label className="grid gap-1 text-sm">岗位名称<Input required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      </div>
      <label className="grid gap-1 text-sm">岗位链接<Input name="url" type="url" defaultValue={job?.url} maxLength={2000} /></label>
      <label className="grid gap-1 text-sm">职位描述（JD）<Textarea name="description" rows={5} maxLength={20000} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
      <Button type="button" size="sm" variant="outline" disabled={!description.trim()} onClick={extract}><Sparkles />粘贴 JD 智能提取</Button>
      {note && <p role="status" className="text-xs text-muted-foreground">{note}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">进度<ChoiceSelect value={status} onValueChange={(value) => setStatus(value as Job["status"])} items={Object.entries(statuses).map(([value, label]) => ({ value, label }))} /></label>
        <label className="grid gap-1 text-sm">投递渠道<Input name="channel" defaultValue={job?.channel} maxLength={120} placeholder="官网、内推或招聘平台" /></label>
      </div>
      <label className="grid gap-1 text-sm">关联简历版本<ChoiceSelect value={resume} onValueChange={setResume}
        items={[{value:"",label:"稍后选择"}, ...(versions.data?.items ?? []).map(({id,label}) => ({value:id,label}))]} /></label>
      {versions.error && <p role="alert" className="text-xs">无法读取简历版本。<Button type="button" size="sm" variant="ghost" onClick={versions.refresh}>重试</Button></p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1 text-sm">投递日期<Input className="min-w-0" name="submitted_at" type="datetime-local" defaultValue={localInput(job?.submitted_at)} /></label>
        <label className="grid min-w-0 gap-1 text-sm">面试时间（可选）<Input className="min-w-0" name="interview_at" type="datetime-local" defaultValue={localInput(job?.interview_at)} /></label>
      </div>
      <label className="grid gap-1 text-sm">岗位标签（逗号分隔）<Input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="AI Agent, FDE" /></label>
      <label className="grid gap-1 text-sm">备注<Textarea name="notes" defaultValue={job?.notes} rows={3} maxLength={4000} /></label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2"><Button type="submit"><Save />{busy ? "保存中…" : "保存记录"}</Button><Button type="button" variant="outline" onClick={onCancel}>取消</Button></div>
    </fieldset>
  </form>;
}
