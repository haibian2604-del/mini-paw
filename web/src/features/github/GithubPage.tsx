import { useState, type ReactNode } from "react";
import { ArrowRight, FileText, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { tagsFromInput } from "@/features/careers/api";
import type { ActivityItem, IssueItem, ListEnvelope, NotificationItem, RepoItem, StarItem } from "./api";
import {
  AFFILIATION_OPTIONS, ISSUE_FILTER_OPTIONS, LOCAL_READ_OPTIONS, PULL_FILTER_OPTIONS, STATE_OPTIONS,
  cooldownSeconds, defaultFilters, formatRelative, parseViewParam,
  type GithubActions, type GithubView, type ListView,
} from "./githubView";
import { bringToChat } from "@/features/prompts/api";
import { GithubItemActions } from "./GithubItemActions";
import { ConnectionCard, TokenForm } from "./GithubConnection";
import {
  exampleActivity, exampleConnection, exampleIssues, exampleNotifications, examplePulls,
  exampleRepos, exampleStars, exampleSummary,
} from "./examples";
import { useGithubWorkspace, useNow } from "./useGithubSync";

const GITHUB_HOME = "https://github.com/";
export const DISCLOSURE = "同步仅读取 GitHub 数据；本地已读与收藏保存在本机，不会写回 GitHub。";

export const GITHUB_TABS = [
  { key: "overview", label: "概览" }, { key: "repos", label: "仓库" }, { key: "notifications", label: "通知" },
  { key: "issues", label: "Issue" }, { key: "pulls", label: "PR" }, { key: "stars", label: "Stars" },
] as const;

const REASON_LABELS: Record<string, string> = {
  assign: "指派给我", author: "我创建的", mention: "提到我", review_requested: "等待审阅",
  comment: "评论", state_change: "状态变化", subscription: "关注", manual: "手动",
};
const ACTIVITY_LABELS: Record<string, string> = { commit: "提交", release: "Release", merged_pr: "已合并 PR" };

/** 只有 https://github.com 的链接渲染为链接，其余一律纯文本。 */
function GithubLink({ url, className, children }: { url: string; className?: string; children: ReactNode }) {
  if (!url.startsWith(GITHUB_HOME)) return <span className={className}>{children}</span>;
  return <a className={className ?? "work-link"} href={url} target="_blank" rel="noreferrer">{children}</a>;
}

function CacheBadges({ list, now }: { list: ListView; now: number }) {
  return <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
    {list.stale && <span className="work-tag">缓存</span>}
    {list.partial && <span className="work-tag">部分结果</span>}
    {list.checkedAt && <time dateTime={list.checkedAt}>同步于 {formatRelative(list.checkedAt, now)}</time>}
  </div>;
}

function ListShell({ label, list, actions, children, footer, now }: {
  label: string; list: ListView; actions: GithubActions; children: ReactNode; footer?: ReactNode; now: number;
}) {
  return <section className="prompt-card space-y-2" aria-label={label}>
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="pane-title">{label}</h3>
      <CacheBadges list={list} now={now} />
    </header>
    {list.error && <p role="alert" className="text-sm text-destructive">
      {list.error} <Button size="sm" variant="outline" onClick={() => void actions.syncView()}>刷新</Button>
    </p>}
    {list.loading ? <p role="status" className="text-sm text-muted-foreground">正在读取…</p>
      : list.items.length ? children
        : <p role="status" className="text-sm text-muted-foreground">暂无内容，点右上角「刷新」可同步。</p>}
    {footer}
  </section>;
}

function NotificationRow({ item, actions, preview, now }: {
  item: NotificationItem; actions: GithubActions; preview: boolean; now: number;
}) {
  return <li className="space-y-1 py-2.5 first:pt-0 last:pb-0">
    <p className="flex flex-wrap items-baseline gap-x-2">
      <GithubLink url={item.html_url} className="work-link font-medium wrap-anywhere">{item.title}</GithubLink>
      <span className="text-xs text-muted-foreground">{item.repo}</span>
    </p>
    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <span className="work-tag">{REASON_LABELS[item.reason] ?? item.reason}</span>
      {item.unread && <span className="work-tag">GitHub 未读</span>}
      <span className="work-tag">{item.local_read ? "本地已读" : "本地未读"}</span>
      <time dateTime={item.updated_at}>{formatRelative(item.updated_at, now)}</time>
      <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={preview || item.local_read}
        onClick={() => void actions.markRead(item)}>标为已读</Button>
    </p>
    <GithubItemActions title={item.title} url={item.html_url} detail={item.repo} actions={actions} preview={preview} />
  </li>;
}

function IssueRow({ item, badge, now, actions, preview }: { item: IssueItem; badge?: ReactNode; now: number; actions: GithubActions; preview: boolean }) {
  return <li className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 py-2.5 first:pt-0 last:pb-0">
    <span className="min-w-0">
      <GithubLink url={item.html_url} className="work-link wrap-anywhere">#{item.number} {item.title}</GithubLink>
      <span className="ml-1.5 text-xs text-muted-foreground">{item.repo}</span>
    </span>
    <span className="flex shrink-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      {item.draft && <span className="work-tag">草稿</span>}
      {badge}
      <time dateTime={item.updated_at}>{formatRelative(item.updated_at, now)}</time>
    </span>
    <div className="w-full"><GithubItemActions title={item.title} url={item.html_url} detail={`${item.repo} · ${item.state}`} actions={actions} preview={preview} /></div>
  </li>;
}

function ActivityRow({ item, now }: { item: ActivityItem; now: number }) {
  return <li className="space-y-1 py-2.5 first:pt-0 last:pb-0">
    <p className="flex flex-wrap items-baseline gap-x-2">
      <span className="work-tag">{ACTIVITY_LABELS[item.kind] ?? item.kind}</span>
      <GithubLink url={item.url} className="work-link wrap-anywhere">{item.title}</GithubLink>
    </p>
    <p className="text-xs text-muted-foreground">{item.repo} · <time dateTime={item.at}>{formatRelative(item.at, now)}</time></p>
  </li>;
}

function FilterBar({ snap, actions, preview }: { snap: GithubView; actions: GithubActions; preview: boolean }) {
  const view = snap.viewName;
  if (view === "repos") return <ChoiceSelect className="max-w-40" aria-label="仓库归属" disabled={preview}
    items={[...AFFILIATION_OPTIONS]} value={snap.filters.repos.affiliation}
    onValueChange={(value) => actions.setFilter("repos", { affiliation: value })} />;
  if (view === "notifications") return <ChoiceSelect className="max-w-40" aria-label="本地已读" disabled={preview}
    items={[...LOCAL_READ_OPTIONS]} value={snap.filters.notifications.local_read}
    onValueChange={(value) => actions.setFilter("notifications", { local_read: value })} />;
  if (view !== "issues" && view !== "pulls") return null;
  const current = snap.filters[view];
  const filterOptions = view === "issues" ? ISSUE_FILTER_OPTIONS : PULL_FILTER_OPTIONS;
  const repoItems = [{ value: "", label: "全部仓库" }, ...snap.repoOptions.map((name) => ({ value: name, label: name }))];
  return <div className="flex flex-wrap items-center gap-2">
    <ChoiceSelect className="max-w-40" aria-label={view === "issues" ? "Issue 筛选" : "PR 筛选"} disabled={preview}
      items={[...filterOptions]} value={current.filter}
      onValueChange={(value) => actions.setFilter(view, { filter: value })} />
    <ChoiceSelect className="max-w-52" aria-label="仓库" disabled={preview}
      items={repoItems} value={current.repo}
      onValueChange={(value) => actions.setFilter(view, { repo: value })} />
    <div role="group" aria-label="状态" className="flex gap-1">
      {STATE_OPTIONS.map(({ value, label }) => <Button key={value} size="sm" className="rounded-full"
        variant={value === current.state ? "default" : "outline"} aria-pressed={value === current.state} disabled={preview}
        onClick={() => actions.setFilter(view, { state: value })}>{label}</Button>)}
    </div>
  </div>;
}

function OverviewPanel({ snap, actions, preview, now }: { snap: GithubView; actions: GithubActions; preview: boolean; now: number }) {
  const summary = snap.summary;
  const tracked = snap.lists.activity.trackedRepos ?? [];
  function draftBrief() {
    if (!summary) return;
    const items = [...snap.lists.notifications.items, ...snap.lists.issues.items, ...snap.lists.pulls.items] as (IssueItem | NotificationItem)[];
    bringToChat([
      "根据以下本机同步的 GitHub 数据生成简报摘要，按优先级整理行动项，并说明数据范围。",
      `本地未读 ${summary.local_unread_count}，分配给我的 Issue ${summary.assigned_issue_count}，待审阅 PR ${summary.review_requested_count}。`,
      summary.checked_at ? `统计时间：${summary.checked_at}` : "暂无同步时间。",
      summary.partial || summary.stale ? "数据为部分结果或缓存。" : "",
      ...items.slice(0, 12).map((item) => `- ${item.repo}：${item.title}`),
      ...(snap.lists.activity.items as ActivityItem[]).slice(0, 6).map((item) => `- ${item.repo} · ${item.kind}：${item.title}`),
    ].filter(Boolean).join("\n").slice(0, 4000), "已带入 GitHub 摘要资料。请确认后发送，生成后可转存至简报。");
  }
  return <div className="grid items-start gap-4 lg:grid-cols-2">
    <section className="prompt-card space-y-2" aria-label="待处理摘要">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="pane-title">待处理摘要</h3>
        <Button size="sm" variant="outline" disabled={preview || !summary?.checked_at} onClick={draftBrief}>
          <FileText aria-hidden="true" />一键生成简报摘要
        </Button>
      </header>
      {snap.summaryError ? <p role="alert" className="text-sm">{snap.summaryError}</p>
        : !summary ? <p role="status" className="text-sm text-muted-foreground">正在读取摘要…</p>
          : !summary.checked_at ? <p role="status" className="text-sm text-muted-foreground">尚无同步数据，刷新概览后可查看摘要。</p>
          : <>
            <ul className="grid grid-cols-3 gap-2 text-center text-sm">
              {[["本地未读通知", summary.local_unread_count], ["分配给我的 Issue", summary.assigned_issue_count], ["等待我审阅的 PR", summary.review_requested_count]].map(([label, count]) =>
                <li key={label} className="rounded-lg border p-2.5">
                  <span className="block text-2xl font-semibold tabular-nums">{count}</span>{label}
                </li>)}
            </ul>
            <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              {summary.stale && <span className="work-tag">缓存</span>}
              {summary.partial && <span className="work-tag">部分结果</span>}
              {summary.checked_at && <time dateTime={summary.checked_at}>统计于 {formatRelative(summary.checked_at, now)}</time>}
            </p>
          </>}
    </section>
    <ListShell label="最新通知" list={snap.lists.notifications} actions={actions} now={now}>
      <ol className="divide-y">{snap.lists.notifications.items.map((value) =>
        <NotificationRow key={(value as NotificationItem).id} item={value as NotificationItem} actions={actions} preview={preview} now={now} />)}</ol>
    </ListShell>
    <ListShell label="分配给我的 Issue" list={snap.lists.issues} actions={actions} now={now}>
      <ol className="divide-y">{snap.lists.issues.items.map((value) =>
        <IssueRow key={String((value as IssueItem).id)} item={value as IssueItem} actions={actions} preview={preview} now={now} />)}</ol>
    </ListShell>
    <ListShell label="等待我审阅的 PR" list={snap.lists.pulls} actions={actions} now={now}>
      <ol className="divide-y">{snap.lists.pulls.items.map((value) =>
        <IssueRow key={String((value as IssueItem).id)} item={value as IssueItem} actions={actions} preview={preview} badge={<span className="work-tag">等待审阅</span>} now={now} />)}</ol>
    </ListShell>
    <section className="prompt-card space-y-2 lg:col-span-2" aria-label="重点仓库动态">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="pane-title">重点仓库动态</h3>
        <CacheBadges list={snap.lists.activity} now={now} />
      </header>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        <a href="#/connections/github?view=repos" className="work-link inline-flex items-center gap-1 text-sm">
          去仓库页管理重点追踪 <ArrowRight className="size-4" aria-hidden="true" />
        </a>
        <a href="#/connections/activity" className="work-link text-sm">打开变更与消息流</a>
      </div>
      {!!tracked.length && <ul className="flex flex-wrap gap-2" aria-label="已追踪仓库">
        {tracked.map((name) => <li key={name} className="work-tag wrap-anywhere"><GithubLink url={GITHUB_HOME + name}>{name}</GithubLink></li>)}
      </ul>}
      {snap.lists.activity.error && <p role="alert" className="text-sm text-destructive">{snap.lists.activity.error}</p>}
      {snap.lists.activity.loading ? <p role="status" className="text-sm text-muted-foreground">正在读取…</p>
        : snap.lists.activity.items.length ? <ol className="divide-y">{snap.lists.activity.items.map((value) =>
          <ActivityRow key={`${(value as ActivityItem).repo}/${(value as ActivityItem).kind}/${(value as ActivityItem).remote_id}`} item={value as ActivityItem} now={now} />)}</ol>
          : <p className="text-sm text-muted-foreground">{tracked.length ? "暂无近期动态，可刷新概览同步提交、Release 与已合并 PR。" : "添加重点追踪后，这里会展示近期提交、Release 与已合并 PR。"}</p>}
    </section>
  </div>;
}

function ReposPanel({ snap, actions, preview, now }: { snap: GithubView; actions: GithubActions; preview: boolean; now: number }) {
  const list = snap.lists.repos;
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState("");
  const [kind, setKind] = useState("");
  const repos = list.items as RepoItem[];
  const languages = [...new Set(repos.flatMap((repo) => repo.language ? [repo.language] : []))].sort();
  const needle = query.trim().toLowerCase();
  const filtered = repos.filter((repo) =>
    `${repo.full_name} ${repo.description ?? ""}`.toLowerCase().includes(needle)
    && (!language || repo.language === language)
    && (!kind || (kind === "tracked" ? repo.tracked_local : kind === "archived" ? repo.archived
      : repo.private === (kind === "private"))));
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-2">
      <Input className="w-full sm:max-w-64" aria-label="搜索仓库" placeholder="搜索仓库名称或简介" value={query} onChange={(event) => setQuery(event.target.value)} />
      <FilterBar snap={snap} actions={actions} preview={preview} />
      <ChoiceSelect className="max-w-40" aria-label="编程语言" value={language}
        items={[{ value: "", label: "全部语言" }, ...languages.map((name) => ({ value: name, label: name }))]} onValueChange={setLanguage} />
      <ChoiceSelect className="max-w-40" aria-label="仓库类型" value={kind} onValueChange={setKind}
        items={[{ value: "", label: "全部类型" }, { value: "public", label: "公开" }, { value: "private", label: "私有" },
          { value: "tracked", label: "重点追踪" }, { value: "archived", label: "已归档" }]} />
      <span className="text-xs text-muted-foreground">当前同步页 · {filtered.length} / {repos.length} 个仓库</span>
    </div>
    <ListShell label="仓库" list={list} actions={actions} now={now}>
      {!filtered.length ? <p role="status" className="text-sm text-muted-foreground">暂无匹配仓库，试试其他关键词或筛选。</p> : <Table>
        <TableHeader>
          <TableRow>
            <TableHead>仓库</TableHead><TableHead>可见性</TableHead><TableHead>更新时间</TableHead>
            <TableHead className="text-right">追踪</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {filtered.map((item) => {
            return <TableRow key={item.full_name}>
              <TableCell className="wrap-anywhere">
                <GithubLink url={item.html_url} className="work-link wrap-anywhere">{item.full_name}</GithubLink>
                {item.language && <span className="ml-2 text-xs text-muted-foreground">{item.language}</span>}
                <GithubItemActions title={item.full_name} url={item.html_url} detail={item.description} actions={actions} preview={preview} analysisOnly />
                {item.archived && <span className="work-tag ml-1.5">已归档</span>}
              </TableCell>
              <TableCell>{item.private ? <span className="work-tag">私有</span> : <span className="text-muted-foreground">公开</span>}</TableCell>
              <TableCell>{item.updated_at ? <time dateTime={item.updated_at}>{formatRelative(item.updated_at, now)}</time> : "—"}</TableCell>
              <TableCell className="text-right">
                <span className="mr-1.5 inline-flex items-center gap-1.5 align-middle">
                  {item.tracked_local && <span className="work-tag">本地关注</span>}
                  <Button size="sm" variant={item.tracked_local ? "secondary" : "outline"} aria-pressed={!!item.tracked_local}
                    disabled={preview} onClick={() => void actions.toggleTracked(item, !item.tracked_local)}>
                    {item.tracked_local ? "取消追踪" : "重点追踪"}
                  </Button>
                </span>
              </TableCell>
            </TableRow>;
          })}
        </TableBody>
      </Table>}
    </ListShell>
  </div>;
}

function NotificationsPanel({ snap, actions, preview, now }: { snap: GithubView; actions: GithubActions; preview: boolean; now: number }) {
  const list = snap.lists.notifications;
  return <div className="space-y-3">
    <FilterBar snap={snap} actions={actions} preview={preview} />
    <ListShell label="通知" list={list} actions={actions} now={now}>
      <ol className="divide-y">{list.items.map((value) =>
        <NotificationRow key={(value as NotificationItem).id} item={value as NotificationItem} actions={actions} preview={preview} now={now} />)}</ol>
    </ListShell>
  </div>;
}

function IssuePanel({ snap, actions, preview, now }: { snap: GithubView; actions: GithubActions; preview: boolean; now: number }) {
  const isPulls = snap.viewName === "pulls";
  const list = isPulls ? snap.lists.pulls : snap.lists.issues;
  const badge = isPulls
    ? (snap.filters.pulls.filter === "review_requested"
      ? <span className="work-tag">等待审阅</span>
      : <span className="work-tag">我创建的</span>)
    : undefined;
  return <div className="space-y-3">
    <FilterBar snap={snap} actions={actions} preview={preview} />
    <ListShell label={isPulls ? "我的 PR" : "我的 Issue"} list={list} actions={actions} now={now}>
      <ol className="divide-y">{list.items.map((value) =>
        <IssueRow key={String((value as IssueItem).id)} item={value as IssueItem} actions={actions} preview={preview} badge={badge} now={now} />)}</ol>
    </ListShell>
  </div>;
}

function StarEditor({ item, actions, onClose }: { item: StarItem; actions: GithubActions; onClose: () => void }) {
  const [tags, setTags] = useState((item.tags ?? []).join(", "));
  const [note, setNote] = useState(item.note ?? "");
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>{item.full_name} 的本地标签与备注</DialogTitle>
        <DialogDescription>只保存在本机，不会写回 GitHub。标签最多 10 个、单个 40 字符，备注最多 2000 字。</DialogDescription>
      </DialogHeader>
      <label className="block space-y-1 text-sm">标签（逗号分隔）
        <Input value={tags} maxLength={440} placeholder="调研, 发布检查" onChange={(event) => setTags(event.target.value)} />
      </label>
      <label className="block space-y-1 text-sm">备注
        <Textarea rows={3} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>取消</Button>
        <Button onClick={() => { actions.saveStarsMeta(item, tagsFromInput(tags), note); onClose(); }}>保存</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function StarsPanel({ snap, actions, preview, now }: { snap: GithubView; actions: GithubActions; preview: boolean; now: number }) {
  const list = snap.lists.stars;
  const cooling = cooldownSeconds(snap.cooldown, now);
  const [editing, setEditing] = useState<StarItem>();
  return <ListShell label="Stars" list={list} actions={actions} now={now}
    footer={list.nextPage
      ? <Button size="sm" variant="outline" disabled={preview || snap.syncing || cooling > 0} onClick={() => void actions.loadMoreStars()}>加载更多</Button>
      : undefined}>
    <ol className="divide-y">{list.items.map((value) => {
      const item = value as StarItem;
      return <li key={item.full_name} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
        <p className="flex flex-wrap items-baseline justify-between gap-2">
          <GithubLink url={item.html_url} className="work-link font-semibold wrap-anywhere">{item.full_name}</GithubLink>
          <span className="text-sm tabular-nums">★ {item.stars ?? 0}</span>
        </p>
        {item.description && <p className="text-sm text-muted-foreground wrap-anywhere">{item.description}</p>}
        {!!item.tags?.length && <ul className="flex flex-wrap gap-1.5" aria-label="标签">
          {item.tags.map((tag) => <li key={tag} className="work-tag">#{tag}</li>)}
        </ul>}
        {item.note && <p className="text-sm whitespace-pre-wrap wrap-anywhere">{item.note}</p>}
        <div className="flex flex-wrap gap-1">
          <Button size="sm" variant={item.tracked_local ? "secondary" : "outline"} aria-pressed={!!item.tracked_local} disabled={preview}
            onClick={() => void actions.toggleTracked(item, !item.tracked_local)}>{item.tracked_local ? "取消追踪" : "重点追踪"}</Button>
          <Button size="sm" variant="outline" disabled={preview} onClick={() => setEditing(item)}>标签与备注</Button>
          <GithubItemActions title={item.full_name} url={item.html_url} detail={item.description} actions={actions} preview={preview} />
        </div>
      </li>;
    })}</ol>
    {editing && <StarEditor item={editing} actions={actions} onClose={() => setEditing(undefined)} />}
  </ListShell>;
}

export function GithubSurface({ snap, actions, preview = false }: { snap: GithubView; actions: GithubActions; preview?: boolean }) {
  const now = useNow(!!snap.cooldown);
  const cooling = cooldownSeconds(snap.cooldown, now);
  const { connection } = snap;
  const active = connection?.state === "active";
  return <div className="min-w-0 space-y-3">
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        <p className="text-xs text-muted-foreground">{DISCLOSURE}</p>
        {active && <p role="status" className="text-xs text-muted-foreground">
          {snap.syncing ? "正在同步…" : <>
            上次同步：{snap.lastResult && (snap.lastResult.failed.length ? "部分失败 · " : "成功 · ")}
            {connection.last_sync_at ? <time dateTime={connection.last_sync_at}>{formatRelative(connection.last_sync_at, now)}</time> : "尚未同步"}
          </>}
        </p>}
      </div>
      {active && <Button size="sm" variant="outline" className="ml-auto shrink-0" disabled={preview || snap.syncing || cooling > 0}
        onClick={() => void actions.syncView()}>
        <RefreshCw className={snap.syncing ? "motion-safe:animate-spin" : undefined} aria-hidden="true" />
        {cooling > 0 ? `${cooling} 秒后可刷新` : "刷新"}
      </Button>}
    </header>
    {snap.error && <p role="alert" className="text-sm text-destructive">{snap.error}</p>}
    {snap.notice && <p role="status" className="text-sm text-muted-foreground">{snap.notice}</p>}
    {!snap.ready ? <p role="status">正在读取连接状态…</p>
      : !connection ? <div className="space-y-3">
        {snap.cleanupPending && <Alert variant="destructive"><AlertDescription>解绑时钥匙串凭据尚未清理，可稍后重试。</AlertDescription></Alert>}
        {snap.cleanupPending && <Button variant="outline" disabled={preview}
          onClick={() => void actions.cleanupRetry()}>重试清理钥匙串残留</Button>}
        <TokenForm form={snap.form} actions={actions} preview={preview} />
      </div>
        : connection.state === "reauth_required"
          ? <div className="space-y-3">
            <Alert variant="destructive"><AlertDescription>GitHub 令牌已失效，请重新连接。</AlertDescription></Alert>
            <TokenForm form={snap.form} actions={actions} preview={preview} onCancel={() => actions.resetForm()} />
          </div>
          : <div className="space-y-3">
            {connection.state === "forbidden" && <Alert variant="destructive">
              <AlertDescription>部分资源无权限，请检查令牌 scope 或 SSO 授权。</AlertDescription>
            </Alert>}
            <ConnectionCard connection={connection} form={snap.form} actions={actions} preview={preview} />
          </div>}
    {active && <>
      <nav aria-label="GitHub 视图" className="flex flex-wrap gap-1 rounded-2xl border bg-[#F4F1EA] p-1.5">
        {GITHUB_TABS.map(({ key, label }) => <a key={key} href={`#/connections/github?view=${key}`}
          className="rounded-lg px-3 py-1.5 text-sm font-medium hover:bg-white/70 aria-[current=page]:bg-white aria-[current=page]:text-[#9A4626]"
          aria-current={key === snap.viewName ? "page" : undefined}>{label}</a>)}
      </nav>
      {snap.viewName === "overview" && <OverviewPanel snap={snap} actions={actions} preview={preview} now={now} />}
      {snap.viewName === "repos" && <ReposPanel snap={snap} actions={actions} preview={preview} now={now} />}
      {snap.viewName === "notifications" && <NotificationsPanel snap={snap} actions={actions} preview={preview} now={now} />}
      {(snap.viewName === "issues" || snap.viewName === "pulls") && <IssuePanel snap={snap} actions={actions} preview={preview} now={now} />}
      {snap.viewName === "stars" && <StarsPanel snap={snap} actions={actions} preview={preview} now={now} />}
    </>}
  </div>;
}

const noop = () => {};
const previewActions: GithubActions = {
  setToken: noop, submitTest: noop, submitSave: noop, resetForm: noop, markRead: noop, toggleTracked: noop,
  saveStarsMeta: noop, collectStar: noop, loadMoreStars: noop, syncView: noop, setView: noop, setFilter: noop,
  disconnect: noop, cleanupRetry: noop,
};

const asList = (env: ListEnvelope<unknown>): ListView => ({
  trackedRepos: env.tracked_repos, items: env.items, loading: false, stale: env.stale, partial: env.partial, checkedAt: env.checked_at,
  nextPage: env.next_page, nextAllowedAt: env.next_allowed_at, errorCode: env.error, page: 1,
});

function previewView(viewName: GithubView["viewName"]): GithubView {
  return {
    ready: true,
    connection: exampleConnection,
    viewName,
    syncing: false,
    cooldown: null,
    cleanupPending: false,
    summary: exampleSummary,
    lists: {
      repos: asList(exampleRepos), notifications: asList(exampleNotifications), issues: asList(exampleIssues),
      pulls: asList(examplePulls), stars: asList(exampleStars), activity: asList(exampleActivity),
    },
    filters: defaultFilters(),
    repoOptions: exampleRepos.items.map((item) => item.full_name),
    form: { token: "", testing: false, saving: false },
  };
}

export function GithubPage({ preview, view }: { preview: boolean; view?: string }) {
  const store = useGithubWorkspace(preview, view);
  if (preview) return <GithubSurface snap={previewView(parseViewParam(view))} actions={previewActions} preview />;
  if (!store) return null;
  return <GithubSurface snap={store.view()} actions={store} />;
}
