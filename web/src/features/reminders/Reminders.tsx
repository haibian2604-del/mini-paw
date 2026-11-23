import { BellPlus, CalendarClock, Check, RefreshCw, Save } from "lucide-react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { lazy, Suspense, useEffect, useId, useState, type FormEvent } from "react";
import { zhCN } from "date-fns/locale";
import { Button } from "@/components/ui/button";
import { api } from "@/features/careers/api";
import { classifyReminders, localDate, localDueTime } from "./time";

const Calendar = lazy(() => import("@/components/ui/calendar").then(({ Calendar }) => ({ default: Calendar })));

type Reminder = {
  id: string; job_id: string; company: string; title: string;
  kind: "interview" | "follow_up"; due_at: string; completed_at: string | null; is_due: boolean;
};
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function useReminders() {
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<Reminder[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void api<{ items: Reminder[] }>("/api/reminders", "GET", undefined, controller.signal).then(
      ({ items }) => { if (!controller.signal.aborted) { setItems(items); setError(""); } },
      (error: unknown) => { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "无法读取提醒。"); },
    );
    const refreshVisible = () => {
      if (!document.hidden) setAttempt((value) => value + 1);
    };
    const timer = window.setInterval(refreshVisible, 60000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [attempt]);
  return { items, error, refresh: () => setAttempt((value) => value + 1) };
}

function ReminderForm({ jobId, initial, onSaved }: {
  jobId: string; initial?: Reminder; onSaved: () => void;
}) {
  const id = useId();
  const initialDate = initial ? new Date(initial.due_at) : new Date();
  const [day, setDay] = useState<Date | undefined>(initialDate);
  const initialTime = initial ? `${String(initialDate.getHours()).padStart(2, "0")}:${String(initialDate.getMinutes()).padStart(2, "0")}` : "09:00";
  const [kind, setKind] = useState<Reminder["kind"]>("interview");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const time = String(new FormData(event.currentTarget).get("time"));
    setBusy(true);
    setError("");
    try {
      if (!day) throw new Error("请选择提醒日期。");
      const due_at = localDueTime(localDate(day), time);
      await api(initial ? `/api/reminders/${initial.id}` : `/api/jobs/${jobId}/reminders`,
        initial ? "PATCH" : "POST", initial ? { due_at } : { kind, due_at });
      onSaved();
    } catch (error) { setError(error instanceof Error ? error.message : "保存提醒失败。"); }
    finally { setBusy(false); }
  }
  return (
    <form className="space-y-3 rounded-lg border p-3" onSubmit={save}>
      {!initial && <label className="grid gap-1">提醒类型<NativeSelect className="w-full" value={kind} disabled={busy}
        onChange={(event) => setKind(event.target.value as Reminder["kind"])}>
        <option value="interview">面试</option><option value="follow_up">跟进</option>
      </NativeSelect></label>}
      <div role="group" aria-labelledby={id}>
        <p className="font-medium" id={id}>提醒日期</p>
        <div className="overflow-x-auto"><Suspense fallback={<p role="status">正在加载日历…</p>}><Calendar mode="single" selected={day} onSelect={setDay} locale={zhCN} disabled={busy} /></Suspense></div>
      </div>
      <label className="grid gap-1">提醒时间<Input type="time" name="time" className="w-full" defaultValue={initialTime} required disabled={busy} /></label>
      <p className="text-sm text-muted-foreground">本机时区 · {timezone}</p>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <Button type="submit" disabled={busy || !day}><Save aria-hidden="true" />{busy ? "保存中…" : initial ? "保存改期" : "创建提醒"}</Button>
    </form>
  );
}

export function Reminders({ jobId, summary = false }: { jobId?: string; summary?: boolean }) {
  const query = useReminders();
  const [editing, setEditing] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState("");
  const items = (query.items ?? []).filter((item) => !jobId || item.job_id === jobId);
  const groups = classifyReminders(items);
  async function complete(item: Reminder) {
    setBusy(item.id);
    setError("");
    try {
      await api(`/api/reminders/${item.id}`, "PATCH", { completed: true });
      query.refresh();
    } catch (error) { setError(error instanceof Error ? error.message : "无法完成提醒。"); }
    finally { setBusy(undefined); }
  }

  function rows(values: Reminder[]) {
    if (!values.length) return <p className="py-3 text-sm text-muted-foreground">暂无事项。</p>;
    return <ul className="divide-y">{values.map((item) => (
      <li key={item.id} className="space-y-3 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <a className="work-link wrap-anywhere" href={`#/jobs/${item.job_id}`}>{item.company} · {item.title}</a>
            <p className="text-sm text-muted-foreground">{item.kind === "interview" ? "面试" : "跟进"} · {new Date(item.due_at).toLocaleString("zh-CN", { timeZoneName: "shortOffset" })}</p>
            {item.is_due && <span className="work-tag">已到期</span>}
          </div>
          {!summary && <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={busy === item.id} onClick={() => setEditing(editing === item.id ? undefined : item.id)}><CalendarClock aria-hidden="true" />改期</Button>
            <Button size="sm" disabled={busy === item.id} onClick={() => void complete(item)}><Check aria-hidden="true" />完成</Button>
          </div>}
        </div>
        {!summary && editing === item.id && <ReminderForm jobId={item.job_id} initial={item} onSaved={() => { setEditing(undefined); query.refresh(); }} />}
      </li>
    ))}</ul>;
  }
  return (
    <section className="work-pane col-span-full space-y-4" aria-labelledby="reminder-heading">
      <div className="pane-heading">
        <h2 className="pane-title" id="reminder-heading">{summary ? "今日待办与面试" : "站内提醒"}</h2>
        {jobId && <Button variant="outline" onClick={() => setCreating(!creating)}><BellPlus aria-hidden="true" />{creating ? "收起提醒表单" : "添加提醒"}</Button>}
      </div>
      <p className="text-sm text-muted-foreground">{timezone}</p>
      {(query.error || error) && <p role="alert" className="text-destructive">{query.error || error} <Button variant="outline" onClick={query.refresh}><RefreshCw aria-hidden="true" />重试</Button></p>}
      {!query.items && !query.error && <p role="status">正在读取提醒…</p>}
      {creating && jobId && <ReminderForm jobId={jobId} onSaved={() => { setCreating(false); query.refresh(); }} />}
      {summary ? (
        <div className="grid gap-5 lg:grid-cols-3">
          <div><h3 className="font-medium">到期未处理</h3>{rows(groups.overdue)}</div>
          <div><h3 className="font-medium">今日待办</h3>{rows(groups.today)}</div>
          <div><h3 className="font-medium">未来七天面试</h3>{rows(groups.upcoming)}</div>
        </div>
      ) : rows(items)}
    </section>
  );
}
