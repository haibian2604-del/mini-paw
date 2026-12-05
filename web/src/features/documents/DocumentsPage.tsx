import { useEffect, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Clock, Folder, Layers, Pencil, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DrawerContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, type Document } from "@/lib/api";
import { BriefHistory, type BriefFilters } from "@/features/briefs/BriefPages";
import type { useBriefHistory } from "@/features/briefs/useBriefHistory";
import { exampleDocuments } from "@/features/workspace/examples";
import type { ConfirmedSource } from "./SourcePicker";

type LocalFile = { name: string; format: "pdf" | "md"; updated_at?: number; size?: number };
type DocumentRow = Document & { folder_id?: string | null; display_name?: string | null; trashed_at?: string | null };
export type Folder = { id: string; parent_id: string | null; name: string; document_count: number };
type Chunk = { index: number; characters: number; text: string };
type ChunkList = { items: Chunk[]; truncated: boolean };
type Choice = Chunk & { name: string };
export const ROOT_FOLDER_ID = "00000000-0000-4000-8000-0000000000f0";
// 聚合视图的界面筛选值；写接口一律换成根 ID（未分类）或真实文件夹 ID。
export const ALL_FOLDER_ID = "all";
export const uploadFolderId = (current: string) => (current === ALL_FOLDER_ID ? ROOT_FOLDER_ID : current);
export const exampleFolders: Folder[] = [
  { id: ROOT_FOLDER_ID, parent_id: null, name: "未分类", document_count: 3 },
  { id: "folder-1", parent_id: ROOT_FOLDER_ID, name: "产品设计", document_count: 2 },
  { id: "folder-2", parent_id: ROOT_FOLDER_ID, name: "访谈记录", document_count: 1 },
  { id: "folder-3", parent_id: ROOT_FOLDER_ID, name: "学习笔记", document_count: 0 },
];

// 文件夹已平铺为一级：根目录在最前，其余按名称排序，depth 仅为兼容旧调用方保留。
export function folderRows(folders: Folder[]): { folder: Folder; depth: number }[] {
  const root = folders.find((folder) => folder.parent_id === null);
  const named = folders
    .filter((folder) => folder.parent_id !== null && folder.id !== root?.id)
    .sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
  return [...(root ? [{ folder: root, depth: 0 }] : []), ...named.map((folder) => ({ folder, depth: 0 }))];
}

export const importUrl = (name: string, folderId: string) =>
  `/api/sources/import?name=${encodeURIComponent(name)}&folder_id=${encodeURIComponent(folderId)}`;
export const archiveUrl = (folderId: string) => `/api/documents?verify_chunks=true&folder_id=${encodeURIComponent(folderId)}`;
export const trashUrl = (folderId: string) => `/api/documents?trash=1&folder_id=${encodeURIComponent(folderId)}`;
const docName = (document: DocumentRow) => document.display_name ?? document.relative_path;
const tabs = [
  { id: "all", label: "全部资料", icon: Layers }, { id: "archived", label: "已归档 · 可引用", icon: CheckCircle2 }, { id: "new", label: "待归档新文件", icon: Clock },
];

export function DocumentsPage({ preview, onContinue, history, focusDocument, libraryTab, onLibraryTabChange, briefFilters, onBriefDetailOpenChange }: {
  preview: boolean; onContinue: (target: "brief" | "chat", sources: ConfirmedSource[]) => void;
  history: ReturnType<typeof useBriefHistory>;
  // 「最近工作 · 资料」深链：进入页面时定位到对应资料并打开预览。
  focusDocument?: string;
  // 资料类型（全部资料 / 简报历史）来自 URL 查询（唯一状态源，顶栏胶囊同源）；切换回调写回查询。
  libraryTab?: "docs" | "briefs";
  onLibraryTabChange?: (tab: "docs" | "briefs") => void;
  // 简报历史的搜索/筛选由 App 层持有，深链详情返回后原样恢复。
  briefFilters?: BriefFilters;
  // 嵌入简报详情开关上报：App 用它隐藏顶栏的资料类型分段条。
  onBriefDetailOpenChange?: (open: boolean) => void;
}) {
  const [files, setFiles] = useState<LocalFile[]>(preview ? [...exampleDocuments] : []);
  const [catalog, setCatalog] = useState<DocumentRow[]>(preview ? exampleDocuments.map(({ name }, index) => ({
    id: String(index), relative_path: name, tags: [], available: true, folder_id: ROOT_FOLDER_ID,
  })) : []);
  const [folders, setFolders] = useState<Folder[]>(preview ? exampleFolders : []);
  const [current, setCurrent] = useState(ALL_FOLDER_ID);
  const [dialog, setDialog] = useState<{ kind: "create" } | { kind: "rename"; folder: Folder }>();
  const [folderName, setFolderName] = useState("");
  const [drawer, setDrawer] = useState(false);
  const [scanBusy, setScanBusy] = useState(!preview);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState("all");
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState("");
  // 资料类型切换：全部资料 / 简报历史（两态列表与预览列共用一页布局）。
  const [localLibrary, setLocalLibrary] = useState<"docs" | "briefs">("docs");
  const library = libraryTab ?? localLibrary;
  const setLibrary = onLibraryTabChange ?? setLocalLibrary;
  const currentFolder = folders.find((folder) => folder.id === current && folder.id !== ROOT_FOLDER_ID);
  const [folderToDelete, setFolderToDelete] = useState<Folder>();
  // 当前预览的资料（按 relative_path）；行点击切换，预览列只显示这一份。
  const [expanded, setExpanded] = useState<string>();
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const previewRequest = useRef(0);
  const previewTitle = useRef<HTMLHeadingElement>(null);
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
      // 当前目录被外部删除时回到聚合视图，避免停留在不存在的目录上。
      setCurrent((value) => value === ALL_FOLDER_ID || value === ROOT_FOLDER_ID || tree.items.some((folder) => folder.id === value) ? value : ALL_FOLDER_ID);
      previewRequest.current++; setPreviewLoading(false); setPreviewError("");
      setChunks({}); setExpanded(undefined);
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

  // 回收站视图跟随当前筛选：聚合视图查全库回收记录，其余目录查本目录的回收记录。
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
      const target = uploadFolderId(current);
      const failures: string[] = [];
      for (const file of Array.from(input)) {
        try {
          if (!/\.(md|pdf)$/i.test(file.name) || !file.size || file.size > 10 * 1024 * 1024) throw Error("请选择 10 MiB 以内的 PDF 或 Markdown");
          const response = await fetch(importUrl(file.name, target), {
            method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file,
          });
          if (!response.ok) throw Error((await response.json())?.error?.message ?? "上传失败");
        } catch (problem) { failures.push(`${file.name}：${problem instanceof Error ? problem.message : "上传失败"}`); }
      }
      await scan();
      if (failures.length) setError(failures.join("；"));
      else setNotice(target === ROOT_FOLDER_ID ? "文件已添加到「未分类」。" : "文件已添加到当前文件夹。");
    });
  }

  function submitDialog() {
    if (!dialog) return;
    void run(async () => {
      // 文件夹一律平铺在根目录下；改名接口只接受 name。
      if (dialog.kind === "create") await api("/api/document-folders", "POST", { name: folderName.trim() });
      else await api(`/api/document-folders/${encodeURIComponent(dialog.folder.id)}`, "PATCH", { name: folderName.trim() });
      setDialog(undefined); setFolderName("");
      await scan();
    });
  }

  function removeFolder(folder: Folder) {
    void run(async () => {
      await api(`/api/document-folders/${encodeURIComponent(folder.id)}`, "DELETE");
      if (current === folder.id) setCurrent(ALL_FOLDER_ID);
      await scan();
    });
  }

  function moveDocument(document: DocumentRow, folderId: string) {
    if ((document.folder_id ?? ROOT_FOLDER_ID) === folderId) return;
    void run(async () => {
      await api(`/api/documents/${encodeURIComponent(document.id)}`, "PATCH", { folder_id: folderId });
      setNotice("已移动资料。");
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

  async function openPreview(document: DocumentRow) {
    const request = ++previewRequest.current;
    setExpanded(document.relative_path); setPreviewError("");
    setPreviewLoading(!chunks[document.id]);
    try { await loadChunks(document); }
    catch (problem) {
      if (previewRequest.current === request) setPreviewError(problem instanceof Error ? problem.message : "读取切片失败");
    } finally {
      if (previewRequest.current === request) setPreviewLoading(false);
    }
  }

  // 行点击切换预览后聚焦预览标题（键盘可达）；标题在加载期间就渲染，切行立即聚焦。
  // 只跟随 expanded：切到简报历史时预览列不渲染标题（ref 为 null），不会抢焦点。
  useEffect(() => {
    if (expanded) previewTitle.current?.focus();
  }, [expanded]);

  // 「最近工作 · 资料」深链：定位到对应资料并打开预览；找不到（已删除/已改名）就忽略。
  // 每个目标只消费一次，避免后续扫描把用户手动切换的预览拉回深链资料。
  const consumedFocus = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!focusDocument || consumedFocus.current === focusDocument) return;
    // Dashboard 现在发的是 relative_path；display_name 兜底是防御分支（改名前的旧链接）。
    const document = byName.get(focusDocument) ?? catalog.find((item) => docName(item) === focusDocument);
    if (!document) return;
    consumedFocus.current = focusDocument;
    void openPreview(document);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- byName 由 catalog 派生，避免把渲染期 Map 当依赖。
  }, [focusDocument, catalog]);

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
  const namedFolders = folderRows(folders).filter(({ folder }) => folder.id !== ROOT_FOLDER_ID).map(({ folder }) => folder);
  const currentName = current === ALL_FOLDER_ID ? "全部资料" :
    current === ROOT_FOLDER_ID ? "未分类" : namedFolders.find((folder) => folder.id === current)?.name ?? "全部资料";
  // 未归档文件只出现在全库与未分类；目录视图只显示该目录已归档的资料。
  const inView = (document?: DocumentRow) => {
    if (current === ALL_FOLDER_ID) return true;
    if (!document) return current === ROOT_FOLDER_ID;
    return (document.folder_id ?? ROOT_FOLDER_ID) === current;
  };
  const unarchived = names.filter((name) => !byName.has(name));
  const viewCount = (view: string) => view === ALL_FOLDER_ID ? byName.size + unarchived.length :
    catalog.filter((item) => (item.folder_id ?? ROOT_FOLDER_ID) === view).length + (view === ROOT_FOLDER_ID ? unarchived.length : 0);
  const visible = names.filter((name) => {
    const document = byName.get(name);
    return inView(document) && (name.toLowerCase().includes(query.trim().toLowerCase()) || document?.tags.some((value) => value.toLowerCase().includes(query.trim().toLowerCase()))) && (!tag || document?.tags.includes(tag)) &&
      (tab === "all" || (tab === "archived" ? document?.available && localByName.has(name) : !document));
  });
  const displayName = (name: string) => { const document = byName.get(name); return document ? docName(document) : name; };
  const tokenEstimate = selected.reduce((total, item) => total + Math.ceil(
    (item.text.match(/[㐀-鿿]/g)?.length ?? 0) * 0.75 + item.characters / 4,
  ), 0);
  const blocked = busy || scanBusy;
  const selectable = visible.filter((name) => byName.get(name)?.available && localByName.has(name));
  const selectedVisible = selectable.filter((name) => selected.some((item) => item.name === name));

  function selectVisible() {
    if (selectedVisible.length === selectable.length) {
      setSelected((items) => items.filter((item) => !selectable.includes(item.name)));
      return;
    }
    void run(async () => {
      const remaining = selectable.filter((name) => !selected.some((item) => item.name === name));
      const candidates = remaining.slice(0, Math.max(0, 4 - selected.length));
      const additions: Choice[] = [];
      for (const name of candidates) {
        const result = await loadChunks(byName.get(name)!);
        if (result.items[0]) additions.push({ ...result.items[0], name });
      }
      setSelected((items) => [...items, ...additions]);
      if (remaining.length > candidates.length) setNotice("本轮最多选择 4 份文件，请先移除一份。");
      else if (additions.length < candidates.length) setNotice("部分文件没有可选文字片段。");
    });
  }

  const entries = [
    { id: ALL_FOLDER_ID, name: "全部资料", count: viewCount(ALL_FOLDER_ID) },
    { id: ROOT_FOLDER_ID, name: "未分类", count: viewCount(ROOT_FOLDER_ID) },
    ...namedFolders.map((folder) => ({ id: folder.id, name: folder.name, count: viewCount(folder.id) })),
  ];

  return <div className="space-y-4" onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }}
    onDrop={(event) => { if (event.dataTransfer.files.length) { event.preventDefault(); void upload(event.dataTransfer.files); } }}>
    {folderToDelete && <Dialog open onOpenChange={(open) => { if (!open) setFolderToDelete(undefined); }}>
      <DialogContent><DialogHeader><DialogTitle>删除文件夹「{folderToDelete.name}」？</DialogTitle>
        <DialogDescription>仅空文件夹可以删除。</DialogDescription></DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setFolderToDelete(undefined)}>取消</Button>
          <Button variant="destructive" onClick={() => { removeFolder(folderToDelete); setFolderToDelete(undefined); }}>确认删除</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
    <header className="sr-only"><h2>文档资料</h2></header>
        <input type="file" hidden ref={fileInput} multiple accept=".md,.pdf" onChange={(event) => {
          const input = event.currentTarget;
          if (input.files) void upload(input.files).finally(() => { input.value = ""; });
        }} />
    {error && <p role="alert" className="text-sm text-destructive wrap-anywhere">{error}</p>}
    {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
    {/* 资料类型切换（全部资料 / 简报历史）已上移到顶栏 Subheader 同一行（WorkspaceNavigation），
        这里只按 libraryTab 挂载对应内容区。 */}
    {/* 简报历史独占全宽两视图（列表/详情）；两列 .library-layout 只属于「全部资料」。 */}
    {library === "briefs" && <BriefHistory history={history} preview={preview} filters={briefFilters}
      onDetailOpenChange={onBriefDetailOpenChange} />}
    <div className="library-layout" data-document-detail={!!expanded} hidden={library !== "docs"}>
      <div className="documents-library">
      <aside className="documents-sidebar" aria-label="文件夹">
        <h3 className="text-xs font-medium text-slate-400 px-2.5 mb-1.5">资料状态</h3>
        <div className="documents-status-list">
          {/* 状态入口都作用于全库：进入即回到聚合视图，文件夹入口再退出状态筛选。 */}
          {tabs.map(({ id, label, icon: Icon }) => <button type="button" key={id} className={!showTrash && tab === id && current === ALL_FOLDER_ID ? "is-active" : ""}
            aria-pressed={!showTrash && tab === id && current === ALL_FOLDER_ID}
            onClick={() => { setShowTrash(false); setTab(id); setCurrent(ALL_FOLDER_ID); }}>
            <Icon className="w-4 h-4 shrink-0 text-muted-foreground" /><span className="min-w-0 truncate">{label}</span>
            <span className="documents-status-count">{" "}{id === "all" ? names.length : id === "archived" ? catalog.filter((item) => item.available && localByName.has(item.relative_path)).length : unarchived.length}</span>
          </button>)}
          <button type="button" className={showTrash && current === ALL_FOLDER_ID ? "is-active" : ""} aria-pressed={showTrash} disabled={preview || blocked}
            onClick={() => { setShowTrash(true); setTab("all"); setCurrent(ALL_FOLDER_ID); }}>
            <Trash2 className="w-4 h-4 shrink-0 text-muted-foreground" /><span className="min-w-0 truncate">回收站</span>
          </button>
        </div>
        <div className="documents-sidebar-divider" aria-hidden="true" />
        <div className="flex items-center justify-between gap-1">
          <h3 className="text-xs font-medium text-slate-400 px-2.5 mb-1.5">文件夹</h3>
          <Button size="icon-sm" variant="ghost" title="新建文件夹" aria-label="新建文件夹" disabled={preview || blocked}
            onClick={() => { setFolderName(""); setDialog({ kind: "create" }); }}><Plus className="w-4 h-4" /></Button>
        </div>
        {/* 桌面文件夹区只列未分类与命名文件夹；全库入口由「资料状态」的「全部资料」承担。 */}
        <ul>{folderRows(folders).map(({ folder }) => {
          const here = folder.id === current;
          return <li key={folder.id} className="flex items-center gap-1 py-0.5">
            <button type="button" className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left text-sm hover:bg-muted ${here ? "bg-muted font-medium" : ""}`}
              aria-current={here || undefined} onClick={() => { setCurrent(folder.id); setShowTrash(false); setTab("all"); }}>
              <span className="inline-flex min-w-0 flex-1 items-center gap-2"><Folder className="size-4 shrink-0 text-muted-foreground" /><span className="truncate">{folder.id === ROOT_FOLDER_ID ? "未分类" : folder.name}</span></span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{" "}{viewCount(folder.id)}</span>
            </button>
            <span className="flex w-[68px] shrink-0 items-center gap-1">{folder.id !== ROOT_FOLDER_ID && <>
              <Button size="icon-sm" variant="ghost" aria-label={`改名 ${folder.name}`} disabled={preview || blocked}
                onClick={() => { setFolderName(folder.name); setDialog({ kind: "rename", folder }); }}><Pencil /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={`删除 ${folder.name}`} disabled={preview || blocked || viewCount(folder.id) > 0}
                onClick={() => setFolderToDelete(folder)}><Trash2 /></Button>
            </>}</span>
          </li>;
        })}</ul>
      </aside>
      <section className="documents-main min-w-0 space-y-3" aria-label="统一资料库" aria-busy={scanBusy}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xl font-semibold">{showTrash ? "回收站" : currentName} <span className="documents-count">{showTrash ? trashItems.length : visible.length} 份</span></h3>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={preview || blocked} onClick={() => void scan()}><RefreshCw className={scanBusy ? "motion-safe:animate-spin" : ""} />{scanBusy ? "扫描中…" : "扫描本机目录"}</Button>
            <Button size="sm" disabled={preview || blocked} onClick={() => fileInput.current?.click()}><Plus />添加文件</Button>
          </div>
        </div>
        {/* 窄屏用目录选择器替代左栏。 */}
        <select className="field flex h-9 w-full rounded-md border border-input px-3 text-sm lg:hidden" aria-label="选择文件夹"
          value={current} onChange={(event) => setCurrent(event.currentTarget.value)}>
          {entries.map((entry) => <option key={entry.id} value={entry.id}>{entry.name} {entry.count}</option>)}
        </select>
        <div className="flex flex-wrap gap-2 lg:hidden" aria-label="文件夹管理">
          <Button variant="outline" className="min-h-11" disabled={preview || blocked}
            onClick={() => { setFolderName(""); setDialog({ kind: "create" }); }}><Plus />新建文件夹</Button>
          {currentFolder && <>
            <Button variant="outline" className="min-h-11" disabled={preview || blocked}
              onClick={() => { setFolderName(currentFolder.name); setDialog({ kind: "rename", folder: currentFolder }); }}><Pencil />改名</Button>
            <Button variant="outline" className="min-h-11" disabled={preview || blocked || viewCount(currentFolder.id) > 0}
              onClick={() => setFolderToDelete(currentFolder)}><Trash2 />删除</Button>
          </>}
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 lg:hidden">
            {!showTrash && tabs.map(({id, label}) => <Button key={id} size="sm" className="rounded-full" variant={tab === id ? "default" : "outline"} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</Button>)}
            <Button size="sm" className="rounded-full" variant={showTrash ? "default" : "outline"} aria-pressed={showTrash}
              disabled={preview || blocked} onClick={() => setShowTrash((value) => !value)}>回收站</Button>
          </div>
          {!showTrash && <div className="documents-search-row">
            <div className="relative min-w-40 flex-1"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input className="field pr-10 pl-9" aria-label="搜索文件名" placeholder="搜索文件名或标签..." value={query} onChange={(event) => setQuery(event.target.value)} /></div>
            {!!tags.length && <div className="flex flex-wrap gap-1.5">{tags.map((value) => <Button key={value} size="sm" className="max-w-full rounded-full" variant={tag === value ? "default" : "ghost"} aria-pressed={tag === value} onClick={() => setTag(tag === value ? "" : value)}><span className="truncate">#{value}</span></Button>)}</div>}
          </div>}
        </div>
        {!showTrash && <div className="document-list-heading" aria-label={selected.length ? "批量操作" : "文档列表表头"}>
          <Checkbox aria-label="全选可用文档" checked={selectable.length > 0 && selectedVisible.length === selectable.length} indeterminate={selectedVisible.length > 0 && selectedVisible.length < selectable.length} disabled={blocked || !selectable.length} onCheckedChange={selectVisible} />
          {selected.length ? <div className="document-bulk-bar"><span>已选 {selected.length} / 4 份 · 预估 Token ≈ {tokenEstimate.toLocaleString("zh-CN")}</span><Button size="sm" variant="ghost" onClick={() => setDrawer(true)}>查看本轮选材</Button><Button size="sm" variant="ghost" onClick={() => setSelected([])}>清空</Button></div> : <><span>文档名称 / 语义切片</span><span className="document-column-label">所属分类</span><span className="document-column-label">状态</span></>}
        </div>}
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
        ))}</ul> : <ul className="documents-list">{visible.map((name) => {
          const document = byName.get(name);
          const local = localByName.get(name);
          const available = !!(document?.available && local);
          const choice = selected.find((item) => item.name === name);
          const format = local?.format ?? (name.toLowerCase().endsWith(".pdf") ? "pdf" : "md");
          return <li key={name} className={`document-row ${expanded === name ? "document-row-active" : ""}`}>
            <div className="document-row-grid">
              <Checkbox aria-label={`选取 ${name}`} checked={!!choice} disabled={blocked || !available} onCheckedChange={(checked) => {
                if (!checked) choose(name, false);
                else if (document && selected.length >= 4) setNotice("本轮最多选择 4 份文件，请先移除一份。");
                else if (document) void run(async () => {
                  const result = await loadChunks(document);
                  if (!result.items.length) throw Error("此文件没有可选文字片段");
                  choose(name, true, result.items[0]);
                });
              }} />
              <div className="document-row-main">
              <span className={`resume-format resume-format-${format}`}>{format.toUpperCase()}</span>
              <div className="min-w-32 flex-1">
                <button type="button" className="document-name" disabled={!available || blocked} aria-label={`预览 ${name}`} aria-pressed={expanded === name} onClick={() => {
                  if (document) void openPreview(document);
                }}>{displayName(name)}</button>
                {(local?.size !== undefined || local?.updated_at !== undefined || (document && chunks[document.id])) && <p className="text-xs text-muted-foreground">
                  {local?.size === undefined ? "" : `${(local.size / 1024).toLocaleString("zh-CN", { maximumFractionDigits: 1 })} KiB`}
                  {local?.updated_at === undefined ? "" : ` · ${new Date(local.updated_at * 1000).toLocaleDateString("zh-CN")}`}{document && chunks[document.id] ? ` · ${chunks[document.id].items.length} 个切片${chunks[document.id].truncated ? "（预览）" : ""}` : ""}</p>}
                {document && <div className="flex flex-wrap items-center gap-1">
                  {document.tags.map((value) => <span className="work-tag inline-flex max-w-full items-center gap-1 wrap-anywhere" key={value}>#{value}<button type="button" disabled={preview || blocked} aria-label={`移除标签 ${value}`} onClick={() => updateTags(document, document.tags.filter((item) => item !== value))}><X className="size-3" /></button></span>)}
                  <Button size="sm" variant="ghost" className="h-7 px-2" disabled={preview || blocked || document.tags.length >= 20} aria-expanded={tagEditor === document.id} onClick={() => { setTagEditor(tagEditor === document.id ? undefined : document.id); setNewTag(""); }}><Plus />标签</Button>
                </div>}
              </div></div>
              {document && !preview ? (() => {
                const here = document.folder_id ?? ROOT_FOLDER_ID;
                return <label className="text-xs text-muted-foreground">
                  <select className="flex h-8 rounded-md border border-input bg-white px-2 text-xs" aria-label={`移动 ${name}`}
                    value="" disabled={blocked} onChange={(event) => moveDocument(document, event.currentTarget.value)}>
                    <option value="" disabled>{entries.find((entry) => entry.id === here)?.name ?? "未分类"}</option>
                    {entries.filter((entry) => entry.id !== here && entry.id !== ALL_FOLDER_ID).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                  </select></label>;
              })() : <span className="document-folder-name text-xs text-muted-foreground">{entries.find((entry) => entry.id === (document?.folder_id ?? ROOT_FOLDER_ID))?.name ?? "未分类"}</span>}
              {document ? <span className="work-tag">{available ? "已归档 · 可用" : "原文件不可用"}</span> :
                <Button size="sm" disabled={preview || blocked} onClick={() => void run(async () => {
                  const archived = await api<DocumentRow>(archiveUrl(uploadFolderId(current)), "POST", { relative_path: name });
                  setCatalog((items) => [...items, archived]); setNotice("已归档，可展开查看切片。");
                })}>一键归档</Button>}
            </div>
            {document && tagEditor === document.id && <form className="flex flex-wrap gap-2 pl-6" onSubmit={(event) => {
              event.preventDefault();
              const value = newTag.trim();
              if (value && !document.tags.includes(value)) updateTags(document, [...document.tags, value]);
            }}><Input aria-label="新标签" className="h-8 w-36" maxLength={40} value={newTag} onChange={(event) => setNewTag(event.target.value)} />
              <Button type="submit" size="sm" disabled={blocked || !newTag.trim() || document.tags.includes(newTag.trim())}>添加</Button></form>}
          </li>;
        })}</ul>}
        {!showTrash && <button type="button" className="document-upload-hint" disabled={preview || blocked} onClick={() => fileInput.current?.click()}><Plus className="size-4" />拖入或点击添加 PDF / Markdown 文件</button>}
      </section>
      <aside id="document-preview" className="documents-preview" aria-label="切片与预览">
        <div className="documents-preview-header"><h3>切片与预览</h3>{expanded && <Button variant="outline" className="min-h-11 min-[960px]:hidden" onClick={() => {
          const name = expanded;
          setExpanded(undefined);
          requestAnimationFrame(() => Array.from(document.querySelectorAll<HTMLButtonElement>(".document-name")).find((button) => button.getAttribute("aria-label") === `预览 ${name}`)?.focus());
        }}>返回资料列表</Button>}<Button variant="ghost" size="sm" onClick={() => setDrawer(true)}>本轮选材 {selected.length} / 4</Button></div>
        {expanded && byName.get(expanded) ? (() => {
          const document = byName.get(expanded)!;
          const result = chunks[document.id];
          const choice = selected.find((item) => item.name === expanded);
          return <div className="documents-preview-body">
            <p className="text-xs text-muted-foreground"><span className={`resume-format resume-format-${expanded.toLowerCase().endsWith(".pdf") ? "pdf" : "md"}`}>{expanded.toLowerCase().endsWith(".pdf") ? "PDF" : "MD"}</span>　{entries.find((entry) => entry.id === (document.folder_id ?? ROOT_FOLDER_ID))?.name ?? "未分类"}</p>
            {/* 预览标题：加载期间也渲染，行切换后立即聚焦（tabIndex=-1）。 */}
            <h3 ref={previewTitle} tabIndex={-1} className="text-lg font-semibold wrap-anywhere">{displayName(expanded)}</h3>
            {previewLoading ? <p role="status" className="text-sm text-muted-foreground">正在加载切片…</p>
              : previewError ? <p role="alert" className="text-sm text-destructive">{previewError}</p>
                : result ? <>
                  <p className="documents-preview-summary">{result.truncated ? "预览" : "整篇共"} {result.items.length} 个切片{result.truncated ? " · 前 64,000 字符" : ""}</p>
                  {!result.items.length && <p className="text-sm text-muted-foreground">没有可选文字片段。</p>}
                  {result.items.map((chunk) => <article key={chunk.index} className="documents-chunk">
                    <div className="flex items-center justify-between gap-2"><span className="text-xs font-medium text-muted-foreground">片段 {chunk.index} · {chunk.characters} 字符</span><Button size="sm" variant="outline" aria-pressed={choice?.index === chunk.index} onClick={() => choose(expanded, choice?.index !== chunk.index, chunk)}>{choice?.index === chunk.index ? "已选片段" : "引用此片段"}</Button></div>
                    <p className="mt-3 whitespace-pre-wrap wrap-anywhere text-sm leading-7">{chunk.text}</p>
                  </article>)}
                </> : null}
          </div>;
        })() : <p className="documents-preview-empty">在左侧选择已归档的资料，查看并选取切片。</p>}
      </aside>
      </div>
    </div>
    {drawer && <Dialog open onOpenChange={(open) => { if (!open) setDrawer(false); }}>
      <DrawerContent>
        <DialogHeader><DialogTitle>本轮选材</DialogTitle>
          <DialogDescription>已选 {selected.length} / 4 份资料。关闭抽屉或切换文件夹都不会丢失已选内容。</DialogDescription></DialogHeader>
        {selected.length ? <ul className="divide-y">{selected.map((item) => <li key={item.name} className="flex gap-2 py-2">
          <div className="min-w-0 flex-1"><p className="text-sm wrap-anywhere">{displayName(item.name)}</p><p className="text-xs text-muted-foreground">片段 {item.index} · {item.characters} 字符</p></div>
          <Button size="icon-sm" variant="ghost" aria-label={`移除 ${item.name}`} onClick={() => choose(item.name, false)}><X /></Button>
        </li>)}</ul> : <div className="dashboard-empty text-center text-sm">尚未选择资料，可回到列表勾选最多 4 份已归档文件。</div>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
          <span>总片段数 {selected.length} · 预估 Token ≈ {tokenEstimate.toLocaleString("zh-CN")}</span>
          {!!selected.length && <Button size="sm" variant="ghost" onClick={() => setSelected([])}>清空</Button>}
        </div>
        <div className="mt-auto grid gap-2">
          <Button className="h-auto min-h-9 whitespace-normal" disabled={blocked || !selected.length} onClick={() => setConfirmation({ target: "brief", choices: selected })}>查看待发送片段并生成简报 <ArrowRight /></Button>
          <Button variant="outline" disabled={preview || blocked || !selected.length} onClick={() => setConfirmation({ target: "chat", choices: selected })}>带入 AI 助手对话</Button>
        </div>
      </DrawerContent>
    </Dialog>}
    {confirmation && <Dialog open onOpenChange={(open) => { if (!open) setConfirmation(undefined); }}>
      <DialogContent className="sm:max-w-2xl" showCloseButton={false}>
        <DialogHeader><DialogTitle>确认待发送片段</DialogTitle><DialogDescription>请核对每份资料的文字，可编辑或移除片段。确认后进入下一步，发送由你发起。</DialogDescription></DialogHeader>
        <div className="max-h-[55dvh] space-y-3 overflow-y-auto">
          {confirmation.choices.map((item) => <div key={item.name} className="space-y-1 rounded-xl border p-3">
            <label className="block text-sm wrap-anywhere">{displayName(item.name)} · 片段 {item.index}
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
          <DialogTitle>{dialog.kind === "create" ? "新建文件夹" : "重命名文件夹"}</DialogTitle>
          <DialogDescription>文件夹为一级平铺目录，名称需唯一，1–60 个字符。</DialogDescription>
        </DialogHeader>
        <Input aria-label="文件夹名称" maxLength={60} value={folderName} autoFocus
          onChange={(event) => setFolderName(event.currentTarget.value)} />
        <DialogFooter><Button variant="outline" onClick={() => setDialog(undefined)}>取消</Button>
          <Button disabled={busy || !folderName.trim()} onClick={submitDialog}>{dialog.kind === "create" ? "创建" : "保存"}</Button></DialogFooter>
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
          {folderRows(folders).map(({ folder }) => <option key={folder.id} value={folder.id}>{folder.id === ROOT_FOLDER_ID ? "未分类" : folder.name}</option>)}
        </select>
        <Input aria-label="资料名称" maxLength={120} value={restoreForm.name} autoFocus
          onChange={(event) => setRestoreForm({ ...restoreForm, name: event.currentTarget.value })} />
        <DialogFooter><Button variant="outline" onClick={() => { setRestoreForm(undefined); setError(""); }}>取消</Button>
          <Button disabled={busy || !restoreForm.name.trim()} onClick={submitRestore}>恢复</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </div>;
}
