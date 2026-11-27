import { useState, type FormEvent } from "react";
import { ArrowRight, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { localTimeZone } from "@/features/careers/time";
import { localDueTime } from "@/features/reminders/time";

export type TaskSource = "reminders" | "news";
export type FeedTask = { id: string; title: string; due_at: string; completed_at: string | null; company?: string; context?: string };
export const taskTitles = { reminders: "站内提醒", news: "新闻行动待办" };

export function FeedTaskForm({ source, save, disabled }: {
  source: TaskSource; save: (title: string, due: string, context: string) => Promise<void>; disabled: boolean;
}) {
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const title = String(fields.get("title")).trim();
    const [date, time] = String(fields.get("due")).split("T");
    setError("");
    try {
      if (!title) throw Error("请输入标题。");
      await save(title, localDueTime(date, time), String(fields.get("context") ?? "").trim());
      form.reset();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "创建失败，请重试。");
    }
  }
  return <form className="grid gap-3" onSubmit={(event) => void submit(event)}>
    <label className="grid gap-1 text-sm">标题<Input name="title" maxLength={200} required placeholder={source === "news" ? "例如：试用日报提到的工具" : "例如：回查本周简报"} disabled={disabled} /></label>
    <label className="grid min-w-0 gap-1 text-sm">时间<Input type="datetime-local" name="due" required className="min-w-0" disabled={disabled} /></label>
    {source === "news" && <label className="grid gap-1 text-sm">标签或背景（可选）<Input name="context" maxLength={300} disabled={disabled} /></label>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <Button type="submit" size="sm" className="justify-self-start" disabled={disabled}><Plus aria-hidden="true" />创建{taskTitles[source]}</Button>
  </form>;
}

export function FeedTasks({ source, items, loading, error, disabled, save, complete, remove }: {
  source: TaskSource; items: FeedTask[]; loading: boolean; error?: string; disabled: boolean;
  save: (title: string, due: string, context: string) => Promise<void>;
  complete: (id: string) => void; remove: (id: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const title = taskTitles[source];
  return <section id={source} className="prompt-card scroll-mt-4 space-y-3" aria-label={title}>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="pane-title">{title}</h2>{source === "reminders" && <p className="text-xs text-muted-foreground">{localTimeZone()}</p>}</div>
      <Button size="sm" variant="outline" aria-expanded={adding} disabled={disabled} onClick={() => setAdding(!adding)}><Plus aria-hidden="true" />{adding ? "收起表单" : "快速添加"}</Button>
    </header>
    {adding && <div className="rounded-xl bg-[#F4F1EA] p-3"><FeedTaskForm source={source} disabled={disabled} save={async (...args) => { await save(...args); setAdding(false); }} /></div>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {loading ? <p role="status" className="text-sm text-muted-foreground">正在读取…</p> : !items.length && !error
      ? <p className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">当前没有{title}，可用上方「快速添加」新建。</p> : null}
    {!!items.length && <ul className="divide-y">{items.map((item) => <li key={item.id} className="flex items-start gap-3 py-3">
      <Checkbox className="mt-1" aria-label={`${item.completed_at ? "已完成" : "完成"} ${item.title}`} checked={!!item.completed_at}
        disabled={disabled || !!item.completed_at} onCheckedChange={() => complete(item.id)} />
      <div className="min-w-0 flex-1">
        <p className={`wrap-anywhere font-medium ${item.completed_at ? "text-muted-foreground line-through" : ""}`}>{item.title}</p>
        <p className="text-xs text-muted-foreground">{item.company && `${item.company} · `}<time dateTime={item.due_at}>{new Date(item.due_at).toLocaleString("zh-CN")}</time></p>
        {item.context && <details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">查看背景</summary><p className="mt-2 whitespace-pre-wrap wrap-anywhere">{item.context}</p></details>}
      </div>
      {source === "reminders" && <Button size="icon-sm" variant="ghost" aria-label={`删除 ${item.title}`} disabled={disabled} onClick={() => remove(item.id)}><Trash2 aria-hidden="true" /></Button>}
    </li>)}</ul>}
    {source === "news" && <a href="#/daily" className="work-link inline-flex items-center gap-1 text-sm">从 AI 日报中添加一条行动 <ArrowRight className="size-4" aria-hidden="true" /></a>}
  </section>;
}
