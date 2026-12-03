import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { BookmarkPlus, Check, Copy, Pencil, Plus, Search, Send, Sparkles, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { examplePrompts } from "@/features/workspace/examples";
import * as api from "./api";
import type { Prompt, PromptInput } from "./api";
import { extractVariables, renderPrompt } from "./variables";

export function PromptList({ prompts, preview, onBring, onEdit, onDelete, onSelect, onPin, selected }: {
  prompts: Prompt[]; preview: boolean; onBring: (prompt: Prompt) => void; onEdit: (prompt: Prompt) => void;
  onDelete: (prompt: Prompt) => void; onSelect?: (prompt: Prompt) => void; onPin?: (prompt: Prompt) => void; selected?: string;
}) {
  if (!prompts.length) return null;
  return <ul className="space-y-3">{prompts.map((prompt) => <li key={prompt.id}
    className={`prompt-card space-y-3 ${selected === prompt.id ? "prompt-selected" : ""}`}>
    <div className="flex items-start justify-between gap-3">
      <button type="button" className="min-w-0 text-left font-semibold wrap-anywhere hover:text-primary" onClick={() => onSelect?.(prompt)}>{prompt.name}</button>
      <Button size="icon-sm" variant="ghost" disabled={preview} aria-label={`${prompt.pinned ? "取消置顶" : "置顶"}模板：${prompt.name}`}
        aria-pressed={!!prompt.pinned} onClick={() => onPin?.(prompt)}><Star className={prompt.pinned ? "fill-current text-primary" : ""} /></Button>
    </div>
    <p className="text-sm text-muted-foreground wrap-anywhere">{prompt.content.length > 60 ? `${prompt.content.slice(0, 60)}…` : prompt.content}</p>
    <div className="flex flex-wrap gap-1.5"><span className="work-tag">{extractVariables(prompt.content).length} 个变量</span>
      {prompt.tags.map((tag) => <span key={tag} className="work-tag">{tag}</span>)}</div>
    <div className="flex flex-wrap items-center gap-1 border-t pt-2">
      <Button variant="ghost" size="sm" disabled={preview} onClick={() => onBring(prompt)}><Copy />复制</Button>
      <Button variant="ghost" size="sm" disabled={preview} aria-label={`编辑模板：${prompt.name}`} onClick={() => onEdit(prompt)}><Pencil />编辑</Button>
      <Button variant="ghost" size="sm" disabled={preview} aria-haspopup="dialog" aria-label={`删除模板：${prompt.name}`} onClick={() => onDelete(prompt)}><Trash2 />删除</Button>
      <time className="ml-auto text-xs text-muted-foreground" dateTime={prompt.updated_at}>{new Date(prompt.updated_at).toLocaleDateString("zh-CN")}</time>
    </div>
  </li>)}</ul>;
}

function PromptForm({ original, onDone, onCancel }: { original?: Prompt; onDone: (prompt: Prompt) => void; onCancel: () => void }) {
  const [name, setName] = useState(original?.name ?? "");
  const [content, setContent] = useState(original?.content ?? "");
  const [tags, setTags] = useState(original?.tags.join(", ") ?? "");
  const [variable, setVariable] = useState("");
  const [pending, setPending] = useState<PromptInput | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const text = useRef<HTMLTextAreaElement>(null);

  function insert(value: string) {
    const cleaned = value.trim();
    if (!cleaned || /[{}\r\n]/.test(cleaned)) { setError("请输入不含大括号或换行的变量名。"); return; }
    const input = text.current;
    if (!input) return;
    const start = input.selectionStart, end = input.selectionEnd;
    const token = `{{${cleaned}}}`;
    if (content.length - (end - start) + token.length > 4000) { setError("正文最多 4000 字符。"); return; }
    setContent(content.slice(0, start) + token + content.slice(end));
    setError("");
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + token.length, start + token.length); });
  }
  async function persist(fields: PromptInput) {
    setBusy(true);
    try {
      onDone(original ? await api.updatePrompt(original.id, fields) : await api.createPrompt(fields));
    } catch (err) { setError(err instanceof Error ? err.message : "保存失败"); }
    finally { setBusy(false); }
  }
  function save(event: FormEvent) {
    event.preventDefault(); setError("");
    if (!content.trim()) { setError("请填写正文。"); return; }
    const parsed = api.normalizeTags(tags.split(/[,，]/));
    if (parsed.some((tag) => tag.length > 30)) { setError("每个标签最多 30 字符。"); return; }
    const fields = { name: name.trim(), content, tags: parsed };
    if (original && (fields.name !== original.name || fields.content !== original.content || fields.tags.join(",") !== original.tags.join(","))) {
      setPending(fields);
    } else if (original) onDone(original);
    else void persist(fields);
  }
  return <form className="space-y-4" onSubmit={save}>
    <div><h2 className="pane-title">{original ? "编辑模板" : "新建模板"}</h2><p className="mt-1 text-xs text-muted-foreground">使用变量，让同一模板适用于不同场景。</p></div>
    <label className="grid gap-1.5 text-sm font-medium">名称<Input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required disabled={busy} /></label>
    <div className="space-y-2">
      <label htmlFor="prompt-body" className="text-sm font-medium">正文</label>
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted p-2">
        <span className="text-xs text-muted-foreground">快捷插入</span>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => insert("目标内容")}>{"{{目标内容}}"}</Button>
        <Input aria-label="自定义变量名" className="h-8 w-36 bg-white" placeholder="自定义变量名" value={variable} onChange={(event) => setVariable(event.target.value)} />
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => insert(variable)}><Plus />插入</Button>
      </div>
      <Textarea ref={text} id="prompt-body" value={content} onChange={(event) => setContent(event.target.value)} maxLength={4000} required className="min-h-52" disabled={busy} />
    </div>
    <label className="grid gap-1.5 text-sm font-medium">标签（逗号分隔）<Input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="写作与简报, 周报" disabled={busy} /></label>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex gap-2"><Button type="submit" disabled={busy}>{busy ? "保存中…" : original ? "保存修改" : "创建模板"}</Button>
      <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>取消</Button></div>
    {pending && <Dialog open onOpenChange={(open) => { if (!open && !busy) setPending(null); }}>
      <DialogContent showCloseButton={false}><DialogHeader><DialogTitle>保存修改？</DialogTitle><DialogDescription>修改将覆盖已保存的模板「{original?.name}」。</DialogDescription></DialogHeader>
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={() => setPending(null)}>取消</Button>
          <Button type="button" disabled={busy} onClick={() => void persist(pending)}>保存修改</Button></DialogFooter>
      </DialogContent>
    </Dialog>}
  </form>;
}

function PromptPreview({ prompt, preview }: { prompt: Prompt; preview: boolean }) {
  const variables = useMemo(() => extractVariables(prompt.content), [prompt.content]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("");
  const rendered = renderPrompt(prompt.content, values);
  const tooLong = rendered.length > 4000;
  async function copy() {
    try { await navigator.clipboard.writeText(rendered); setStatus("已复制结果"); }
    catch { setStatus("复制失败，请手动选择下方内容。"); }
  }
  return <section className="space-y-4" aria-label="模板变量调试">
    <div><p className="text-xs text-muted-foreground">模板预览</p><h2 className="mt-1 text-xl font-semibold wrap-anywhere">{prompt.name}</h2></div>
    {variables.length ? <div className="space-y-3"><h3 className="text-sm font-semibold">填写变量 <span className="font-normal text-muted-foreground">· {variables.length} 项</span></h3>
      {variables.map((variable) => <label key={variable} className="grid gap-1.5 text-sm">{variable}
        <Textarea rows={2} value={values[variable] ?? ""} placeholder={`填写${variable}`} onChange={(event) => { setValues({ ...values, [variable]: event.target.value }); setStatus(""); }} />
      </label>)}</div> : <p className="text-sm text-muted-foreground">此模板没有变量，可以直接复用。</p>}
    <div className="space-y-2"><h3 className="text-sm font-semibold">实时渲染预览</h3>
      <div className="max-h-72 overflow-auto rounded-xl border bg-muted p-4 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere select-text">{rendered}</div>
      {variables.some((name) => !values[name]) && <p className="text-xs text-muted-foreground">未填写的变量会保留占位符。</p>}
      {tooLong && <p role="alert" className="text-xs text-destructive">结果超过对话输入上限 4000 字符，请缩短后发送。</p>}
    </div>
    <div className="flex flex-wrap gap-2"><Button type="button" onClick={() => void copy()}><Copy />一键复制结果</Button>
      <Button type="button" variant="outline" disabled={preview || tooLong} onClick={() => api.bringToChat(rendered)}><Send />发送到 AI 助手</Button></div>
    {status && <p role="status" className="text-xs text-muted-foreground">{status}</p>}
  </section>;
}

export function PromptPage({ preview }: { preview: boolean }) {
  const [items, setItems] = useState<Prompt[]>(preview ? examplePrompts : []);
  const [loading, setLoading] = useState(!preview);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [selected, setSelected] = useState<string>("");
  const [form, setForm] = useState<"new" | Prompt | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Prompt | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    setLoading(true);
    api.listPrompts(controller.signal).then((results) => {
      if (controller.signal.aborted) return;
      setItems(results); setError("");
      setSelected((previous) => results.some(({ id }) => id === previous) ? previous : results[0]?.id ?? "");
    }, (err: unknown) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "无法读取模板");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [preview, attempt]);

  const tags = [...new Set(items.flatMap((item) => item.tags))].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const visible = api.filterPrompts(items, q).filter((item) => !tag || item.tags.includes(tag))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updated_at.localeCompare(a.updated_at));
  const current = items.find((item) => item.id === selected);
  function refresh() { setAttempt((value) => value + 1); }
  async function copy(content: string) {
    try { await navigator.clipboard.writeText(content); setNotice("已复制模板正文。"); }
    catch { setError("复制失败，请在预览中手动复制。"); }
  }
  async function importSamples() {
    setBusy(true); setError(""); setNotice("");
    let added = 0;
    try {
      const response = await fetch("/api/prompts/import-examples", { method: "POST" });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error?.message ?? "导入失败");
      added = payload.added;
      setNotice(added ? `已导入 ${added} 个示例模板。` : "精选模板已存在。");
    } catch (err) { setError(err instanceof Error ? err.message : "导入失败"); }
    finally { setBusy(false); refresh(); }
  }
  const showDetail = Boolean(current || form);
  return <div className="space-y-4">
    <div className="prompt-header"><div><h1 className="text-3xl font-semibold tracking-tight">Prompt 模板</h1><p className="mt-1 text-sm text-muted-foreground">沉淀常用指令，填入变量后随时复用。</p></div>
      <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={preview || busy} onClick={() => void importSamples()}><Sparkles />导入示例模板</Button>
        <Button disabled={preview || busy} onClick={() => setForm("new")}><Plus />新建模板</Button></div></div>
    <div className={`prompt-filter space-y-3 ${showDetail ? "max-[959px]:hidden" : ""}`}>
      <div className="relative"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" /><Input className="pl-9 bg-white" aria-label="搜索模板" placeholder="搜索模板名称、正文或标签" value={q} onChange={(event) => setQ(event.target.value)} /></div>
      <div className="flex flex-wrap gap-2"><Button size="sm" className="rounded-full" variant={!tag ? "default" : "outline"} aria-pressed={!tag} onClick={() => setTag("")}>全部</Button>
        {tags.map((value) => <Button key={value} size="sm" className="rounded-full" variant={tag === value ? "default" : "outline"} aria-pressed={tag === value} onClick={() => setTag(value)}>{value}</Button>)}</div>
    </div>
    {(error || notice) && <p role={error ? "alert" : "status"} className={error ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>{error || notice}{error && <Button variant="ghost" size="sm" onClick={refresh}>刷新</Button>}</p>}
    <div className="grid items-start gap-4 min-[960px]:grid-cols-12">
      <section className={`min-w-0 space-y-3 min-[960px]:col-span-7 ${showDetail ? "max-[959px]:hidden" : ""}`} aria-label="模板列表">
        <div className="flex items-center justify-between"><h2 className="pane-title">模板库</h2><span className="text-xs text-muted-foreground">{visible.length} 个模板</span></div>
        {loading && <p role="status">正在读取模板…</p>}
        <PromptList prompts={visible} preview={preview} selected={selected}
          onSelect={(item) => { setSelected(item.id); setForm(null); }} onBring={(item) => void copy(item.content)}
          onEdit={setForm} onDelete={setPendingDelete} onPin={async (item) => {
            setError("");
            try { const saved = await api.updatePrompt(item.id, { pinned: !item.pinned }); setItems((list) => list.map((value) => value.id === saved.id ? saved : value)); }
            catch (err) { setError(err instanceof Error ? err.message : "置顶失败"); }
          }} />
        {!loading && !error && !visible.length && <div className="prompt-card flex flex-col items-center gap-3 py-10 text-center">
          <BookmarkPlus className="size-8 text-primary" /><p className="font-medium">{items.length ? "没有找到匹配的模板" : "从一条好用的指令开始"}</p>
          <p className="text-sm text-muted-foreground">{items.length ? "试试其他关键词或标签，也可以导入精选模板。" : "导入精选模板，或创建适合自己工作流程的模板。"}</p>
          <Button disabled={preview || busy} onClick={() => void importSamples()}><Sparkles />一键导入精选模板</Button>
        </div>}
      </section>
      <aside className={`prompt-panel prompt-card min-w-0 min-[960px]:col-span-5 ${showDetail ? "" : "max-[959px]:hidden"}`}>
        {current && !form && <Button variant="outline" className="mb-3 min-h-11 min-[960px]:hidden" onClick={() => {
          setSelected("");
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>('input[aria-label="搜索模板"]')?.focus());
        }}>返回模板列表</Button>}
        {form ? <PromptForm key={form === "new" ? "new" : form.id} original={form === "new" ? undefined : form}
          onCancel={() => setForm(null)} onDone={(saved) => { setForm(null); setSelected(saved.id); refresh(); setNotice("模板已保存。"); }} />
          : current ? <PromptPreview key={current.id} prompt={current} preview={preview} />
            : <div className="space-y-3 py-8 text-center"><Sparkles className="mx-auto size-7 text-primary" /><h2 className="font-semibold">选择一个模板开始</h2><p className="text-sm text-muted-foreground">选择模板后填写变量，预览并发送到 AI 助手。</p></div>}
      </aside>
    </div>
    {pendingDelete && <Dialog open onOpenChange={(open) => { if (!open) setPendingDelete(null); }}>
      <DialogContent showCloseButton={false}><DialogHeader><DialogTitle>删除模板「{pendingDelete.name}」？</DialogTitle><DialogDescription>删除后无法恢复。</DialogDescription></DialogHeader>
        <DialogFooter><Button variant="outline" onClick={() => setPendingDelete(null)}>取消</Button><Button variant="destructive" disabled={busy} onClick={async () => {
          setBusy(true); setError("");
          try { await api.deletePrompt(pendingDelete.id); setPendingDelete(null); if (selected === pendingDelete.id) { setSelected(""); setForm(null); } refresh(); }
          catch (err) { setError(err instanceof Error ? err.message : "删除失败"); setPendingDelete(null); }
          finally { setBusy(false); }
        }}>删除</Button></DialogFooter></DialogContent>
    </Dialog>}
  </div>;
}
