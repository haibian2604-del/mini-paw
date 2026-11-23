import { Download, Eye, RefreshCw, Save, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { api, useLoad, type Document, type ResumePreviewData, type ResumeVersion } from "./api";
import { formatCareerTime } from "./time";

function ResumePreview({ version, close }: { version: ResumeVersion; close: () => void }) {
  const preview = useLoad<ResumePreviewData>(`/api/resume-versions/${version.id}/preview`);
  return (
    <section className="space-y-2 border-t pt-4" aria-label="简历片段">
      <div className="pane-heading">
        <h3 className="wrap-anywhere font-medium">{version.label} · 本机片段</h3>
        <Button variant="outline" size="sm" onClick={close}><X aria-hidden="true" />关闭预览</Button>
      </div>
      {!preview.data && !preview.error && <p role="status">正在读取片段…</p>}
      {preview.error && <p role="alert">{preview.error} <Button variant="outline" onClick={preview.refresh}><RefreshCw aria-hidden="true" />重试</Button></p>}
      {preview.data && <>
        <pre tabIndex={0} className="max-h-96 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-md border p-3 text-sm">
          {preview.data.text || "此版本没有可预览的文字。"}
        </pre>
        {preview.data.truncated && <p className="text-sm text-muted-foreground">仅展示前 4,000 字符。</p>}
      </>}
    </section>
  );
}

export function Resumes() {
  const versions = useLoad<{ items: ResumeVersion[] }>("/api/resume-versions");
  const catalog = useLoad<{ items: Document[] }>("/api/documents");
  const [selected, setSelected] = useState<ResumeVersion | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const documents = catalog.data?.items.filter((document) => document.available) ?? [];

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError("");
    try {
      await api<ResumeVersion>("/api/resume-versions", "POST", fields);
      form.reset();
      versions.refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "保存失败。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="work-grid">
      <section className="work-pane min-w-0 space-y-4">
        <h2 className="pane-title">已保存版本</h2>
        {!versions.data && !versions.error && <p role="status">正在读取简历版本…</p>}
        {versions.error && <p role="alert">{versions.error} <Button variant="outline" onClick={versions.refresh}><RefreshCw aria-hidden="true" />重试</Button></p>}
        {versions.data?.items.length === 0 && <p className="text-muted-foreground">暂无简历版本。</p>}
        <ul className="divide-y">{versions.data?.items.map((version) => (
          <li key={version.id} className="space-y-2 wrap-anywhere py-3">
            <p className="font-medium">{version.label}</p>
            <p className="text-sm text-muted-foreground">
              {version.format.toUpperCase()} · <time dateTime={version.created_at}>{formatCareerTime(version.created_at)}</time>
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="sm" onClick={() => setSelected(version)} aria-expanded={selected?.id === version.id}>
                <Eye aria-hidden="true" />预览片段
              </Button>
              <a className="work-link" href={version.file_url} aria-label={`下载 ${version.label}`}><Download className="inline size-4" aria-hidden="true" /> 下载快照</a>
            </div>
          </li>
        ))}</ul>
        {selected && <ResumePreview key={selected.id} version={selected} close={() => setSelected(null)} />}
      </section>
      <section className="work-pane min-w-0 space-y-4">
        <div className="pane-heading">
          <h2 className="pane-title">登记简历</h2>
          <a className="work-link" href="#/documents">管理资料</a>
        </div>
        {!catalog.data && !catalog.error && <p role="status">正在读取资料…</p>}
        {catalog.error && <p role="alert">{catalog.error} <Button variant="outline" onClick={catalog.refresh}><RefreshCw aria-hidden="true" />重试</Button></p>}
        {catalog.data && documents.length === 0 && <p className="text-muted-foreground">请先在资料页归档可用的 PDF 或 Markdown 简历。</p>}
        {documents.length > 0 && (
          <form onSubmit={register}>
            <fieldset className="space-y-3" disabled={busy}>
              <label className="grid gap-1">版本名称<Input className="w-full" name="label" required maxLength={200} /></label>
              <label className="grid gap-1">简历原件
                <NativeSelect className="w-full min-w-0" name="document_id" required defaultValue="">
                  <option value="" disabled>请选择归档资料</option>
                  {documents.map((document) => <option key={document.id} value={document.id}>{document.relative_path}</option>)}
                </NativeSelect>
              </label>
              {error && <p role="alert" className="text-destructive">{error}</p>}
              <Button type="submit"><Save aria-hidden="true" />{busy ? "保存中…" : "保存简历版本"}</Button>
            </fieldset>
          </form>
        )}
      </section>
    </div>
  );
}
