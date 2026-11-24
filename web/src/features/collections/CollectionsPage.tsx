import { Bookmark, ExternalLink, Trash2 } from "lucide-react";
import { api, useLoad } from "@/features/careers/api";
import { Button } from "@/components/ui/button";
import { useState } from "react";

export type BookmarkRecord = { key: string; title: string; summary: string; source: string; url: string | null; created_at: string };
export function collectionsChanged() { window.dispatchEvent(new Event("mini-paw:collections-changed")); }

export function CollectionsPage({ preview }: { preview: boolean }) {
  const query = useLoad<{ items: BookmarkRecord[] }>(preview ? undefined : "/api/collections");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  return <section className="work-pane space-y-4">
    <h2 className="pane-title flex items-center gap-2"><Bookmark className="size-5" />书签收藏</h2>
    {(query.error || error) && <p role="alert" className="text-destructive">{query.error || error}<Button variant="ghost" onClick={query.refresh}>重试</Button></p>}
    {!preview && !query.data && !query.error && <p role="status">正在读取收藏…</p>}
    <ul className="divide-y">{query.data?.items.map((item) => <li key={item.key} className="space-y-2 py-4">
      <div className="flex items-start justify-between gap-3"><h3 className="font-semibold wrap-anywhere">{item.title}</h3>
        <Button variant="ghost" size="icon-sm" aria-label={`取消收藏 ${item.title}`} disabled={!!busy} onClick={async () => {
          setBusy(item.key); setError("");
          try { await api(`/api/collections/${item.key}`, "DELETE"); query.refresh(); collectionsChanged(); }
          catch (err) { setError(err instanceof Error ? err.message : "删除失败"); }
          finally { setBusy(""); }
        }}><Trash2 /></Button></div>
      <p className="text-sm text-muted-foreground wrap-anywhere">{item.summary}</p>
      <p className="text-xs text-muted-foreground">{item.source} · {new Date(item.created_at).toLocaleString("zh-CN")}</p>
      {item.url && <a href={item.url} className="work-link inline-flex items-center gap-1 text-xs" target="_blank" rel="noreferrer">查看原文<ExternalLink className="size-3" /></a>}
    </li>)}</ul>
    {(preview || query.data?.items.length === 0) && <a href="#/daily" className="work-link text-sm">阅读 AI 日报，收藏第一条新闻 →</a>}
  </section>;
}
