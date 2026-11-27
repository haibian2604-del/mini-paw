import { useEffect, useState } from "react";
import { ArrowRight, CheckCheck, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "@/features/careers/api";
import { collectionsChanged } from "@/features/collections/CollectionsPage";
import { githubApi, type ActivityItem, type NotificationItem } from "@/features/github/api";
import { FeedTasks, FeedTaskForm, taskTitles, type FeedTask, type TaskSource } from "./FeedTasks";
import { FeedGithub, feedEntries, type PublicActivity } from "./FeedGithub";

const sections = [["all", "全部"], ["reminders", "站内提醒"], ["news", "新闻待办"], ["github", "GitHub 动态"]] as const;
type Filter = (typeof sections)[number][0];
const paths = { reminders: "/api/reminders", news: "/api/daily-todos" };
const errorText = (error: unknown) => error instanceof Error ? error.message : "操作失败，请重试。";

export function FeedPage({ preview }: { preview: boolean }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [openOnly, setOpenOnly] = useState(false);
  const [source, setSource] = useState<TaskSource>("reminders");
  const [tasks, setTasks] = useState<Partial<Record<TaskSource, FeedTask[]>>>({});
  const [taskErrors, setTaskErrors] = useState<Partial<Record<TaskSource, string>>>({});
  const [github, setGithub] = useState<{ notices: NotificationItem[]; account: ActivityItem[]; publicItems: PublicActivity[] }>({ notices: [], account: [], publicItems: [] });
  const [updated, setUpdated] = useState<Date>();
  const [loading, setLoading] = useState(!preview);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const disabled = preview || busy || loading;

  async function loadTasks(kind: TaskSource) {
    try {
      const result = await api<{ items: FeedTask[] }>(`${paths[kind]}?include_completed=true`);
      setTasks((previous) => ({ ...previous, [kind]: result.items }));
      setTaskErrors((previous) => ({ ...previous, [kind]: undefined }));
    } catch (failure) {
      setTaskErrors((previous) => ({ ...previous, [kind]: errorText(failure) }));
      throw failure;
    }
  }

  useEffect(() => {
    if (!preview) void load();
  }, [preview]);

  async function load(sync = false) {
    setLoading(true);
    setError("");
    setNotice("");
    const githubWork = async () => {
      const warnings: string[] = [];
      const publicWork = api<{ items: PublicActivity[]; failed: unknown[] }>("/api/github-tracking/activity").then((result) => {
        setGithub((previous) => ({ ...previous, publicItems: result.items }));
        if (result.failed.length) warnings.push("部分公开仓库动态暂不可用");
      }).catch((failure) => warnings.push(`公开仓库动态读取失败：${errorText(failure)}`));
      try {
        const connection = await githubApi.getConnection();
        if (connection?.state === "active") {
          if (sync) {
            try {
              const result = await githubApi.sync({ resource: "overview", filter: {}, page: 1 });
              if (result.failed.length) warnings.push("部分 GitHub 数据同步失败，已读取本机缓存");
            } catch (failure) { warnings.push(errorText(failure)); }
          }
          const [notices, activity] = await Promise.allSettled([
            connection.capabilities.notifications ? githubApi.list<NotificationItem>("notifications", { local_read: "all" }, 1) : Promise.resolve(null),
            githubApi.list<ActivityItem>("activity", {}, 1),
          ]);
          setGithub((previous) => ({
            ...previous,
            notices: notices.status === "fulfilled" ? notices.value?.items ?? [] : [],
            account: activity.status === "fulfilled" ? activity.value.items : [],
          }));
          if (notices.status === "rejected" || activity.status === "rejected") warnings.push("部分账号动态暂不可读，请前往 GitHub 页检查连接");
          if (notices.status === "fulfilled" && notices.value?.next_page) warnings.push("通知仅显示已同步的第一页");
        } else {
          setGithub((previous) => ({ ...previous, notices: [], account: [] }));
          if (connection) warnings.push("GitHub 授权需要检查，请前往 GitHub 页");
        }
      } catch (failure) {
        setGithub((previous) => ({ ...previous, notices: [], account: [] }));
        warnings.push(errorText(failure));
      }
      await publicWork;
      return warnings;
    };
    const results = await Promise.allSettled([loadTasks("reminders"), loadTasks("news"), githubWork()] as const);
    const warnings = results[2].status === "fulfilled" ? results[2].value : [errorText(results[2].reason)];
    if (warnings.length) setError(warnings.join("。"));
    if (results.some((result) => result.status === "fulfilled")) setUpdated(new Date());
    setLoading(false);
  }

  async function save(kind: TaskSource, title: string, due: string, context: string) {
    setBusy(true); setNotice("");
    try {
      await api(paths[kind], "POST", kind === "news" ? { title, due_at: due, context } : { title, due_at: due });
      await loadTasks(kind).catch(() => {});
      setNotice(`已创建${taskTitles[kind]}`);
    } finally { setBusy(false); }
  }

  async function mutate(action: () => Promise<unknown>) {
    setBusy(true); setNotice(""); setError("");
    try { await action(); } catch (failure) { setError(errorText(failure)); }
    finally { setBusy(false); }
  }

  const unread = github.notices.filter((row) => !row.local_read);
  async function mark(rows: NotificationItem[]) {
    await mutate(async () => {
      const results = await Promise.allSettled(rows.map((row) => githubApi.markLocalRead(row.id, row.updated_at)));
      const marked = new Set(rows.filter((_, index) => results[index].status === "fulfilled").map((row) => row.id));
      setGithub((previous) => ({ ...previous, notices: previous.notices.map((row) => marked.has(row.id) ? { ...row, local_read: true } : row) }));
      if (marked.size) setNotice(`已在本机标记 ${marked.size} 条 GitHub 通知为已读`);
      if (marked.size !== rows.length) setError("部分通知未能标为已读，请刷新后重试。");
    });
  }

  const reminderCount = tasks.reminders?.filter((row) => !row.completed_at).length ?? 0;
  const newsCount = tasks.news?.filter((row) => !row.completed_at).length ?? 0;
  const counts = { reminders: reminderCount, news: newsCount, github: unread.length, all: reminderCount + newsCount + unread.length };
  return <div className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-[28px] font-semibold leading-tight">变更与消息流</h2>
        <p role="status" className="mt-1 text-xs text-muted-foreground">{loading ? "正在读取动态…" : updated ? `本次读取 · ${updated.toLocaleTimeString("zh-CN")}` : "汇总本机提醒、新闻行动与 GitHub"}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => void load(true)}><RefreshCw className={loading ? "motion-safe:animate-spin" : undefined} aria-hidden="true" />刷新动态</Button>
        <Button size="sm" variant="outline" title="标记当前同步页的 GitHub 通知，保留提醒和待办状态" disabled={disabled || !unread.length} onClick={() => void mark(unread)}><CheckCheck aria-hidden="true" />全部标为已读</Button>
      </div>
    </header>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-white p-3">
      <div className="flex flex-wrap gap-1" role="group" aria-label="动态来源">
        {sections.map(([key, label]) => <Button size="sm" variant={filter === key ? "secondary" : "ghost"} className={filter === key ? "rounded-full bg-[#F4F1EA] text-[#9A4626]" : "rounded-full"}
          key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{label} <span className="tabular-nums">{counts[key]}</span></Button>)}
      </div>
      <label className="flex items-center gap-2 text-xs"><Switch checked={openOnly} onCheckedChange={setOpenOnly} />仅看未读 / 未完成</label>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
    <div className="grid items-start gap-4 lg:grid-cols-12">
      <div className="min-w-0 space-y-4 lg:col-span-8">
        {(["reminders", "news"] as const).filter((kind) => filter === "all" || filter === kind).map((kind) => <FeedTasks key={kind}
          source={kind} items={(tasks[kind] ?? []).filter((row) => !openOnly || !row.completed_at)}
          loading={loading && !tasks[kind]} error={taskErrors[kind]} disabled={disabled}
          save={(...args) => save(kind, ...args)} complete={(id) => void mutate(async () => {
            await api(`${paths[kind]}/${encodeURIComponent(id)}`, "PATCH", kind === "reminders" ? { completed: true } : {});
            await loadTasks(kind);
          })} remove={(id) => void mutate(async () => {
            await api(`${paths.reminders}/${encodeURIComponent(id)}`, "DELETE");
            await loadTasks("reminders");
          })} />)}
        {(filter === "all" || filter === "github") && <FeedGithub entries={feedEntries(github.notices, github.account, github.publicItems, openOnly)}
          loading={loading} disabled={disabled} unreadOnly={openOnly} refresh={() => void load(true)} mark={(row) => void mark([row])}
          collect={(item) => void mutate(async () => {
            await api("/api/collections", "PUT", { title: item.full_name, url: item.html_url, summary: item.description ?? "", source: "GitHub" });
            collectionsChanged();
            setNotice("已加入收藏");
          })} />}
      </div>
      <aside className="min-w-0 space-y-4 lg:sticky lg:top-4 lg:col-span-4">
        <section className="space-y-3 rounded-2xl border bg-[#F4F1EA] p-4">
          <h2 className="pane-title">快速新建</h2>
          <div className="flex flex-wrap gap-1" role="group" aria-label="新建类型">
            {(["reminders", "news"] as const).map((kind) => <Button key={kind} size="sm" variant={source === kind ? "outline" : "ghost"}
              aria-pressed={source === kind} disabled={busy} onClick={() => setSource(kind)}>{taskTitles[kind]}</Button>)}
          </div>
          <FeedTaskForm key={source} source={source} disabled={disabled} save={(...args) => save(source, ...args)} />
        </section>
        <section className="prompt-card space-y-2">
          <h2 className="pane-title">状态摘要</h2>
          {sections.slice(1).map(([key, label]) => <button type="button" key={key} onClick={() => setFilter(key)}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-muted">
            {key === "github" ? "GitHub 未读通知" : `${label}未完成`}<span className="ml-auto tabular-nums">{counts[key]}</span><ArrowRight className="size-4" aria-hidden="true" />
          </button>)}
          <a className="work-link text-xs" href="#/connections/github">打开 GitHub 工作区</a>
        </section>
      </aside>
    </div>
  </div>;
}
