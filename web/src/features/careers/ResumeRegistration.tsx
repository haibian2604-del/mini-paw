import { useState, type FormEvent } from "react";
import { Save, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, useLoad, type Document, type ResumeVersion } from "./api";

export function ResumeRegistration({ onSaved, onCancel }: { onSaved: (item: ResumeVersion) => void; onCancel: () => void }) {
  const [mode, setMode] = useState<"upload" | "catalog">("upload");
  const [file, setFile] = useState<File>();
  const [label, setLabel] = useState("");
  const [main, setMain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const catalog = useLoad<{ items: Document[] }>(mode === "catalog" ? "/api/documents" : undefined);
  const documents = catalog.data?.items.filter((item) => item.available) ?? [];

  function choose(next?: File) {
    if (!next || busy) return;
    if (!/\.(pdf|html|md)$/i.test(next.name) || !next.size || next.size > 10 * 1024 * 1024) {
      setFile(undefined);
      setError("请选择 10 MiB 以内的非空 PDF、HTML 或 Markdown 文件。");
      return;
    }
    setFile(next);
    setLabel(next.name.replace(/\.[^.]+$/, "").slice(0, 200));
    setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const { document_id, ...fields } = Object.fromEntries(new FormData(event.currentTarget));
    const metadata = { ...fields, label: label.trim(), is_default: main };
    setBusy(true);
    setError("");
    try {
      if (mode === "catalog") {
        onSaved(await api<ResumeVersion>("/api/resume-versions", "POST", { ...metadata, document_id }));
      } else if (file) {
        const body = new Blob([JSON.stringify({ ...metadata, filename: file.name }), "\n", file]);
        const response = await fetch("/api/resume-versions/upload", {
          method: "POST", headers: { "Content-Type": "application/octet-stream" }, body,
        });
        const data = await response.json();
        if (!response.ok) throw Error(data.error?.message ?? "保存失败");
        onSaved(data);
      }
    } catch (err) { setError(err instanceof Error ? err.message : "保存失败"); }
    finally { setBusy(false); }
  }

  return <form className="space-y-4" onSubmit={(event) => void save(event)}>
    <h2 className="pane-title">登记新版本</h2>
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      <div className="flex flex-wrap gap-2" aria-label="登记方式" role="group">
        <Button type="button" size="sm" variant={mode === "upload" ? "default" : "outline"} aria-pressed={mode === "upload"} onClick={() => { setMode("upload"); setError(""); }}>本地文件上传</Button>
        <Button type="button" size="sm" variant={mode === "catalog" ? "default" : "outline"} aria-pressed={mode === "catalog"} onClick={() => { setMode("catalog"); setError(""); }}>关联本地资料库</Button>
      </div>
      {mode === "upload" ? <label className="dashboard-empty cursor-pointer flex-col focus-within:ring-2 focus-within:ring-primary"
        onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); choose(event.dataTransfer.files[0]); }}>
        <Upload className="size-5 text-primary" />
        <span className="max-w-full wrap-anywhere text-center text-sm">{file ? `${file.name} · ${file.name.split(".").at(-1)?.toUpperCase()}` : "拖拽或选择 .pdf、.html、.md"}</span>
        <input className="sr-only" type="file" accept=".pdf,.html,.md" onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ""; }} />
      </label> : <div className="space-y-2">
        <ChoiceSelect aria-label="归档简历资料" name="document_id" required items={documents.map((item) => ({ value: item.id, label: item.relative_path }))} />
        {catalog.error && <p role="alert">{catalog.error} <Button type="button" variant="ghost" onClick={catalog.refresh}>重试</Button></p>}
        {!catalog.data && !catalog.error && <p role="status">正在读取资料…</p>}
        {catalog.data && !documents.length && <a className="work-link text-sm" href="#/documents">前往资料库归档 PDF 或 Markdown →</a>}
      </div>}
      <label className="grid gap-1 text-sm">版本名称<Input value={label} onChange={(event) => setLabel(event.target.value)} required maxLength={200} /></label>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <label className="grid gap-1 text-sm">目标岗位方向标签<Input name="direction" maxLength={120} placeholder="AI Agent 研发" /></label>
        <label className="grid gap-1 text-sm">版本号<Input name="version_number" maxLength={40} placeholder="v2.4" /></label>
      </div>
      <label className="grid gap-1 text-sm">迭代改动备注<Textarea name="notes" maxLength={2000} rows={3} /></label>
      <label className="flex items-center gap-3 text-sm"><Switch aria-label="设为默认主简历" checked={main} onCheckedChange={setMain} />设为默认主简历</label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={mode === "upload" ? !file : !documents.length}><Save />{busy ? "保存中…" : "保存简历版本"}</Button>
        <Button type="button" variant="outline" onClick={onCancel}>取消</Button>
      </div>
    </fieldset>
  </form>;
}
