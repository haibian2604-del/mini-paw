import { useState, type ReactNode } from "react";
import { Bookmark, RefreshCw } from "lucide-react";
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
  cooldownSeconds, defaultFilters, formatRelative,
  type GithubActions, type GithubView, type ListView,
} from "./githubView";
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
  </li>;
}

function IssueRow({ item, badge, now }: { item: IssueItem; badge?: ReactNode; now: number }) {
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
  return <div className="grid items-start gap-4 lg:grid-cols-2">
    <section className="prompt-card space-y-2" aria-label="待处理摘要">
      <h3 className="pane-title">待处理摘要</h3>
      {snap.summaryError ? <p role="alert" className="text-sm">{snap.summaryError}</p>
        : !summary ? <p role="status" className="text-sm text-muted-foreground">正在读取摘要…</p>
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
        <IssueRow key={String((value as IssueItem).id)} item={value as IssueItem} now={now} />)}</ol>
    </ListShell>
    <ListShell label="等待我审阅的 PR" list={snap.lists.pulls} actions={actions} now={now}>
      <ol className="divide-y">{snap.lists.pulls.items.map((value) =>
        <IssueRow key={String((value as IssueItem).id)} item={value as IssueItem} badge={<span className="work-tag">等待审阅</span>} now={now} />)}</ol>
    </ListShell>
    <section className="prompt-card space-y-2 lg:col-span-2" aria-label="重点仓库动态">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="pane-title">重点仓库动态</h3>
        <CacheBadges list={snap.lists.activity} now={now} />
      </header>
      {snap.lists.activity.loading ? <p role="status" className="text-sm text-muted-foreground">正在读取…</p>
        : snap.lists.activity.items.length ? <ol className="divide-y">{snap.lists.activity.items.map((value) =>
          <ActivityRow key={`${(value as ActivityItem).repo}/${(value as ActivityItem).kind}/${(value as ActivityItem).remote_id}`} item={value as ActivityItem} now={now} />)}</ol>
          : <p className="text-sm text-muted-foreground">在仓库页「重点追踪」后，这里显示最近提交、Release 与已合并 PR。</p>}
    </section>
  </div>;
}

function ReposPanel({ snap, actions, preview, now }: { snap: GithubView; actions: GithubActions; preview: boolean; now: number }) {
  const list = snap.lists.repos;
  return <div className="space-y-3">
    <FilterBar snap={snap} actions={actions} preview={preview} />
    <ListShell label="仓库" list={list} actions={actions} now={now}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>仓库</TableHead><TableHead>可见性</TableHead><TableHead>更新时间</TableHead>
            <TableHead className="text-right">追踪</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {list.items.map((value) => {
            const item = value as RepoItem;
            return <TableRow key={item.full_name}>
              <TableCell className="wrap-anywhere">
                <GithubLink url={item.html_url} className="work-link wrap-anywhere">{item.full_name}</GithubLink>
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
      </Table>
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
        <IssueRow key={String((value as IssueItem).id)} item={value as IssueItem} badge={badge} now={now} />)}</ol>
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
          <Button size="sm" variant="ghost" disabled={preview} onClick={() => void actions.collectStar(item)}><Bookmark aria-hidden="true" />收藏</Button>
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
  return <div className="space-y-4">
    <p className="text-sm text-muted-foreground">{DISCLOSURE}</p>
    {snap.syncing && <p role="status" className="text-sm text-muted-foreground">正在同步…</p>}
    {!snap.syncing && snap.lastResult && <p role="status" className="text-sm text-muted-foreground">
      上次同步：{snap.lastResult.failed.length ? "部分失败" : "成功"}</p>}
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
            <ConnectionCard connection={connection} form={snap.form} actions={actions} preview={preview} now={now} />
          </div>}
    {active && <>
      <header className="prompt-header">
        <nav aria-label="GitHub 视图" className="assistant-tabs">
          {GITHUB_TABS.map(({ key, label }) => <a key={key} href={`#/connections/github?view=${key}`}
            aria-current={key === snap.viewName ? "page" : undefined}>{label}</a>)}
        </nav>
        <Button size="sm" variant="outline" disabled={preview || snap.syncing || cooling > 0}
          onClick={() => void actions.syncView()}>
          <RefreshCw aria-hidden="true" />{cooling > 0 ? `${cooling} 秒后可刷新` : "刷新"}
        </Button>
      </header>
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
  items: env.items, loading: false, stale: env.stale, partial: env.partial, checkedAt: env.checked_at,
  nextPage: env.next_page, nextAllowedAt: env.next_allowed_at, errorCode: env.error, page: 1,
});

function previewView(): GithubView {
  return {
    ready: true,
    connection: exampleConnection,
    viewName: "overview",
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
  if (preview) return <GithubSurface snap={previewView()} actions={previewActions} preview />;
  if (!store) return null;
  return <GithubSurface snap={store.view()} actions={store} />;
}
