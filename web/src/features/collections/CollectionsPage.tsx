import { ArrowRight, Bookmark, Code2, Copy, ExternalLink, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, tagsFromInput, useLoad } from "@/features/careers/api";
import { bringToChat } from "@/features/prompts/api";

export type BookmarkRecord = {
  key: string; title: string; summary: string; source: string; url: string | null;
  created_at: string; tags: string[]; note: string; origin: "daily" | "github" | "web";
};
type Snippet = { id: string; title: string; language: string; code: string; tags: string[]; note: string; created_at: string };
type Asset = ({ kind: "snippet" } & Snippet) | ({ kind: "bookmark" } & BookmarkRecord);
type Kind = Asset["kind"];

export function collectionsChanged() { window.dispatchEvent(new Event("mini-paw:collections-changed")); }

const filters = [
  { value: "all", label: "全部" }, { value: "snippet", label: "代码片段" }, { value: "bookmark", label: "书签收藏" },
] as const;
const origins = { daily: "AI 日报", github: "GitHub 热榜", web: "网页链接" };

function assetId(item: Asset) { return item.kind === "snippet" ? item.id : item.key; }

function assistantContext(item: Asset) {
  const lines = item.kind === "snippet"
    ? ["请帮我理解或改进以下代码片段。", `标题：${item.title}`, `语言：${item.language}`,
      item.note && `用途：${item.note}`, "", item.code]
    : ["请基于以下书签信息，提炼值得跟进的问题。", `标题：${item.title}`,
      `来源：${item.source || origins[item.origin]}`, item.url, item.note && `笔记：${item.note}`, item.summary];
  return lines.filter((line) => line !== null).join("\n").trim();
}

function AssetCard({ item, onReuse, onDelete, busy }: {
  item: Asset; onReuse: () => void; onDelete: () => void; busy: boolean;
}) {
  const [copy, setCopy] = useState("");
  const isSnippet = item.kind === "snippet";
  const Icon = isSnippet ? Code2 : Bookmark;
  return <article className="min-w-0 space-y-3 rounded-2xl border bg-white p-4 shadow-xs sm:p-5">
    <header className="flex items-start gap-3">
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#F4F1EA] text-primary"><Icon className="size-4" /></span>
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold wrap-anywhere">{item.title}</h3>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span className="work-tag">{isSnippet ? item.language : origins[item.origin]}</span>
          {!isSnippet && item.source && item.source !== origins[item.origin] && <span className="wrap-anywhere">{item.source}</span>}
          <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleDateString("zh-CN")}</time>
        </div>
      </div>
    </header>
    {!!item.tags.length && <ul className="flex flex-wrap gap-1.5" aria-label="标签">
      {item.tags.map((tag) => <li key={tag} className="max-w-full rounded-full bg-[#F4F1EA] px-2 py-0.5 text-xs wrap-anywhere">#{tag}</li>)}
    </ul>}
    {item.note && <p className="text-sm whitespace-pre-wrap wrap-anywhere">{item.note}</p>}
    {isSnippet
      ? <pre tabIndex={0} aria-label="代码预览" className="max-h-44 overflow-auto rounded-xl border bg-[#FAF9F6] p-3 font-mono text-xs leading-6"><code>{item.code}</code></pre>
      : item.summary && <p className="line-clamp-3 text-sm text-muted-foreground wrap-anywhere">{item.summary}</p>}
    <footer className="flex flex-wrap items-center gap-2 border-t pt-3">
      {isSnippet && <Button variant="outline" size="sm" onClick={async () => {
        try { await navigator.clipboard.writeText(item.code); setCopy("已复制"); }
        catch { setCopy("复制失败，请手动选中代码。"); }
      }}><Copy />一键复制代码</Button>}
      {!isSnippet && item.url && <a className={buttonVariants({ variant: "outline", size: "sm" })}
        href={item.url} target="_blank" rel="noreferrer"><ExternalLink />查看原文</a>}
      <Button variant="outline" size="sm" onClick={onReuse}><Sparkles />带入 AI 助手</Button>
      <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" disabled={busy}
        aria-label={`删除 ${item.title}`} onClick={onDelete}><Trash2 />删除</Button>
      {copy && <span role="status" className="basis-full text-xs text-muted-foreground">{copy}</span>}
    </footer>
  </article>;
}

const initialFields = { title: "", language: "Python", url: "", source: "网页链接", tags: "", code: "", note: "" };

function AssetForm({ kind, busy, onSave }: {
  kind: Kind; busy: boolean; onSave: (values: typeof initialFields) => Promise<boolean>;
}) {
  const [fields, setFields] = useState(initialFields);
  const field = (key: keyof typeof initialFields) => ({
    value: fields[key], onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setFields((previous) => ({ ...previous, [key]: event.target.value })),
  });
  const snippet = kind === "snippet";
  return <form className="space-y-3" onSubmit={async (event) => {
    event.preventDefault();
    if (await onSave(fields)) setFields(initialFields);
  }}>
    <label className="block space-y-1 text-sm">标题<Input required maxLength={120} {...field("title")} /></label>
    {snippet ? <div className="space-y-1 text-sm">
      <span className="block">编程语言</span>
      <ChoiceSelect aria-label="编程语言" value={fields.language}
        items={["Python", "TypeScript", "JavaScript", "Bash", "JSON", "SQL", "Rust", "Go", "其他"].map((value) => ({ value, label: value }))}
        onValueChange={(language) => setFields((previous) => ({ ...previous, language }))} />
    </div> : <>
      <label className="block space-y-1 text-sm">链接 URL<Input required type="url" placeholder="https://" maxLength={4000} {...field("url")} /></label>
      <label className="block space-y-1 text-sm">来源<Input maxLength={500} {...field("source")} /></label>
    </>}
    <label className="block space-y-1 text-sm">标签（逗号分隔）<Input placeholder="例如：参考, 自动化" maxLength={250} {...field("tags")} /></label>
    {snippet && <label className="block space-y-1 text-sm">代码内容
      <Textarea required rows={6} className="font-mono" spellCheck={false} maxLength={20000} {...field("code")} />
    </label>}
    <label className="block space-y-1 text-sm">{snippet ? "用途说明" : "收藏笔记"}
      <Textarea rows={2} maxLength={2000} {...field("note")} />
    </label>
    <Button className="w-full" type="submit" disabled={busy || !fields.title.trim() || (snippet && !fields.code.trim())}>
      <Plus />保存{snippet ? "代码片段" : "书签"}
    </Button>
  </form>;
}

export function CollectionsPage({ preview }: { preview: boolean }) {
  const bookmarks = useLoad<{ items: BookmarkRecord[] }>(preview ? undefined : "/api/collections");
  const snippets = useLoad<{ items: Snippet[] }>(preview ? undefined : "/api/snippets");
  const [mode, setMode] = useState<Kind>("snippet");
  const [type, setType] = useState<(typeof filters)[number]["value"]>("all");
  const [tag, setTag] = useState("");
  const [search, setSearch] = useState("");
  const [active, setActive] = useState<Asset>();
  const [deleting, setDeleting] = useState<Asset>();
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [feedback, setFeedback] = useState({ error: "", notice: "" });
  const panel = useRef<HTMLElement>(null);

  const bookmarkItems = bookmarks.data?.items ?? [];
  const snippetItems = snippets.data?.items ?? [];
  const assets: Asset[] = [
    ...snippetItems.map((item) => ({ ...item, kind: "snippet" as const })),
    ...bookmarkItems.map((item) => ({ ...item, kind: "bookmark" as const })),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const counts = { all: assets.length, snippet: snippetItems.length, bookmark: bookmarkItems.length };
  const tagCounts = new Map<string, number>();
  for (const item of assets) for (const label of item.tags) tagCounts.set(label, (tagCounts.get(label) ?? 0) + 1);
  const tags = [...tagCounts.keys()].sort((a, b) => tagCounts.get(b)! - tagCounts.get(a)! || a.localeCompare(b, "zh-CN"));
  const needle = search.trim().toLocaleLowerCase();
  const visible = assets.filter((item) => {
    const text = item.kind === "snippet" ? [item.language, item.code] : [item.source, origins[item.origin], item.url, item.summary];
    return (type === "all" || item.kind === type) && (!tag || item.tags.includes(tag))
      && [item.title, item.note, ...item.tags, ...text].some((value) => value?.toLocaleLowerCase().includes(needle));
  });
  const context = active && assistantContext(active);
  const contextPreview = context ? Array.from(context).slice(0, 4000).join("") : "";
  const loadError = bookmarks.error || snippets.error;
  const loaded = preview || (!!bookmarks.data && !!snippets.data);

  function refresh() {
    bookmarks.refresh();
    snippets.refresh();
  }

  async function mutate(action: () => Promise<unknown>, notice: string, bookmarkChanged = false) {
    if (lock.current || preview) return false;
    lock.current = true;
    setBusy(true);
    setFeedback({ error: "", notice: "" });
    try {
      await action();
      refresh();
      if (bookmarkChanged) collectionsChanged();
      setFeedback({ error: "", notice });
      return true;
    } catch (error) {
      setFeedback({ error: error instanceof Error ? error.message : "操作失败，请重试。", notice: "" });
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function clearFilters() { setType("all"); setTag(""); setSearch(""); }
  function focusPanel() { panel.current?.focus(); }
  function create(kind: Kind) { setMode(kind); setActive(undefined); focusPanel(); }
  async function save({ title, language, tags, url, source, code, note }: typeof initialFields) {
    const labels = [...new Set(tagsFromInput(tags))];
    if (labels.length > 10) {
      setFeedback({ error: "最多可添加 10 个标签。", notice: "" });
      return false;
    }
    const payload = { title: title.trim(), note: note.trim(), tags: labels };
    const ok = mode === "snippet"
      ? await mutate(() => api("/api/snippets", "POST", { ...payload, language, code }), "代码片段已保存。")
      : await mutate(() => api("/api/collections", "PUT", { ...payload, url: url.trim(), source: source.trim(), origin: "web" }), "书签已保存。", true);
    if (ok) clearFilters();
    return ok;
  }

  function importExamples() {
    void mutate(() => api("/api/collections/import-examples", "POST"), "示例资产已就绪。", true).then((ok) => {
      if (ok) clearFilters();
    });
  }

  return <div className="space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">代码片段 / 书签收藏</h2>
        <p className="mt-1 text-sm text-muted-foreground">保存常用代码和参考链接，随时带入 AI 助手。</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" size="sm" disabled={busy || preview} onClick={importExamples}>导入示例</Button>
        <Button variant="outline" size="sm" disabled={preview} onClick={() => create("bookmark")}><Plus />添加书签</Button>
        <Button size="sm" disabled={preview} onClick={() => create("snippet")}><Plus />新建代码片段</Button>
      </div>
    </header>

    <div className="grid items-start gap-5 xl:grid-cols-12">
      <section className="min-w-0 space-y-3 xl:col-span-8" aria-label="资产列表">
        <div className="space-y-3 rounded-2xl border bg-white p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-2">
            {filters.map(({ value, label }) => <Button key={value} size="sm" variant={type === value ? "secondary" : "ghost"}
              className={`rounded-full ${type === value ? "bg-[#F4F1EA] text-primary" : ""}`}
              aria-pressed={type === value} onClick={() => setType(value)}>{label}<span className="text-xs tabular-nums">{counts[value]}</span></Button>)}
            <label className="relative min-w-0 flex-1 basis-40 sm:ml-auto sm:max-w-64">
              <Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" />
              <Input className="pl-8" aria-label="搜索资产" placeholder="搜索标题、内容或标签" value={search} onChange={(event) => setSearch(event.target.value)} />
            </label>
          </div>
          {tags.length > 0 && <div className="flex flex-wrap gap-1.5" role="group" aria-label="标签筛选">
            {tags.map((item) => <Button key={item} size="sm" variant={item === tag ? "secondary" : "ghost"}
              aria-pressed={item === tag} className="h-auto max-w-full rounded-full whitespace-normal wrap-anywhere"
              onClick={() => setTag(tag === item ? "" : item)}>#{item}</Button>)}
          </div>}
        </div>

        {loadError && <div role="alert" className="rounded-2xl border bg-white p-3">{loadError} <Button variant="ghost" size="sm" onClick={refresh}>重试</Button></div>}
        {!loaded && !loadError && <p role="status">正在读取资产…</p>}
        {visible.map((item) => <AssetCard key={`${item.kind}:${assetId(item)}`} item={item} busy={busy || preview}
          onDelete={() => { setFeedback({ error: "", notice: "" }); setDeleting(item); }}
          onReuse={() => { setActive(item); focusPanel(); }} />)}
        {loaded && !visible.length && <div className="space-y-3 rounded-2xl border border-dashed bg-white p-6">
          <h3 className="font-semibold">{assets.length ? "没有匹配的资产" : "建立你的第一份资产"}</h3>
          <p className="text-sm text-muted-foreground">{assets.length ? "试试缩短关键词或清空筛选。" : "保存一段常用代码，或从 AI 日报与 GitHub 热榜收藏值得回看的内容。"}</p>
          <div className="flex flex-wrap items-center gap-2">{assets.length
            ? <Button variant="outline" size="sm" onClick={clearFilters}>清空筛选</Button>
            : <>
              <Button size="sm" disabled={preview} onClick={() => create("snippet")}><Plus />直接新建代码片段</Button>
              <Button variant="outline" size="sm" disabled={preview || busy} onClick={importExamples}>导入示例</Button>
              <a href="#/daily" className={buttonVariants({ variant: "ghost", size: "sm" })}>去 AI 日报看看<ArrowRight /></a>
            </>}
          </div>
        </div>}
      </section>

      <section ref={panel} tabIndex={-1} className="min-w-0 space-y-3 rounded-2xl border bg-[#F4F1EA] p-4 sm:p-5 xl:sticky xl:top-4 xl:col-span-4" aria-label="新建与复用工作台">
        <h3 className="pane-title">新建与复用工作台</h3>
        {feedback.notice && <p role="status" className="text-sm text-muted-foreground">{feedback.notice}</p>}
        {feedback.error && !deleting && <p role="alert" className="text-sm text-destructive">{feedback.error}</p>}
        {active ? <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="work-tag">AI 对话上下文</span>
            <Button variant="ghost" size="sm" onClick={() => setActive(undefined)}>返回新建</Button>
          </div>
          <pre className="max-h-72 overflow-auto rounded-xl border bg-white p-3 text-sm whitespace-pre-wrap wrap-anywhere">{contextPreview}</pre>
          <p className="text-xs text-muted-foreground">
            {contextPreview !== context ? "将带入前 4,000 字符。你可在发送前修改草稿。" : "将填入对话草稿，由你确认后发送。"}
          </p>
          <Button className="w-full" onClick={() => bringToChat(contextPreview, "已带入资产，请确认后发送。")}><Sparkles />打开 AI 助手对话</Button>
        </> : <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="新建资产类型">
            <Button size="sm" variant={mode === "snippet" ? "secondary" : "ghost"} aria-pressed={mode === "snippet"} onClick={() => setMode("snippet")}>新建代码片段</Button>
            <Button size="sm" variant={mode === "bookmark" ? "secondary" : "ghost"} aria-pressed={mode === "bookmark"} onClick={() => setMode("bookmark")}>新建书签</Button>
          </div>
          <AssetForm key={mode} kind={mode} busy={busy || preview} onSave={save} />
        </>}
      </section>
    </div>
    {deleting && <Dialog open onOpenChange={(open) => { if (!open && !busy) setDeleting(undefined); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>删除这条资产？</DialogTitle>
          <DialogDescription className="wrap-anywhere">「{deleting.title}」将从本机资产库移除。</DialogDescription>
        </DialogHeader>
        {feedback.error && <p role="alert" className="text-sm text-destructive">{feedback.error}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => setDeleting(undefined)}>取消</Button>
          <Button variant="destructive" disabled={busy} onClick={async () => {
            const id = assetId(deleting);
            const bookmark = deleting.kind === "bookmark";
            if (await mutate(() => api(`/api/${bookmark ? "collections" : "snippets"}/${encodeURIComponent(id)}`, "DELETE"), "资产已删除。", bookmark)) {
              if (active?.kind === deleting.kind && assetId(active) === id) setActive(undefined);
              if (tag && !assets.some((item) => assetId(item) !== id && item.tags.includes(tag))) setTag("");
              setDeleting(undefined);
            }
          }}>确认删除</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </div>;
}
