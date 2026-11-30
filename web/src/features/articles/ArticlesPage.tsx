import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { NewsMarkdown } from "@/features/daily/NewsDrawer";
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
  const savedRef = useRef(false);
  useHashLeaveGuard(!!editing, "放弃未保存的文章内容？", () => savedRef.current);
  const id = path.startsWith("/articles/") ? path.slice("/articles/".length) : "";
  const article = items.find((item) => item.id === id);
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
      <div className="flex flex-wrap items-center gap-3"><a className="work-link text-sm" href="#/articles">← 返回封面列表</a><span className="text-sm text-muted-foreground">{article ? `${article.category} / ${article.title}` : "文章详情"}</span><div className="ml-auto flex gap-2"><Button variant="outline" size="sm" disabled={!article} onClick={() => { if (article) void navigator.clipboard.writeText(article.body).catch(() => setError("复制失败，请检查浏览器权限。")); }}>复制全文（Markdown）</Button>{article && <><Button variant="outline" size="sm" onClick={() => { savedRef.current = false; setEditId(article.id); setEditing({ ...article, tags: article.tags.join(", ") }); }}>编辑</Button><Button variant="outline" size="sm" disabled={busy} onClick={() => void remove()}>删除</Button></>}</div></div>
      {article ? <article className="work-pane mx-auto max-w-3xl space-y-4"><p className="text-sm text-muted-foreground">{article.category} · {new Date(article.created_at).toLocaleDateString("zh-CN")}</p><h2 className="text-3xl font-semibold">{article.title}</h2><NewsMarkdown text={article.body} /></article> : <p role="status">{loading ? "正在读取文章…" : "找不到该文章。"}</p>}
    </> : <>
      <div className="flex flex-wrap items-center gap-2"><div className="flex flex-wrap gap-2">{["全部", ...categories].map((c) => <Button key={c} size="sm" className="rounded-full" variant={category === c ? "default" : "outline"} aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</Button>)}</div><Input className="ml-auto max-w-64" aria-label="搜索文章" placeholder="搜索文章" value={query} onChange={(e) => setQuery(e.target.value)} /><Button disabled={preview} onClick={() => { savedRef.current = false; setEditId(undefined); setEditing(emptyDraft); }}>新建文章</Button></div>
      {loading ? <p role="status">正在读取文章…</p> : !visible.length ? <p className="work-pane text-sm text-muted-foreground">{items.length ? "没有匹配的文章。" : preview ? "预览模式暂无文章，请进入工作台创建。" : "暂无文章，点击新建文章开始记录。"}</p> : <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">{visible.map((item) => <a key={item.id} href={`#/articles/${item.id}`} className="work-pane flex flex-col gap-3 hover:border-primary"><div className="rounded-xl bg-gradient-to-br from-blue-100 to-slate-100 p-4 text-xs text-slate-700"><div className="flex justify-between gap-2"><span>{item.category}</span><time>{new Date(item.created_at).toLocaleDateString("zh-CN")}</time></div><p className="mt-5">{item.tags.map((tag) => `#${tag}`).join(" ") || "文章"}</p></div><h2 className="text-lg font-semibold">{item.title}</h2><p className="line-clamp-3 text-sm text-muted-foreground">{item.body.replace(/[#*`\[\]]/g, "")}</p><div className="mt-auto flex justify-between text-xs text-muted-foreground"><span>约 {Math.max(1, Math.ceil(item.body.length / 400))} 分钟阅读</span><span>阅读全文 →</span></div></a>)}</div>}
    </>}
  </div>;
}
