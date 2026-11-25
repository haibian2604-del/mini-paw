import { Download, RefreshCw, Save, Sparkles, Square } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { readBriefEvents } from "@/features/briefs/stream";
import { api, type Job, type ResumeOptions, type ResumePreviewData, type ResumeVersion } from "./api";

export function ResumeSuggestions({ job, versions, onCreated }: {
  job: Job; versions: ResumeOptions; onCreated: (version: ResumeVersion) => void;
}) {
  const [versionId, setVersionId] = useState(() => {
    try { return sessionStorage.getItem(`mini-paw:resume-match:${job.id}`) ?? job.tracked_resume_id ?? job.latest_resume_id ?? ""; }
    catch { return ""; }
  });
  useEffect(() => {
    try { sessionStorage.removeItem(`mini-paw:resume-match:${job.id}`); } catch { /* Storage unavailable. */ }
  }, [job.id]);
  const [resumeExcerpt, setResumeExcerpt] = useState("");
  const [jobExcerpt, setJobExcerpt] = useState(Array.from(job.description).slice(0, 4000).join(""));
  const [label, setLabel] = useState("");
  const [output, setOutput] = useState("");
  const [result, setResult] = useState<string>();
  const [saved, setSaved] = useState<ResumeVersion>();
  const [reading, setReading] = useState(false);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const active = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!versionId) return;
    const controller = new AbortController();
    setReading(true);
    setResumeExcerpt("");
    setResult(undefined);
    setSaved(undefined);
    setOutput("");
    setError("");
    void api<ResumePreviewData>(`/api/resume-versions/${versionId}/preview`, "GET", undefined, controller.signal).then(
      (preview) => {
        if (!controller.signal.aborted) {
          setResumeExcerpt(preview.text);
          setStatus(preview.truncated ? "简历预览已截取为前 4,000 字符，请核对。" : "请核对本轮外发片段。");
        }
      },
      (error: unknown) => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "无法读取简历。"); },
    ).finally(() => { if (!controller.signal.aborted) setReading(false); });
    return () => controller.abort();
  }, [versionId]);
  useEffect(() => () => active.current?.abort(), []);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running || saving) return;
    const controller = new AbortController();
    active.current = controller;
    setRunning(true);
    setOutput("");
    setResult(undefined);
    setSaved(undefined);
    setError("");
    setStatus("正在生成简历建议，离开页面将停止生成。");
    try {
      const response = await fetch("/api/resume-suggestions/stream", {
        method: "POST", signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resume_version_id: versionId, job_id: job.id, resume_excerpt: resumeExcerpt, job_excerpt: jobExcerpt }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error?.message ?? "无法开始生成。");
      }
      if (!response.body) throw new Error("没有收到模型响应。");
      for await (const event of readBriefEvents(response.body)) {
        if (active.current !== controller) return;
        if (event.type === "delta") setOutput((previous) => previous + event.text);
        if (event.type === "error") throw new Error(event.message);
        if (event.type === "completed") {
          if (typeof event.result_markdown !== "string") throw new Error("建议正文不完整，请重试。");
          setResult(event.result_markdown);
          setOutput(event.result_markdown);
          setStatus("建议已生成，请编辑核对后确认另存。");
        }
      }
    } catch (error) {
      if (active.current === controller && !controller.signal.aborted) {
        setError(error instanceof Error ? error.message : "生成失败，请重试。");
        setStatus("");
      }
    } finally {
      if (active.current === controller) { active.current = null; setRunning(false); }
    }
  }

  function cancel() {
    active.current?.abort();
    active.current = null;
    setRunning(false);
    setOutput("");
    setResult(undefined);
    setStatus("已停止，本次没有创建简历版本。");
  }

  async function save() {
    if (!result?.trim() || saving) return;
    setSaving(true);
    setError("");
    try {
      const version = await api<ResumeVersion>("/api/resume-versions", "POST", {
        label, markdown: result, parent_version_id: versionId,
      });
      setSaved(version);
      setStatus("新版本已保存，可用于后续投递。");
      onCreated(version);
    } catch (error) { setError(error instanceof Error ? error.message : "保存失败，请重试。"); }
    finally { setSaving(false); }
  }

  const validExcerpt = (value: string) => Boolean(value.trim()) && Array.from(value).length <= 4000;
  return (
    <section className="work-pane space-y-4" aria-labelledby="suggestions-title">
      <h2 id="suggestions-title" className="pane-title">AI 简历修改建议</h2>
      <p className="text-sm text-muted-foreground">确认并生成时，云模型会收到下方职位和简历片段。建议经你核对后另存。</p>
      {versions.error && <p role="alert">{versions.error} <Button variant="outline" onClick={versions.refresh}><RefreshCw aria-hidden="true" />重试</Button></p>}
      {!versions.data && !versions.error && <p role="status">正在读取简历版本…</p>}
      {versions.data?.items.length === 0 && <a href="#/jobs/resumes" className="work-link">先登记简历版本</a>}
      <form className="space-y-4" onSubmit={generate}>
        <label className="grid gap-1">选用简历版本
          <ChoiceSelect value={versionId} required disabled={running || saving} onValueChange={(value) => {
            setVersionId(value);
            setResumeExcerpt("");
            setResult(undefined);
            setSaved(undefined);
            setOutput("");
            setError("");
            setStatus("");
            const version = versions.data?.items.find(({ id }) => id === value);
            setLabel(version ? `${version.label.slice(0, 180)} · 建议` : "");
          }} items={[{ value: "", label: "请选择" }, ...(versions.data?.items ?? []).map((version) => ({ value: version.id, label: version.label }))]} />
        </label>
        <div className="grid gap-4 lg:grid-cols-2">
          <label className="grid gap-1">本轮职位片段
            <Textarea className="min-h-32" value={jobExcerpt} disabled={running || saving}
              onChange={(event) => setJobExcerpt(event.target.value)} required />
            <span className="text-sm text-muted-foreground">{Array.from(jobExcerpt).length} / 4,000 字符</span>
          </label>
          <label className="grid gap-1">本轮简历片段
            <Textarea className="min-h-32" value={resumeExcerpt} disabled={reading || running || saving}
              onChange={(event) => setResumeExcerpt(event.target.value)} required />
            <span className="text-sm text-muted-foreground">{reading ? "读取本机片段中…" : `${Array.from(resumeExcerpt).length} / 4,000 字符`}</span>
          </label>
        </div>
        <div className="flex gap-3">
          <Button type="submit" disabled={!versionId || !validExcerpt(resumeExcerpt) || !validExcerpt(jobExcerpt) || reading || running || saving}><Sparkles aria-hidden="true" />确认并生成建议</Button>
          {running && <Button type="button" variant="outline" onClick={cancel}><Square aria-hidden="true" />停止建议生成</Button>}
        </div>
      </form>
      {status && <p role="status" className="text-sm text-muted-foreground">{status}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {running && <pre className="whitespace-pre-wrap wrap-anywhere rounded border p-3">{output}</pre>}
      {result !== undefined && (
        <div className="space-y-3 border-t pt-4">
          <label className="grid gap-1">新版本名称<Input className="w-full" value={label} maxLength={200} disabled={saving} onChange={(event) => { setLabel(event.target.value); setSaved(undefined); }} /></label>
          <label className="grid gap-1">确认后的 Markdown 简历
            <Textarea className="min-h-52" value={result} disabled={saving} onChange={(event) => { setResult(event.target.value); setSaved(undefined); }} />
          </label>
          <Button onClick={() => void save()} disabled={saving || !result.trim() || Array.from(result).length > 32000 || !label.trim() || Boolean(saved)}>
            <Save aria-hidden="true" />{saving ? "保存中…" : "确认另存为新版本"}
          </Button>
          {saved && <a className="work-link ml-3" href={saved.file_url}><Download className="inline size-4" aria-hidden="true" /> 下载新版本</a>}
        </div>
      )}
    </section>
  );
}
