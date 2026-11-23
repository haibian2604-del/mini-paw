import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { api, useLoad, type Application, type JobDetail, type ResumeVersion } from "./api";
import { formatCareerTime, localTimeZone } from "./time";

export function Applications({ job, onSaved }: { job: JobDetail; onSaved: () => void }) {
  const versions = useLoad<{ items: ResumeVersion[] }>("/api/resume-versions");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { resume_version_id, submitted_at, notes } = Object.fromEntries(new FormData(event.currentTarget));
    const instant = new Date(String(submitted_at));
    if (Number.isNaN(instant.getTime())) {
      setError("请输入有效的本地日期和时间。");
      return;
    }

    setBusy(true);
    setError("");
    try {
      await api<Application>(`/api/jobs/${job.id}/applications`, "POST", {
        resume_version_id, notes, submitted_at: instant.toISOString(),
      });
      onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : "登记失败。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="work-pane space-y-4">
      <div className="pane-heading">
        <h2 className="pane-title">投递记录</h2>
        <a className="work-link" href="#/jobs/resumes">管理简历版本</a>
      </div>
      {job.applications.length === 0 && <p className="text-muted-foreground">暂无投递记录。</p>}
      {job.applications.length > 0 && <ul className="divide-y">
        {job.applications.map((record) => (
          <li className="space-y-1 wrap-anywhere py-3" key={record.id}>
            <a className="work-link" href={record.file_url}>下载 {record.resume_label}</a>
            <time className="block text-sm text-muted-foreground" dateTime={record.submitted_at}>
              {formatCareerTime(record.submitted_at)}
            </time>
            {record.notes && <p className="whitespace-pre-wrap">{record.notes}</p>}
          </li>
        ))}
      </ul>}
      {!versions.data && !versions.error && <p role="status">正在读取简历版本…</p>}
      {versions.error && <p role="alert">{versions.error} <Button variant="outline" onClick={versions.refresh}>重试</Button></p>}
      {versions.data?.items.length === 0 && <p className="text-muted-foreground">登记投递前，请先保存一份简历版本。</p>}
      {versions.data && versions.data.items.length > 0 && (
        <form onSubmit={save}>
          <fieldset className="space-y-3" disabled={busy}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid min-w-0 gap-1">投递版本
                <select className="work-input min-w-0" name="resume_version_id" defaultValue="" required>
                  <option value="" disabled>请选择版本</option>
                  {versions.data.items.map((version) => (
                    <option key={version.id} value={version.id}>
                      {version.label} · {formatCareerTime(version.created_at)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid min-w-0 gap-1 wrap-anywhere">投递时间（{localTimeZone()}）
                <input className="work-input min-w-0" type="datetime-local" name="submitted_at" required />
              </label>
            </div>
            <label className="grid gap-1">投递备注<textarea className="work-input" name="notes" maxLength={4000} /></label>
            {error && <p role="alert" className="text-destructive">{error}</p>}
            <Button type="submit">{busy ? "登记中…" : "登记投递"}</Button>
          </fieldset>
        </form>
      )}
    </section>
  );
}
