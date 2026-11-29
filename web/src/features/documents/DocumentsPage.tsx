import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, ChevronRight, FolderInput, Pencil, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, type Document } from "@/features/careers/api";
import { exampleDocuments } from "@/features/workspace/examples";
import type { ConfirmedSource } from "./SourcePicker";

type LocalFile = { name: string; format: "pdf" | "md"; updated_at?: number; size?: number };
type DocumentRow = Document & { folder_id?: string | null; display_name?: string | null; trashed_at?: string | null };
export type Folder = { id: string; parent_id: string | null; name: string; document_count: number };
type Chunk = { index: number; characters: number; text: string };
type ChunkList = { items: Chunk[]; truncated: boolean };
type Choice = Chunk & { name: string };
export const ROOT_FOLDER_ID = "00000000-0000-4000-8000-0000000000f0";
export const exampleFolders: Folder[] = [
  { id: ROOT_FOLDER_ID, parent_id: null, name: "全部文档", document_count: 3 },
  { id: "folder-1", parent_id: ROOT_FOLDER_ID, name: "产品设计", document_count: 2 },
  { id: "folder-2", parent_id: "folder-1", name: "访谈记录", document_count: 1 },
  { id: "folder-3", parent_id: ROOT_FOLDER_ID, name: "学习笔记", document_count: 0 },
];

export function folderRows(folders: Folder[]): { folder: Folder; depth: number }[] {
  const byParent = new Map<string, Folder[]>();
  for (const folder of folders) byParent.set(folder.parent_id ?? "", [...(byParent.get(folder.parent_id ?? "") ?? []), folder]);
  const rows: { folder: Folder; depth: number }[] = [];
  const walk = (id: string, depth: number) => {
    for (const folder of (byParent.get(id) ?? []).sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"))) {
      rows.push({ folder, depth });
      walk(folder.id, depth + 1);
    }
  };
  const root = folders.find((folder) => folder.parent_id === null);
  if (root) {
    rows.push({ folder: root, depth: 0 });
    walk(root.id, 1);
  }
  return rows;
}

export function folderPath(folders: Folder[], current: string): Folder[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const path: Folder[] = [];
  let id: string | null = current;
  while (id) {
    const folder = byId.get(id);
    if (!folder) return [];
    path.unshift(folder);
    id = folder.parent_id;
  }
  return path;
}

export function movableTargets(folders: Folder[], id: string): Folder[] {
  const blocked = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) if (folder.parent_id && blocked.has(folder.parent_id) && !blocked.has(folder.id)) {
      blocked.add(folder.id);
      changed = true;
    }
  }
  return folders.filter((folder) => !blocked.has(folder.id));
}

export const importUrl = (name: string, folderId: string) =>
  `/api/sources/import?name=${encodeURIComponent(name)}&folder_id=${encodeURIComponent(folderId)}`;
export const archiveUrl = (folderId: string) => `/api/documents?verify_chunks=true&folder_id=${encodeURIComponent(folderId)}`;
export const trashUrl = (folderId: string) => `/api/documents?trash=1&folder_id=${encodeURIComponent(folderId)}`;
const docName = (document: DocumentRow) => document.display_name ?? document.relative_path;
const tabs = [
  { id: "all", label: "全部资料" }, { id: "archived", label: "已归档 · 可引用" }, { id: "new", label: "待归档新文件" },
];

export function DocumentsPage({ preview, onContinue }: {
  preview: boolean; onContinue: (target: "brief" | "chat", sources: ConfirmedSource[]) => void;
}) {
  const [files, setFiles] = useState<LocalFile[]>(preview ? [...exampleDocuments] : []);
  const [catalog, setCatalog] = useState<DocumentRow[]>(preview ? exampleDocuments.map(({ name }, index) => ({
    id: String(index), relative_path: name, tags: [], available: true,
  })) : []);
  const [folders, setFolders] = useState<Folder[]>(preview ? exampleFolders : []);
  const [current, setCurrent] = useState(ROOT_FOLDER_ID);
  const [dialog, setDialog] = useState<{ kind: "create" } | { kind: "rename"; folder: Folder } | { kind: "move"; folder: Folder }>();
  const [folderName, setFolderName] = useState("");
  const [moveTarget, setMoveTarget] = useState(ROOT_FOLDER_ID);
  const [scanBusy, setScanBusy] = useState(!preview);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState("all");
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState("");
  const [expanded, setExpanded] = useState<string>();
  const [tagEditor, setTagEditor] = useState<string>();
  const [newTag, setNewTag] = useState("");
  const [chunks, setChunks] = useState<Record<string, ChunkList>>({});
  const [selected, setSelected] = useState<Choice[]>([]);
  const [confirmation, setConfirmation] = useState<{ target: "brief" | "chat"; choices: Choice[] }>();
  const [showTrash, setShowTrash] = useState(false);
  const [trashItems, setTrashItems] = useState<DocumentRow[]>([]);
  const [restoreForm, setRestoreForm] = useState<{ document: DocumentRow; folderId: string; name: string }>();
  const fileInput = useRef<HTMLInputElement>(null);

  async function scan(signal?: AbortSignal) {
    setScanBusy(true); setError(""); setNotice("");
    try {
      const [local, archived, tree] = await Promise.all([
        api<{ items: LocalFile[] }>("/api/sources", "GET", undefined, signal),
        api<{ items: DocumentRow[] }>("/api/documents", "GET", undefined, signal),
        api<{ items: Folder[] }>("/api/document-folders", "GET", undefined, signal),
      ]);
      if (signal?.aborted) return;
      setFiles(local.items); setCatalog(archived.items); setFolders(tree.items);
      setChunks({}); setExpanded(undefined); setSelected([]);
    } catch (problem) {
      if (!signal?.aborted) setError(problem instanceof Error ? problem.message : "扫描失败");
    } finally { if (!signal?.aborted) setScanBusy(false); }
  }

  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    void scan(controller.signal);
    return () => controller.abort();
  }, [preview]);

  // 回收站视图：当前文件夹的已回收资料；切目录或开关时重读。
  useEffect(() => {
    if (preview || !showTrash) return;
    const controller = new AbortController();
    setBusy(true); setError("");
    api<{ items: DocumentRow[] }>(trashUrl(current), "GET", undefined, controller.signal)
      .then((page) => { if (!controller.signal.aborted) setTrashItems(page.items); })
      .catch((problem) => { if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : "读取回收站失败"); })
      .finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [preview, showTrash, current]);

  function submitRestore() {
    if (!restoreForm || preview) return;
    const form = restoreForm;
    void run(async () => {
      const body: { folder_id?: string; display_name?: string } = { display_name: form.name.trim() };
      if (form.folderId && form.folderId !== (form.document.folder_id ?? ROOT_FOLDER_ID)) body.folder_id = form.folderId;
      await api(`/api/documents/${encodeURIComponent(form.document.id)}/restore`, "POST", body);
      setRestoreForm(undefined);
      await scan();
      setNotice("已恢复资料。");
    });
  }

  async function run(action: () => Promise<void>) {
    setBusy(true); setError(""); setNotice("");
    try { await action(); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "操作失败"); }
    finally { setBusy(false); }
  }

  async function upload(input: FileList) {
    if (preview || busy || scanBusy || !input.length) return;
    await run(async () => {
      const failures: string[] = [];
      for (const file of Array.from(input)) {
        try {
          if (!/\.(md|pdf)$/i.test(file.name) || !file.size || file.size > 10 * 1024 * 1024) throw Error("请选择 10 MiB 以内的 PDF 或 Markdown");
          const response = await fetch(importUrl(file.name, current), {
            method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file,
          });
          if (!response.ok) throw Error((await response.json())?.error?.message ?? "上传失败");
        } catch (problem) { failures.push(`${file.name}：${problem instanceof Error ? problem.message : "上传失败"}`); }
      }
      await scan();
      if (failures.length) setError(failures.join("；"));
      else setNotice("文件已添加到当前文件夹。");
    });
  }

  function submitDialog() {
    if (!dialog) return;
    void run(async () => {
      if (dialog.kind === "create") await api("/api/document-folders", "POST", { parent_id: current, name: folderName.trim() });
      else if (dialog.kind === "rename") await api(`/api/document-folders/${encodeURIComponent(dialog.folder.id)}`, "PATCH", { name: folderName.trim() });
      else await api(`/api/document-folders/${encodeURIComponent(dialog.folder.id)}`, "PATCH", { parent_id: moveTarget });
      setDialog(undefined); setFolderName("");
      await scan();
    });
  }

  function removeFolder(folder: Folder) {
    void run(async () => {
      await api(`/api/document-folders/${encodeURIComponent(folder.id)}`, "DELETE");
      if (current === folder.id) setCurrent(ROOT_FOLDER_ID);
      await scan();
    });
  }

  async function loadChunks(document: DocumentRow) {
    if (chunks[document.id]) return chunks[document.id];
    const example = preview ? exampleDocuments.find((item) => item.name === document.relative_path) : undefined;
    const result = preview ? { items: example ? [{ index: 1, text: example.text, characters: Array.from(example.text).length }] : [], truncated: false } :
      await api<ChunkList>(`/api/documents/${encodeURIComponent(document.id)}/chunks`);
    setChunks((previous) => ({ ...previous, [document.id]: result }));
    return result;
  }

  function choose(name: string, checked: boolean, chunk?: Chunk) {
    if (!checked) { setSelected((items) => items.filter((item) => item.name !== name)); return; }
    if (!chunk) return;
    if (selected.length >= 4 && !selected.some((item) => item.name === name)) {
      setNotice("本轮最多选择 4 份文件，请先移除一份。");
      return;
    }
    setSelected((items) => [...items.filter((item) => item.name !== name), { ...chunk, name }]);
  }

  function updateTags(document: DocumentRow, tags: string[]) {
    void run(async () => {
      const updated = await api<Document>(`/api/documents/${encodeURIComponent(document.id)}`, "PATCH", { tags });
      setCatalog((items) => items.map((item) => item.id === updated.id ? updated : item));
      if (tag && !catalog.some((item) => item.id !== updated.id && item.tags.includes(tag)) && !tags.includes(tag)) setTag("");
      setTagEditor(undefined); setNewTag("");
    });
  }

  const byName = new Map(catalog.map((item) => [item.relative_path, item]));
  const names = [...new Set([...files.map((item) => item.name), ...byName.keys()])];
  const localByName = new Map(files.map((item) => [item.name, item]));
  const tags = [...new Set(catalog.flatMap((item) => item.tags))].sort();
  // 当前文件夹的资料 + 未归档文件；其他文件夹的资料不出现，避免待归档列表误报。
  const inCurrent = (document?: DocumentRow) => !document || (document.folder_id ?? ROOT_FOLDER_ID) === current;
  const visible = names.filter((name) => {
    const document = byName.get(name);
    return inCurrent(document) && name.toLowerCase().includes(query.trim().toLowerCase()) && (!tag || document?.tags.includes(tag)) &&
      (tab === "all" || (tab === "archived" ? document?.available && localByName.has(name) : !document));
  });
  const tokenEstimate = selected.reduce((total, item) => total + Math.ceil(
    (item.text.match(/[\u3400-\u9fff]/g)?.length ?? 0) * 0.75 + item.characters / 4,
  ), 0);
  const blocked = busy || scanBusy;

  return <div className="space-y-4" onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
    onDrop={(event) => { if (event.dataTransfer.files.length) { event.preventDefault(); void upload(event.dataTransfer.files); } }}>
    <header className="prompt-header">
      <div><h2 className="text-3xl font-semibold tracking-tight">文档资料</h2><p className="text-sm text-muted-foreground">扫描、归档与选取 PDF / Markdown 片段。</p></div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={preview || blocked} onClick={() => void scan()}><RefreshCw className={scanBusy ? "motion-safe:animate-spin" : ""} />{scanBusy ? "扫描中…" : "扫描本机目录"}</Button>
        <Button disabled={preview || blocked} onClick={() => fileInput.current?.click()}><Plus />添加文件</Button>
        <input type="file" hidden ref={fileInput} multiple accept=".md,.pdf" onChange={(event) => {
          const input = event.currentTarget;
          if (input.files) void upload(input.files).finally(() => { input.value = ""; });
        }} />
      </div>
    </header>
    {error && <p role="alert" className="text-sm text-destructive wrap-anywhere">{error}</p>}
    {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
    <div className="grid items-start gap-4 lg:grid-cols-12">
      <aside className="prompt-card prompt-panel space-y-3 lg:col-span-3" aria-label="文件夹">
        <div className="pane-heading"><h3 className="pane-title">文件夹</h3>
          <Button size="sm" variant="ghost" disabled={preview || blocked} onClick={() => { setFolderName(""); setDialog({ kind: "create" }); }}><Plus />新建文件夹</Button>
        </div>
        <ul>{folderRows(folders).map(({ folder, depth }) => {
          const here = folder.id === current;
          const leaf = !folders.some((item) => item.parent_id === folder.id);
          return <li key={folder.id} className="flex items-center gap-1 py-0.5" style={{ paddingLeft: depth * 12 }}>
            <button type="button" className={`min-w-0 flex-1 rounded-lg px-2 py-1 text-left text-sm hover:bg-muted ${here ? "bg-muted font-medium" : ""}`}
              aria-current={here || undefined} onClick={() => setCurrent(folder.id)}>
              <span className="truncate">{folder.name}</span>
              <span className="ml-1 text-xs text-muted-foreground">{folder.document_count}</span>
            </button>
            {folder.id !== ROOT_FOLDER_ID && <>
              <Button size="icon-sm" variant="ghost" aria-label={`改名 ${folder.name}`} disabled={preview || blocked}
                onClick={() => { setFolderName(folder.name); setDialog({ kind: "rename", folder }); }}><Pencil /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={`移动 ${folder.name}`} disabled={preview || blocked}
                onClick={() => { setMoveTarget(ROOT_FOLDER_ID); setDialog({ kind: "move", folder }); }}><FolderInput /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={`删除 ${folder.name}`} disabled={preview || blocked || folder.document_count > 0 || !leaf}
                onClick={() => removeFolder(folder)}><Trash2 /></Button>
            </>}
          </li>;
        })}</ul>
      </aside>
      <section className="prompt-card min-w-0 space-y-3 lg:col-span-6" aria-label="统一资料库" aria-busy={scanBusy}>
        <nav aria-label="当前位置" className="flex flex-wrap items-center gap-1 text-sm">
          {folderPath(folders, current).map((folder, index, all) => index === all.length - 1
            ? <span key={folder.id} className="font-medium" aria-current="page">{folder.name}</span>
            : <Button key={folder.id} size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setCurrent(folder.id)}>{folder.name}</Button>)}
        </nav>
        <h3 className="pane-title">统一资料库</h3>
        <div className="prompt-filter space-y-2">
          <div className="flex flex-wrap gap-2">
            {!showTrash && tabs.map(({id, label}) => <Button key={id} size="sm" className="rounded-full" variant={tab === id ? "default" : "outline"} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</Button>)}
            <Button size="sm" className="rounded-full" variant={showTrash ? "default" : "outline"} aria-pressed={showTrash}
              disabled={preview || blocked} onClick={() => setShowTrash((value) => !value)}>回收站</Button>
          </div>
          {!showTrash && <>
            <div className="relative"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input className="bg-white pl-9" aria-label="搜索文件名" placeholder="搜索文件名" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
            {!!tags.length && <div className="flex flex-wrap gap-1.5">{tags.map((value) => <Button key={value} size="sm" className="max-w-full rounded-full" variant={tag === value ? "default" : "ghost"} aria-pressed={tag === value} onClick={() => setTag(tag === value ? "" : value)}><span className="truncate">#{value}</span></Button>)}</div>}
          </>}
        </div>
        {showTrash
          ? (!trashItems.length && <p role="status" className="dashboard-empty text-sm">回收站是空的。</p>)
          : (!visible.length && <p role="status" className="dashboard-empty text-sm">{scanBusy ? "正在扫描本机目录…" : names.length ? "没有匹配的资料。" : "暂无资料，可点击「添加文件」或拖入 PDF / Markdown。"}</p>)}
        {showTrash ? <ul className="divide-y">{trashItems.map((document) => (
          <li key={document.id} className="flex flex-wrap items-center gap-2 py-3">
            <span className="resume-format resume-format-md">{docName(document).toLowerCase().endsWith(".pdf") ? "PDF" : "MD"}</span>
            <div className="min-w-32 flex-1">
              <p className="font-medium wrap-anywhere">{docName(document)}</p>
              {document.trashed_at && <p className="text-xs text-muted-foreground">移入回收站 · {new Date(document.trashed_at).toLocaleDateString("zh-CN")}</p>}
            </div>
            <Button size="sm" variant="outline" disabled={preview || blocked} aria-label={`恢复 ${docName(document)}`}
              onClick={() => setRestoreForm({ document, folderId: document.folder_id ?? ROOT_FOLDER_ID, name: docName(document) })}>
              恢复</Button>
          </li>
        ))}</ul> : <ul className="divide-y">{visible.map((name) => {
          const document = byName.get(name);
          const local = localByName.get(name);
          const available = !!(document?.available && local);
          const choice = selected.find((item) => item.name === name);
          const format = local?.format ?? (name.toLowerCase().endsWith(".pdf") ? "pdf" : "md");
          return <li key={name} className="space-y-2 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Checkbox aria-label={`选取 ${name}`} checked={!!choice} disabled={blocked || !available} onCheckedChange={(checked) => {
                if (!checked) choose(name, false);
                else if (document && selected.length >= 4) setNotice("本轮最多选择 4 份文件，请先移除一份。");
                else if (document) void run(async () => {
                  const result = await loadChunks(document);
                  if (!result.items.length) throw Error("此文件没有可选文字片段");
                  choose(name, true, result.items[0]);
                });
              }} />
              {available && document && <Button size="icon-sm" variant="ghost" disabled={blocked} aria-label={`切片 ${name}`} aria-expanded={expanded === name} onClick={() => {
                if (expanded === name) setExpanded(undefined);
                else void run(async () => { await loadChunks(document); setExpanded(name); });
              }}>{expanded === name ? <ChevronDown /> : <ChevronRight />}</Button>}
              <span className={`resume-format resume-format-${format}`}>{format.toUpperCase()}</span>
              <div className="min-w-32 flex-1">
                <p className="font-medium wrap-anywhere">{name}</p>
                {(local?.size !== undefined || local?.updated_at !== undefined) && <p className="text-xs text-muted-foreground">
                  {local.size === undefined ? "" : `${(local.size / 1024).toLocaleString("zh-CN", { maximumFractionDigits: 1 })} KiB`}
                  {local.updated_at === undefined ? "" : ` · ${new Date(local.updated_at * 1000).toLocaleDateString("zh-CN")}`}</p>}
              </div>
              {document ? <span className="work-tag">{available ? "已归档 · 可用" : "原文件不可用"}</span> :
                <Button size="sm" disabled={preview || blocked} onClick={() => void run(async () => {
                  const archived = await api<DocumentRow>(archiveUrl(current), "POST", { relative_path: name });
                  setCatalog((items) => [...items, archived]); setNotice("已归档，可展开查看切片。");
                })}>一键归档</Button>}
            </div>
            {document && <div className="flex flex-wrap items-center gap-1.5 pl-6">
              {document.tags.map((value) => <span className="work-tag inline-flex max-w-full items-center gap-1 wrap-anywhere" key={value}>#{value}
                <button type="button" disabled={preview || blocked} aria-label={`移除标签 ${value}`} onClick={() => updateTags(document, document.tags.filter((item) => item !== value))}><X className="size-3" /></button></span>)}
              <Button size="sm" variant="ghost" disabled={preview || blocked || document.tags.length >= 20} aria-expanded={tagEditor === document.id} onClick={() => { setTagEditor(tagEditor === document.id ? undefined : document.id); setNewTag(""); }}><Plus />标签</Button>
              {tagEditor === document.id && <form className="flex flex-wrap gap-2" onSubmit={(event) => {
                event.preventDefault();
                const value = newTag.trim();
                if (value && !document.tags.includes(value)) updateTags(document, [...document.tags, value]);
              }}><Input aria-label="新标签" className="h-8 w-36" maxLength={40} value={newTag} onChange={(event) => setNewTag(event.target.value)} />
                <Button type="submit" size="sm" disabled={blocked || !newTag.trim() || document.tags.includes(newTag.trim())}>添加</Button></form>}
            </div>}
            {document && expanded === name && <div className="space-y-2 rounded-xl bg-muted p-3">
              {chunks[document.id]?.truncated && <p className="text-xs text-muted-foreground">预览前 64,000 字符。</p>}
              {!chunks[document.id]?.items.length && <p className="text-sm text-muted-foreground">没有可选文字片段。</p>}
              {chunks[document.id]?.items.map((chunk) => <details key={chunk.index} className="rounded-lg border bg-white p-2">
                <summary className="cursor-pointer text-sm">片段 {chunk.index} · {chunk.characters} 字符</summary>
                <p className="my-2 max-h-56 overflow-auto whitespace-pre-wrap wrap-anywhere text-xs">{chunk.text}</p>
                <label className="flex items-center gap-2 text-xs"><Checkbox checked={choice?.index === chunk.index} onCheckedChange={(checked) => choose(name, checked, chunk)} />选择此片段</label>
              </details>)}
            </div>}
          </li>;
        })}</ul>}
      </section>
      <aside className="prompt-card prompt-panel space-y-4 lg:col-span-3">
        <div className="pane-heading"><h3 className="pane-title">本轮选材</h3><span className="work-tag">已选 {selected.length} / 4</span></div>
        {selected.length ? <ul className="divide-y">{selected.map((item) => <li key={item.name} className="flex gap-2 py-2">
          <div className="min-w-0 flex-1"><p className="text-sm wrap-anywhere">{item.name}</p><p className="text-xs text-muted-foreground">片段 {item.index} · {item.characters} 字符</p></div>
          <Button size="icon-sm" variant="ghost" aria-label={`移除 ${item.name}`} onClick={() => choose(item.name, false)}><X /></Button>
        </li>)}</ul> : <div className="dashboard-empty text-center text-sm">从左侧勾选最多 4 份已归档资料。每份可替换为指定切片。</div>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
          <span>总片段数 {selected.length} · 预估 Token ≈ {tokenEstimate.toLocaleString("zh-CN")}</span>
          {!!selected.length && <Button size="sm" variant="ghost" onClick={() => setSelected([])}>清空</Button>}
        </div>
        <div className="grid gap-2">
          <Button className="h-auto min-h-9 whitespace-normal" disabled={blocked || !selected.length} onClick={() => setConfirmation({ target: "brief", choices: selected })}>查看待发送片段并生成简报 <ArrowRight /></Button>
          <Button variant="outline" disabled={preview || blocked || !selected.length} onClick={() => setConfirmation({ target: "chat", choices: selected })}>带入 AI 助手对话</Button>
        </div>
      </aside>
    </div>
    {confirmation && <Dialog open onOpenChange={(open) => { if (!open) setConfirmation(undefined); }}>
      <DialogContent className="sm:max-w-2xl" showCloseButton={false}>
        <DialogHeader><DialogTitle>确认待发送片段</DialogTitle><DialogDescription>请核对每份资料的文字，可编辑或移除片段。确认后进入下一步，发送由你发起。</DialogDescription></DialogHeader>
        <div className="max-h-[55dvh] space-y-3 overflow-y-auto">
          {confirmation.choices.map((item) => <div key={item.name} className="space-y-1 rounded-xl border p-3">
            <label className="block text-sm wrap-anywhere">{item.name} · 片段 {item.index}
              <Textarea rows={4} value={item.text} onChange={(event) => setConfirmation({
                ...confirmation, choices: confirmation.choices.map((choice) => choice.name === item.name ? { ...choice, text: event.target.value } : choice),
              })} /></label>
            <div className="flex items-center justify-between gap-2"><span className={Array.from(item.text).length > 4000 ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>{Array.from(item.text).length} / 4,000 字符</span>
              <Button size="sm" variant="ghost" onClick={() => setConfirmation({ ...confirmation, choices: confirmation.choices.filter((choice) => choice.name !== item.name) })}>移除</Button></div>
          </div>)}
        </div>
        <DialogFooter><Button variant="outline" onClick={() => setConfirmation(undefined)}>返回</Button>
          <Button disabled={!confirmation.choices.length || confirmation.choices.some(({text}) => !text.trim() || Array.from(text).length > 4000)} onClick={() => {
            onContinue(confirmation.target, confirmation.choices.map(({name, text}, index) => ({ name, text, source_id: `S${index + 1}` })));
          }}>{confirmation.target === "brief" ? "确认并进入简报" : "确认并带入对话"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
    {dialog && <Dialog open onOpenChange={(open) => { if (!open) setDialog(undefined); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{dialog.kind === "create" ? "新建文件夹" : dialog.kind === "rename" ? "重命名文件夹" : "移动文件夹"}</DialogTitle>
          <DialogDescription>{dialog.kind === "move" ? `选择「${dialog.folder.name}」的目标位置，将包含其子文件夹。` : "同级文件夹名称需唯一，1–60 个字符。"}</DialogDescription>
        </DialogHeader>
        {dialog.kind === "move"
          ? <select className="flex h-9 w-full rounded-md border border-input bg-white px-3 text-sm" aria-label="目标文件夹"
              value={moveTarget} onChange={(event) => setMoveTarget(event.currentTarget.value)}>
              {movableTargets(folders, dialog.folder.id).map((folder) =>
                <option key={folder.id} value={folder.id}>{folder.parent_id === null ? folder.name : `· ${folder.name}`}</option>)}
            </select>
          : <Input aria-label="文件夹名称" maxLength={60} value={folderName} autoFocus
              onChange={(event) => setFolderName(event.currentTarget.value)} />}
        <DialogFooter><Button variant="outline" onClick={() => setDialog(undefined)}>取消</Button>
          <Button disabled={busy || (dialog.kind === "move" ? moveTarget === dialog.folder.id : !folderName.trim())} onClick={submitDialog}>
            {dialog.kind === "create" ? "创建" : dialog.kind === "rename" ? "保存" : "移动"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
    {restoreForm && <Dialog open onOpenChange={(open) => { if (!open) setRestoreForm(undefined); }}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>恢复资料</DialogTitle>
          <DialogDescription>恢复使用原 ID 与已生成的版本；目标文件夹已有同名资料时请改名或换目录。</DialogDescription>
        </DialogHeader>
        {error && <p role="alert" className="text-sm text-destructive wrap-anywhere">{error}</p>}
        <select className="flex h-9 w-full rounded-md border border-input bg-white px-3 text-sm" aria-label="目标文件夹"
          value={restoreForm.folderId}
          onChange={(event) => setRestoreForm({ ...restoreForm, folderId: event.currentTarget.value })}>
          {folderRows(folders).map(({ folder }) => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
        </select>
        <Input aria-label="资料名称" maxLength={120} value={restoreForm.name} autoFocus
          onChange={(event) => setRestoreForm({ ...restoreForm, name: event.currentTarget.value })} />
        <DialogFooter><Button variant="outline" onClick={() => { setRestoreForm(undefined); setError(""); }}>取消</Button>
          <Button disabled={busy || !restoreForm.name.trim()} onClick={submitRestore}>恢复</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </div>;
}
