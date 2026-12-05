import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Copy, Download, FileText, MessageSquare, Plus, Search, Trash2, X } from "lucide-react";
import Markdown from "react-markdown";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { bringToChat } from "@/features/prompts/api";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import type { Brief } from "@/features/workspace/examples";
import { deleteBrief, getBrief } from "./api";
import { BriefComposer } from "./BriefComposer";
import { briefExcerpt } from "./excerpt";
import { sourceReferences } from "./references";
import type { useBriefHistory } from "./useBriefHistory";

const statusLabels = { running: "生成中", completed: "已完成", failed: "失败", cancelled: "已停止" };
const status = (brief: Brief) => brief.status ?? "completed";
const format = (source: Brief["sources"][number]) => (source.format ?? source.name.match(/\.(pdf|md)$/i)?.[1])?.toUpperCase();
const newHref = "#/briefs/new";

// 搜索与状态筛选提升到 App 层：嵌入列表（文档资料页）与 /briefs 路由列表共用同一份状态，
// 深链详情返回后搜索词与筛选原样恢复。
export function useBriefFilters() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "completed" | "running">("all");
  return { query, setQuery, filter, setFilter };
}
type BriefFilters = ReturnType<typeof useBriefFilters>;
export type { BriefFilters };

// 全宽卡片列表：整卡一个链接，键盘（Enter）与鼠标都可打开详情。
function BriefList({ briefs, path, onOpen }: { briefs: Brief[]; path: string; onOpen?: (brief: Brief) => void }) {
  return <ul className="brief-card-list">
    {briefs.map((brief) => {
      const href = `#/briefs/${brief.id}`;
      const selected = href === `#${path}`;
      const excerpt = briefExcerpt(brief);
      return <li key={brief.id}>
        <a className="brief-card" href={href} aria-current={selected ? "page" : undefined}
          onClick={(event) => { if (onOpen) { event.preventDefault(); onOpen(brief); } }}>
          <span className="brief-card-main">
            <span className="brief-card-title wrap-anywhere">{brief.title}</span>
            {excerpt && <span className="brief-card-excerpt">{excerpt}</span>}
          </span>
          <span className="brief-card-meta">
            <span className={`work-tag brief-status${status(brief) === "completed" ? " brief-status-completed" : ""}`}>{statusLabels[status(brief)]}</span>
            <time dateTime={brief.date}>{new Date(brief.date).toLocaleDateString("zh-CN")}</time>
            <span>{brief.sources.length} 份来源</span>
            <ArrowRight className="brief-card-arrow" aria-hidden="true" />
          </span>
        </a>
      </li>;
    })}
  </ul>;
}

function BriefReader({ brief, preview, onRemoved, focusTitle, onBack }: {
  brief: Brief; preview: boolean; onRemoved: (id: string) => void; focusTitle?: boolean; onBack?: () => void;
}) {
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const title = useRef<HTMLHeadingElement>(null);
  const ready = status(brief) === "completed" && !!brief.markdown;
  // 资料页内嵌时：打开简报后焦点落到详情标题（键盘可达）；路由详情由 App 的标题焦点负责。
  useEffect(() => { if (focusTitle) title.current?.focus(); }, [focusTitle]);
  function reveal(id: string) {
    setSelected(id);
    document.getElementById(`brief-source-${id}`)?.focus();
  }
  function download() {
    const url = URL.createObjectURL(new Blob([brief.markdown], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${brief.id}.md`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function remove() {
    setDeleting(true);
    setDeleteError("");
    try { await deleteBrief(brief.id); onRemoved(brief.id); }
    catch (error) { setDeleteError(error instanceof Error ? error.message : "删除失败，请重试。"); }
    finally { setDeleting(false); }
  }
  return <article className="brief-detail min-w-0" aria-label="简报详情">
    {/* 居中双列：左列正文（白色卡，最宽 820px），右列 260px 独立来源卡；窄屏纵向自然排列。 */}
    <div className="brief-detail-columns">
      <div className="brief-detail-main space-y-4">
        {/* 返回列表（桌面同样可用）与操作工具条同排；窄屏各自折行。 */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {onBack && <Button variant="outline" className="min-h-11" onClick={onBack}><ArrowLeft />返回列表</Button>}
          <div className={`flex flex-wrap items-center gap-2 ${onBack ? "" : "ml-auto"}`} role="toolbar" aria-label="简报操作">
            <Button variant="outline" size="sm" disabled={!ready} onClick={async () => {
              try { await navigator.clipboard.writeText(brief.markdown); setNotice("已复制简报"); }
              catch { setNotice("复制失败，可下载 Markdown。"); }
            }}><Copy />复制简报</Button>
            <Button variant="outline" size="sm" disabled={!ready || preview} onClick={() => {
              const text = Array.from(`${brief.title}\n\n${brief.markdown}`);
              bringToChat(text.slice(0, 4000).join(""), text.length > 4000 ? "已带入简报前 4,000 字，请检查后发送。" : "已带入简报，请检查后发送。");
            }}><MessageSquare />带入 AI 助手</Button>
            <Button variant="outline" size="sm" disabled={!ready} onClick={download}><Download />下载 Markdown</Button>
            <Button variant="ghost" size="sm" className="text-destructive" disabled={preview || status(brief) === "running"} onClick={() => setConfirm(true)}><Trash2 />删除</Button>
          </div>
        </div>
        <header className="space-y-2 border-b pb-3">
          <h2 ref={title} tabIndex={-1} className="pane-title wrap-anywhere">{brief.title}</h2>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className={`work-tag brief-status${status(brief) === "completed" ? " brief-status-completed" : ""}`}>{statusLabels[status(brief)]}</span>
            <time dateTime={brief.date}>{new Date(brief.date).toLocaleString("zh-CN")}</time>
          </p>
        </header>
        {ready ? <div className="brief-body brief-markdown">
          <Markdown skipHtml remarkPlugins={[[sourceReferences, brief.sources]]} components={{
            img: ({ alt }) => <span>{alt ? `[图片：${alt}]` : "[图片]"}</span>,
            a: ({ children, href }) => {
              const source = brief.sources.find(({ source_id }) => href === `#source-${source_id}`);
              if (source) return <button type="button" aria-pressed={selected === source.source_id}
                className="brief-citation" onClick={() => reveal(source.source_id)}>{children}</button>;
              return href ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>;
            },
          }}>{brief.markdown}</Markdown>
        </div> : <p role="status" className="text-sm text-muted-foreground">
          {status(brief) === "running" ? "简报正在生成…" : status(brief) === "cancelled" ? "本次生成已停止。" : status(brief) === "failed" ? "本次生成失败，可重新选择资料生成。" : "本次简报没有正文。"}
        </p>}
        {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
      </div>
      <section className="brief-sources" aria-label="引用来源明细">
        <div className="brief-sources-head">
          <h3 className="font-semibold">引用来源 <span className="brief-sources-count">{brief.sources.length} 份</span></h3>
          <a className="work-link text-xs" href="#/documents">打开文档资料</a>
        </div>
        {brief.sources.length ? <ul className="brief-sources-list">
          {brief.sources.map((source) => <li key={source.source_id}>
            <button id={`brief-source-${source.source_id}`} type="button" aria-pressed={selected === source.source_id}
              className={`block w-full rounded-xl border p-3 text-left wrap-anywhere ${selected === source.source_id ? "border-primary bg-muted" : "hover:bg-muted"}`}
              onClick={() => setSelected(source.source_id)}>
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                <span className="work-tag">[{source.source_id}]</span>{source.name}
                {format(source) && <span className="text-xs text-muted-foreground">{format(source)}</span>}
              </span>
              <span className="mt-1 block whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
                {source.excerpt ?? "此记录只保存了来源名称，未留存片段摘要。"}
              </span>
            </button>
          </li>)}
        </ul> : <p className="text-sm text-muted-foreground">这份简报没有记录引用资料。</p>}
      </section>
    </div>
    <Dialog open={confirm} onOpenChange={(open) => { if (!deleting) { setConfirm(open); setDeleteError(""); } }}>
      <DialogContent showCloseButton={false}>
        <DialogHeader><DialogTitle>删除简报？</DialogTitle><DialogDescription>将删除「{brief.title}」及其保存的来源索引。</DialogDescription></DialogHeader>
        {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={deleting} onClick={() => { setConfirm(false); setDeleteError(""); }}>取消</Button>
          <Button variant="destructive" disabled={deleting} onClick={() => void remove()}>{deleting ? "删除中…" : "确认删除"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </article>;
}

// 简报列表视图：标题 + 深色新建按钮 + 搜索/筛选 + 全宽卡片列表；两视图切换时 filters 由父级保存。
export function BriefHistoryList({ history, path, filters, onOpen, emptyHint }: {
  history: ReturnType<typeof useBriefHistory>; path: string; filters: BriefFilters;
  onOpen?: (brief: Brief) => void; emptyHint?: string;
}) {
  const { query, setQuery, filter, setFilter } = filters;
  const needle = query.trim().toLowerCase();
  const items = history.briefs.filter((brief) => (filter === "all" || status(brief) === filter)
    && [brief.title, ...brief.sources.map(({ name }) => name)].some((value) => value.toLowerCase().includes(needle)));
  return <section className="min-w-0 space-y-3" aria-label="简报历史">
    <header className="prompt-header">
      <div><h2 className="text-[28px] font-semibold leading-tight">简报与总结</h2><p className="mt-1 text-sm text-muted-foreground">查看已生成的简报和来源</p></div>
      <a className={buttonVariants()} href={newHref}><Plus />新建简报</a>
    </header>
    {/* 搜索与状态筛选同排紧凑：无浅灰外框，筛选靠右，窄屏自然换行。 */}
    <div className="brief-filter-bar">
      <div className="relative min-w-0 flex-1 basis-56">
        <Search className="pointer-events-none absolute top-2 left-3 size-4 text-muted-foreground" aria-hidden="true" />
        <Input className="field pr-10 pl-9" aria-label="搜索简报" placeholder="搜索简报名称或来源" value={query} onChange={(event) => setQuery(event.target.value)} />
        {query && <Button size="icon-sm" variant="ghost" aria-label="清空搜索" className="absolute top-0.5 right-1" onClick={() => setQuery("")}><X /></Button>}
      </div>
      <div className="brief-filter-status" role="group" aria-label="简报状态">
        {(["all", "completed", "running"] as const).map((key) => <Button key={key} size="sm" className="rounded-full"
          aria-pressed={filter === key} variant={filter === key ? "secondary" : "outline"} onClick={() => setFilter(key)}>{key === "all" ? "全部" : statusLabels[key]}</Button>)}
      </div>
    </div>
    {history.listError ? <div className="prompt-card"><p role="alert" className="text-sm text-destructive">{history.listError} <Button size="sm" variant="outline" onClick={history.retry}>重试</Button></p></div>
      : history.loading && !history.briefs.length ? <div className="prompt-card"><p role="status" className="text-sm text-muted-foreground">正在读取简报历史…</p></div>
        : items.length ? <BriefList briefs={items} path={path} onOpen={onOpen} />
          : <div className="prompt-card flex flex-col items-center gap-3 py-6 text-center">
            <FileText className="size-6 text-primary" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{needle || filter !== "all" ? "没有符合条件的简报。" : emptyHint ?? "还没有简报。选择本轮资料，开始一份新简报。"}</p>
            <a className={buttonVariants({ size: "sm" })} href="#/documents"><Plus />选择资料生成</a>
          </div>}
  </section>;
}

// 资料页内嵌的简报历史：默认全宽列表；打开简报后只显示详情全宽区域（不再走 .library-layout 两列）。
// 搜索与筛选由 App 层注入（与 /briefs 路由列表共用），返回列表时原样恢复，焦点回到搜索框；
// 嵌入详情的开关上报给 App，用于隐藏顶栏的资料类型分段条。
export function BriefHistory({ history, preview, filters, onDetailOpenChange }: {
  history: ReturnType<typeof useBriefHistory>; preview: boolean;
  // App 层注入共用筛选；缺省（独立渲染/预览）时退回本组件状态。
  filters?: BriefFilters;
  onDetailOpenChange?: (open: boolean) => void;
}) {
  const localFilters = useBriefFilters();
  const activeFilters = filters ?? localFilters;
  const [selected, setSelected] = useState<{ id: string; brief?: Brief; error?: string }>();
  const request = useRef(0);
  const detailRequest = useRef<AbortController | null>(null);
  const view = useRef<HTMLDivElement>(null);
  useEffect(() => () => detailRequest.current?.abort(), []);
  const detailOpen = !!selected;
  useEffect(() => {
    onDetailOpenChange?.(detailOpen);
    return () => onDetailOpenChange?.(false);
  }, [detailOpen, onDetailOpenChange]);
  function open(brief: Brief) {
    const id = ++request.current;
    detailRequest.current?.abort();
    setSelected({ id: brief.id });
    if (preview || !brief.id || brief.id === "sample") { setSelected({ id: brief.id, brief }); return; }
    const controller = new AbortController();
    detailRequest.current = controller;
    void getBrief(brief.id, controller.signal).then(
      (brief) => { if (!controller.signal.aborted && request.current === id) setSelected({ id: brief.id, brief }); },
      (error: unknown) => {
        if (!controller.signal.aborted && request.current === id) setSelected({ id: brief.id, error: error instanceof Error ? error.message : "无法读取简报。" });
      },
    );
  }
  function back() {
    detailRequest.current?.abort();
    setSelected(undefined);
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[aria-label="搜索简报"]')?.focus());
  }
  function focusSearch() {
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[aria-label="搜索简报"]')?.focus());
  }
  // 打开简报后把详情顶部滚入视野；id 不变（加载完成）时不重复滚动。
  const openId = selected?.id;
  useEffect(() => { if (openId) view.current?.scrollIntoView({ block: "start" }); }, [openId]);
  if (!selected) return <div ref={view}>
    <BriefHistoryList history={history} path="/documents" filters={activeFilters} onOpen={open} emptyHint="还没有简报。选择资料并核对片段后生成。" />
  </div>;
  return <div ref={view} className="min-w-0 space-y-3">
    {selected?.brief ? <BriefReader key={selected.brief.id} brief={selected.brief} preview={preview} focusTitle
      onBack={back} onRemoved={(id) => {
        history.remove(id);
        setSelected(undefined);
        focusSearch();
      }} /> : <>
      <Button variant="outline" className="min-h-11" onClick={back}><ArrowLeft />返回列表</Button>
      {selected?.error ? <p role="alert" className="prompt-card text-sm">{selected.error} <Button size="sm" variant="ghost" onClick={() => {
        const brief = history.briefs.find(({ id }) => id === selected.id);
        if (brief) open(brief);
      }}>重试</Button></p>
        : <p role="status" className="prompt-card text-sm">正在读取简报…</p>}
    </>}
  </div>;
}

// /briefs 路由工作区：默认全宽列表；详情与新建各占全宽，均带桌面可用的返回列表。
// filters 由 App 层注入：与文档资料页内嵌列表共用同一份搜索/筛选状态。
export function BriefWorkspace({ path, history, sources, preview, filters }: {
  path: string; history: ReturnType<typeof useBriefHistory>; sources: ConfirmedSource[]; preview: boolean;
  filters: BriefFilters;
}) {
  const previousPath = useRef(path);
  // 从详情/新建回到列表时焦点落到搜索框；进入其他路由时 App 的标题焦点负责滚动与焦点。
  useEffect(() => {
    if (path === "/briefs" && previousPath.current !== "/briefs") {
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[aria-label="搜索简报"]')?.focus());
    }
    previousPath.current = path;
  }, [path]);
  if (path === "/briefs/new") return <div className="min-w-0 space-y-3">
    <Button variant="outline" className="min-h-11" onClick={() => { window.location.hash = "/briefs"; }}><ArrowLeft />返回列表</Button>
    <BriefComposer sources={sources} preview={preview} onRefresh={history.retry} onComplete={(brief) => {
      history.completed(brief);
      window.location.hash = `/briefs/${brief.id}`;
    }} />
  </div>;
  if (path !== "/briefs") return <div className="min-w-0 space-y-3">
    <Button variant="outline" className="min-h-11" onClick={() => { window.location.hash = "/briefs"; }}><ArrowLeft />返回列表</Button>
    {history.brief ? <BriefReader key={history.brief.id} brief={history.brief} preview={preview}
      onRemoved={(id) => {
        history.remove(id);
        window.location.hash = "/briefs";
      }} />
      : history.detailError || preview ? <p role="alert" className="prompt-card text-sm">{history.detailError ?? "未找到该简报。"} {!preview && <Button size="sm" variant="ghost" onClick={history.retry}>重试</Button>}</p>
        : <p role="status" className="prompt-card text-sm">正在读取简报…</p>}
  </div>;
  return <BriefHistoryList history={history} path={path} filters={filters} emptyHint="还没有简报。选择资料并核对片段后生成。" />;
}
