import { useState } from "react";
import { api, useLoad } from "@/features/careers/api";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";

export function NewsTodoList() {
  const query = useLoad<{items:{id:string;title:string;context:string;due_at:string}[]}>("/api/daily-todos");
  const [busy,setBusy] = useState("");
  const [error,setError] = useState("");
  return <section className="work-pane mt-4 space-y-3">
    <h2 className="pane-title">新闻行动待办</h2>
    {(query.error || error) && <p role="alert">{query.error || error}<Button variant="ghost" onClick={query.refresh}>重试</Button></p>}
    {query.data?.items.length === 0 && <a href="#/daily" className="work-link text-sm">从 AI 日报中添加一条行动 →</a>}
    <ul className="divide-y">{query.data?.items.map((todo) => <li key={todo.id} className="flex items-start gap-3 py-3">
      <Checkbox aria-label={`完成 ${todo.title}`} checked={false} disabled={!!busy} onCheckedChange={async () => {
        setBusy(todo.id);setError("");
        try {await api(`/api/daily-todos/${todo.id}`,"PATCH",{});query.refresh();}
        catch(err){setError(err instanceof Error?err.message:"操作失败");}
        finally{setBusy("");}
      }}/>
      <div className="min-w-0"><p className="font-medium wrap-anywhere">{todo.title}</p>
        <p className="text-xs text-muted-foreground">{new Date(todo.due_at).toLocaleString("zh-CN")}</p>
        <details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">查看新闻背景</summary><p className="mt-2 whitespace-pre-wrap wrap-anywhere">{todo.context}</p></details>
      </div>
    </li>)}</ul>
  </section>;
}
