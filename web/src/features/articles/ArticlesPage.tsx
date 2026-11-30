import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NewsMarkdown } from "@/features/daily/NewsDrawer";
import { bringToChat } from "@/features/prompts/api";
import { useHashLeaveGuard } from "@/lib/useHashLeaveGuard";

const categories = ["简报", "AI 日报", "随记", "技术复盘"] as const;
type Category = typeof categories[number];
type Article = { id: string; title: string; category: Category; body: string; tags: string[]; created_at: string; updated_at: string };
type Draft = { title: string; category: Category; body: string; tags: string };
const emptyDraft: Draft = { title: "", category: "技术复盘", body: "", tags: "" };

export function ArticlesPage({ preview, path }: { preview: boolean; path: string }) {
  const [items, setItems] = useState<Article[]>([]);
  const [category, setCategory] = useState("全部");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Draft | null>(null);
  const [editId, setEditId] = useState<string>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!preview);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [headings, setHeadings] = useState<{ id: string; text: string; level: number }[]>([]);
  const bodyRef = useRef<HTMLDivElement>(null);
  const savedRef = useRef(false);
  useHashLeaveGuard(!!editing, "放弃未保存的文章内容？", () => savedRef.current);
  const id = path.startsWith("/articles/") ? path.slice("/articles/".length) : "";
  const article = items.find((item) => item.id === id);
  useEffect(() => {
    setCopied(false);
    const root = bodyRef.current;
    if (!root || !article) { setHeadings([]); return; }
    const first = root.querySelector(".brief-markdown > :first-child");
    if (first instanceof HTMLElement && first.tagName === "H1") first.hidden = first.textContent?.trim() === article.title.trim();
    setHeadings(Array.from(root.querySelectorAll("h2, h3")).map((heading, index) => {
      const id = `article-heading-${index}`; heading.id = id;
      return { id, text: heading.textContent ?? "", level: Number(heading.tagName[1]) };
    }));
  }, [article, editing]);
  async function refresh() {
    try {
      const response = await fetch("/api/articles");
      if (!response.ok) throw new Error("无法读取文章，请重试。");
      setItems((await response.json()).items); setError("");
    } catch (err) { setError(err instanceof Error ? err.message : "读取失败"); }
    finally { setLoading(false); }
  }
  useEffect(() => { if (!preview) void refresh(); }, [preview]);
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (!editing || busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(editId ? `/api/articles/${encodeURIComponent(editId)}` : "/api/articles", {
        method: editId ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...editing, tags: editing.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean) }),
      });
      if (!response.ok) throw new Error("保存失败，请检查标题、正文和标签后重试。");
      const saved: Article = await response.json();
      await refresh(); setEditing(null); savedRef.current = true; location.hash = `/articles/${saved.id}`;
    } catch (err) { setError(err instanceof Error ? err.message : "保存失败"); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!article || busy || !window.confirm(`确定删除文章《${article.title}》吗？`)) return;
    setBusy(true);
    try {
      const response = await fetch(`/api/articles/${encodeURIComponent(article.id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error("删除失败，请重试。");
      await refresh(); location.hash = "/articles";
    } catch (err) { setError(err instanceof Error ? err.message : "删除失败"); }
    finally { setBusy(false); }
  }
  const visible = items.filter((item) => (category === "全部" || item.category === category) && `${item.title} ${item.body} ${item.tags.join(" ")}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="space-y-4">
    {error && <p role="alert" className="text-sm text-destructive">{error} <button className="work-link" onClick={() => void refresh()}>重试</button></p>}
    {editing ? <form className="work-pane mx-auto max-w-3xl space-y-4" onSubmit={save}>
      <h2 className="pane-title">{editId ? "编辑文章" : "新建文章"}</h2>
      <label className="block space-y-1 text-sm">标题<Input required maxLength={120} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} /></label>
      <label className="block space-y-1 text-sm">分类<select className="w-full rounded-lg border bg-transparent p-2" value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value as Category })}>{categories.map((c) => <option key={c}>{c}</option>)}</select></label>
      <label className="block space-y-1 text-sm">标签（逗号分隔）<Input value={editing.tags} onChange={(e) => setEditing({ ...editing, tags: e.target.value })} /></label>
      <label className="block space-y-1 text-sm">正文（Markdown）<Textarea required maxLength={50000} rows={14} value={editing.body} onChange={(e) => setEditing({ ...editing, body: e.target.value })} /></label>
      <div className="flex gap-2"><Button disabled={busy}>保存文章</Button><Button type="button" variant="outline" disabled={busy} onClick={() => { if (window.confirm("放弃未保存的内容？")) setEditing(null); }}>取消</Button></div>
    </form> : id ? <>
      <div className="article-layout mx-auto max-w-6xl">
        <div className="article-toolbar flex flex-wrap items-center gap-2">
          <a className="rounded-lg px-3 py-2 text-sm hover:bg-accent" href="#/articles">← 返回封面列表</a>
          <span className="text-sm text-muted-foreground">知识专栏{article ? ` / ${article.category}` : ""}</span>
          <div className="ml-auto flex flex-wrap gap-2"><Button variant="outline" size="sm" disabled={!article} onClick={async () => { try { if (!article) return; await navigator.clipboard.writeText(article.body); setCopied(true); } catch { setError("复制失败，请检查浏览器权限。"); } }}>{copied ? "已复制" : "复制全文（Markdown）"}</Button>{article && <><Button variant="outline" size="sm" onClick={() => { savedRef.current = false; setEditId(article.id); setEditing({ ...article, tags: article.tags.join(", ") }); }}>编辑</Button><Button className="hover:border-red-200 hover:bg-red-50 hover:text-red-700" variant="outline" size="sm" disabled={busy} onClick={() => void remove()}>删除</Button></>}</div>
        </div>
        {article ? <div className="article-columns">
          <div className="min-w-0 space-y-4"><article className="work-pane article-reading">
            <header className="space-y-4 border-b pb-6"><div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground"><span className="work-tag">{article.category}</span><time>{new Date(article.created_at).toLocaleDateString("zh-CN")}</time><span>约 {Math.max(1, Math.ceil(article.body.length / 400))} 分钟阅读 · {article.body.length} 字</span></div><h2 className="text-3xl font-semibold leading-tight">{article.title}</h2>{article.tags.length > 0 && <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">{article.tags.map((tag) => <span key={tag}>#{tag}</span>)}</div>}</header>
            <div ref={bodyRef} className="article-markdown pt-6"><NewsMarkdown text={article.body} /></div>
          </article>
          <nav aria-label="文章切换" className="grid gap-3 sm:grid-cols-2">{(() => { const index = items.findIndex((item) => item.id === article.id); return [["上一篇", items[index - 1]], ["下一篇", items[index + 1]]].map(([label, next]) => next && typeof next !== "string" ? <a key={label as string} href={`#/articles/${next.id}`} className="work-pane text-sm hover:border-primary"><span className="block text-xs text-muted-foreground">{label as string}</span><span className="mt-2 block">{next.title}</span></a> : <div key={label as string} className="work-pane text-xs text-muted-foreground">{label as string} · 没有更多文章</div>); })()}</nav></div>
          <aside className="article-sidebar space-y-4"><section className="work-pane space-y-3"><h3 className="text-sm font-semibold">本篇目录</h3>{headings.length ? <nav aria-label="本篇目录" className="space-y-2">{headings.map((heading) => <button key={heading.id} type="button" className={`block w-full text-left text-sm text-muted-foreground hover:text-primary ${heading.level === 3 ? "pl-3" : ""}`} onClick={() => document.getElementById(heading.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}>{heading.text}</button>)}</nav> : <p className="text-xs text-muted-foreground">暂无二级或三级标题</p>}</section><section className="work-pane space-y-3"><h3 className="text-sm font-semibold">文档信息</h3><p className="text-xs text-muted-foreground">更新于 {new Date(article.updated_at).toLocaleDateString("zh-CN")}</p><Button variant="outline" size="sm" onClick={() => bringToChat(`请帮我分析这篇文章：${article.title}\n\n${article.body}`.slice(0, 4000))}>带入 AI 助手追问</Button></section></aside>
        </div> : <p role="status">{loading ? "正在读取文章…" : "找不到该文章。"}</p>}
      </div>
    </> : <>
      <div className="flex flex-wrap items-center gap-2"><div className="flex flex-wrap gap-2">{["全部", ...categories].map((c) => <Button key={c} size="sm" className="rounded-full" variant={category === c ? "default" : "outline"} aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</Button>)}</div><Input className="ml-auto max-w-64" aria-label="搜索文章" placeholder="搜索文章" value={query} onChange={(e) => setQuery(e.target.value)} /><Button disabled={preview} onClick={() => { savedRef.current = false; setEditId(undefined); setEditing(emptyDraft); }}>新建文章</Button></div>
      {loading ? <p role="status">正在读取文章…</p> : !visible.length ? <p className="work-pane text-sm text-muted-foreground">{items.length ? "没有匹配的文章。" : preview ? "预览模式暂无文章，请进入工作台创建。" : "暂无文章，点击新建文章开始记录。"}</p> : <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">{visible.map((item) => <a key={item.id} href={`#/articles/${item.id}`} className="work-pane flex flex-col gap-3 hover:border-primary"><div className="rounded-xl bg-gradient-to-br from-blue-100 to-slate-100 p-4 text-xs text-slate-700"><div className="flex justify-between gap-2"><span>{item.category}</span><time>{new Date(item.created_at).toLocaleDateString("zh-CN")}</time></div><p className="mt-5">{item.tags.map((tag) => `#${tag}`).join(" ") || "文章"}</p></div><h2 className="text-lg font-semibold">{item.title}</h2><p className="line-clamp-3 text-sm text-muted-foreground">{item.body.replace(/[#*`\[\]]/g, "")}</p><div className="mt-auto flex justify-between text-xs text-muted-foreground"><span>约 {Math.max(1, Math.ceil(item.body.length / 400))} 分钟阅读</span><span>阅读全文 →</span></div></a>)}</div>}
    </>}
  </div>;
}
