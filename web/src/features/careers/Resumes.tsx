import { Copy, Download, Eye, Plus, Search, Star, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api, useLoad, type ResumeVersion } from "./api";
import { formatCareerTime } from "./time";
import { ResumeRegistration } from "./ResumeRegistration";
import { copyResume, ResumePreview } from "./ResumePreview";

const formats = [
  { id: "all", label: "全部" }, { id: "pdf", label: "PDF 投递版" },
  { id: "html", label: "HTML 排版版" }, { id: "md", label: "Markdown 源码版" },
];

export function Resumes() {
  const versions = useLoad<{ items: ResumeVersion[] }>("/api/resume-versions");
  const [selected, setSelected] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [format, setFormat] = useState("all");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<ResumeVersion>();
  const panel = useRef<HTMLElement>(null);
  const items = versions.data?.items ?? [];
  const query = search.trim().toLowerCase();
  const visible = items.filter((item) => (format === "all" || item.format === format) &&
    [item.label, item.direction ?? ""].some((value) => value.toLowerCase().includes(query)));
  const current = visible.find((item) => item.id === selected) ?? visible[0];

  function focusPanel() {
    requestAnimationFrame(() => {
      panel.current?.focus({ preventScroll: true });
      if (window.matchMedia("(max-width: 1023px)").matches) panel.current?.scrollIntoView({ block: "start" });
    });
  }

  function register() {
    setCreating(true);
    focusPanel();
  }

  function open(version: ResumeVersion) {
    setSelected(version.id);
    setCreating(false);
    focusPanel();
  }

  async function change(version: ResumeVersion, action: "default" | "delete") {
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/resume-versions/${version.id}${action === "default" ? "/default" : ""}`, action === "default" ? "PUT" : "DELETE");
      if (action === "delete") {
        setDeleting(undefined);
        if (selected === version.id) setSelected(undefined);
      }
      versions.refresh();
      setNotice(action === "default" ? "已设为默认主简历。" : "版本已删除。");
    } catch (err) { setError(err instanceof Error ? err.message : "操作失败"); }
    finally { setBusy(false); }
  }

  return <div className="space-y-4">
    <header className="prompt-header">
      <div><h2 className="text-3xl font-semibold tracking-tight">简历版本</h2><p className="mt-1 text-sm text-muted-foreground">登记、预览与管理 PDF、HTML 和 Markdown 简历。</p></div>
      <Button className="rounded-full" onClick={register}><Plus />登记新版本</Button>
    </header>
    <div className="work-pane space-y-2 rounded-[22px]!">
      <div className="relative"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
        <Input className="bg-background/60 pl-9" aria-label="搜索简历版本" placeholder="搜索版本名称或岗位方向" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="简历格式筛选">
        {formats.map(({ id, label }) => <Button key={id} size="sm" className="rounded-full" variant={format === id ? "default" : "outline"} aria-pressed={format === id} onClick={() => setFormat(id)}>
          {label} <span className="tabular-nums">{versions.data && !versions.error && (id === "all" ? items.length : items.filter((item) => item.format === id).length)}</span>
        </Button>)}
      </div>
    </div>
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {(error && !deleting || versions.error) && <p role="alert" className="text-sm text-destructive">{error || versions.error}
      <Button size="sm" variant="ghost" onClick={() => { setError(""); versions.refresh(); }}>刷新</Button></p>}
    <div className="grid items-start gap-4 lg:grid-cols-12">
      <section className="min-w-0 space-y-3 lg:col-span-7" aria-label="已保存版本">
        <h2 className="pane-title">已保存版本 <span className="text-xs font-normal text-muted-foreground">{versions.data && !versions.error && `${visible.length} 个`}</span></h2>
        {!versions.data && !versions.error && <p role="status">正在读取简历版本…</p>}
        {versions.data && !versions.error && !visible.length && <div className="work-pane space-y-3 rounded-[22px]! py-10 text-center">
          <Upload className="mx-auto size-7 text-primary" />
          <p className="text-sm text-muted-foreground">{items.length ? "没有匹配的版本，请调整搜索或筛选。" : "上传 PDF、HTML 或 Markdown，或选择已归档的简历资料。"}</p>
          {!items.length && <Button onClick={register}><Plus />登记第一份简历</Button>}
        </div>}
        <ul className="space-y-3">
          {visible.map((version) => <li key={version.id} className={`work-pane space-y-3 rounded-[22px]! ${version.id === current?.id && !creating ? "prompt-selected" : ""}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-wrap items-baseline gap-2"><span className={`resume-format resume-format-${version.format}`}>{version.format.toUpperCase()}</span>
                <button type="button" className="text-left font-semibold wrap-anywhere hover:text-primary" onClick={() => open(version)}>{version.label}</button>
                {version.version_number && <span className="work-tag">{version.version_number}</span>}
              </div>
              <Button size="icon-sm" variant="ghost" disabled={busy || version.is_default} aria-label={version.is_default ? "当前默认主简历" : `设为默认：${version.label}`}
                onClick={() => void change(version, "default")}><Star className={version.is_default ? "fill-current text-primary" : ""} /></Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {version.direction && <span className="work-tag">{version.direction}</span>}
              {version.is_default && <span className="work-tag">默认主简历</span>}
              <span className="work-tag">投递 {version.application_count ?? 0} 次</span>
              <time className="text-xs text-muted-foreground" dateTime={version.created_at}>{formatCareerTime(version.created_at)}</time>
            </div>
            {version.notes && <p className="whitespace-pre-wrap wrap-anywhere text-sm text-muted-foreground">{version.notes}</p>}
            <div className="flex flex-wrap items-center gap-1 border-t pt-2">
              <Button variant="ghost" size="sm" onClick={() => open(version)}><Eye />预览</Button>
              {version.format !== "pdf" && <Button variant="ghost" size="sm" onClick={async () => {
                setError(""); setNotice("");
                try { await copyResume(version); setNotice("已复制全文。"); }
                catch { setError("复制失败，请下载原件后复制。"); }
              }}><Copy />复制文本</Button>}
              <a className="work-link inline-flex items-center gap-1 px-2 text-xs" href={version.file_url}><Download className="size-3" />{version.format === "pdf" ? "下载 PDF" : "下载原件"}</a>
              {version.format !== "pdf" && <Button variant="ghost" size="sm" onClick={() => open(version)}>预览并导出 PDF</Button>}
              <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" disabled={busy} onClick={() => { setError(""); setDeleting(version); }}><Trash2 />删除</Button>
            </div>
          </li>)}
        </ul>
      </section>
      <aside ref={panel} tabIndex={-1} className="work-pane prompt-panel rounded-[22px]! lg:col-span-5">
        {creating ? <ResumeRegistration onCancel={() => setCreating(false)} onSaved={(version) => {
          setFormat("all"); setSearch(""); setSelected(version.id); setCreating(false); setNotice("简历版本已保存。"); versions.refresh();
        }} /> : current ? <ResumePreview key={current.id} version={current} /> :
          <p className="py-6 text-center text-sm text-muted-foreground">登记或选择一个版本，即可在线预览并匹配岗位。</p>}
      </aside>
    </div>
    {deleting && <Dialog open onOpenChange={(open) => { if (!open && !busy) setDeleting(undefined); }}>
      <DialogContent showCloseButton={false}><DialogHeader><DialogTitle>删除「{deleting.label}」？</DialogTitle>
        <DialogDescription>删除后无法恢复，已关联投递或派生版本的快照会保留。</DialogDescription></DialogHeader>
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setDeleting(undefined)}>取消</Button>
          <Button variant="destructive" disabled={busy} onClick={() => void change(deleting, "delete")}>确认删除</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </div>;
}
