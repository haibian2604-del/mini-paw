import { RefreshCw, Save } from "lucide-react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { api, changedFields, tagsFromInput, useLoad, type Document } from "@/features/careers/api";

function CatalogForm({ document, sources, onSaved }: {
  document?: Document; sources: { name: string }[]; onSaved: () => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setError("");
    try {
      const edited = {
        relative_path: String(values.get("path")),
        tags: tagsFromInput(String(values.get("tags")), document?.tags),
      };
      const fields = document ? changedFields(document, edited) : edited;
      if (Object.keys(fields).length > 0) {
        await api(document ? `/api/documents/${document.id}` : "/api/documents", document ? "PATCH" : "POST", fields);
      }
      onSaved();
    } catch (error) {
      setError(error instanceof Error ? error.message : "保存失败。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="grid gap-3 sm:grid-cols-2" onSubmit={save}>
      <label className="grid gap-1 text-sm">
        {document ? "源文件位置" : "选择本机文件"}
        <NativeSelect className="w-full" name="path" defaultValue={document?.relative_path ?? ""} required disabled={busy}>
          <option value="">选择文件</option>
          {document && !sources.some(({ name }) => name === document.relative_path) &&
            <option value={document.relative_path}>{document.relative_path} · 不可用</option>}
          {sources.map(({ name }) => <option key={name} value={name}>{name}</option>)}
        </NativeSelect>
      </label>
      <label className="grid gap-1 text-sm">
        标签（逗号分隔）
        <Input className="w-full" name="tags" defaultValue={document?.tags.join(", ") ?? ""} disabled={busy} />
      </label>
      {error && <p role="alert" className="text-destructive sm:col-span-2">{error}</p>}
      <Button type="submit" disabled={busy}><Save aria-hidden="true" />{busy ? "保存中…" : document ? "更新资料" : "归档资料"}</Button>
    </form>
  );
}

export function DocumentCatalog() {
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const sources = useLoad<{ items: { name: string }[] }>("/api/sources");
  const url = tag ? `/api/documents?q=${encodeURIComponent(q)}&tag=${encodeURIComponent(tag)}` : `/api/documents?q=${encodeURIComponent(q)}`;
  return <CatalogList url={url} sources={sources} q={q} tag={tag} setQ={setQ} setTag={setTag} />;
}

function CatalogList({ url, sources, q, tag, setQ, setTag }: {
  url: string; sources: ReturnType<typeof useLoad<{ items: { name: string }[] }>>;
  q: string; tag: string; setQ: (value: string) => void; setTag: (value: string) => void;
}) {
  const documents = useLoad<{ items: Document[] }>(url);
  return (
    <section className="work-pane mt-5 space-y-5" aria-labelledby="catalog-title">
      <h2 className="pane-title" id="catalog-title">资料归档</h2>
      {sources.data && <CatalogForm sources={sources.data.items} onSaved={documents.refresh} />}
      {sources.error && <p role="alert">{sources.error} <Button onClick={sources.refresh}><RefreshCw aria-hidden="true" />重试</Button></p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">文件名搜索<Input className="w-full" value={q} onChange={(event) => setQ(event.target.value)} /></label>
        <label className="grid gap-1 text-sm">标签筛选<Input className="w-full" value={tag} onChange={(event) => setTag(event.target.value)} /></label>
      </div>
      {!documents.data && !documents.error && <p role="status">正在读取归档…</p>}
      {documents.error && <p role="alert">{documents.error} <Button onClick={documents.refresh}><RefreshCw aria-hidden="true" />重试</Button></p>}
      {documents.data?.items.length === 0 && <p className="text-muted-foreground">没有匹配的归档资料。</p>}
      {documents.data?.items.map((document) => (
        <details key={document.id} className="rounded-lg border p-3">
          <summary className="cursor-pointer wrap-anywhere">{document.relative_path} · {document.available ? "可用" : "源文件不可用，请重新关联"}</summary>
          <div className="mt-3"><CatalogForm key={document.relative_path + document.tags.join(",")} document={document}
            sources={sources.data?.items ?? []} onSaved={documents.refresh} /></div>
        </details>
      ))}
    </section>
  );
}
