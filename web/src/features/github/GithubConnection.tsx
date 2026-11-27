import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { GithubConnection } from "./api";
import { exampleConnection } from "./examples";
import { type ConnectionFormView, type GithubActions } from "./githubView";
import { githubApi } from "./api";

export function TokenForm({ form, actions, preview, onCancel }: {
  form: ConnectionFormView; actions: GithubActions; preview?: boolean; onCancel?: () => void;
}) {
  return <form className="prompt-card max-w-xl space-y-3" aria-label="连接 GitHub"
    onSubmit={(event) => { event.preventDefault(); void actions.submitSave(); }}>
    <h3 className="pane-title">连接 GitHub</h3>
    <p className="text-sm text-muted-foreground">
      创建一个带有效期的经典 PAT（classic token），勾选 repo 与 notifications 两个 scope；组织仓库可能还需要在令牌上完成 SSO 授权。令牌只写入本机 macOS 钥匙串，浏览器不保存。
    </p>
    <label className="block space-y-1 text-sm">令牌
      <Input type="password" autoComplete="off" spellCheck={false} placeholder="ghp_…" required
        value={form.token} disabled={preview || form.saving || form.testing}
        onChange={(event) => actions.setToken(event.target.value)} />
    </label>
    {form.result && <div className="space-y-1.5 rounded-lg border bg-white p-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <img src={form.result.user.avatar_url} width={20} height={20} alt="" className="rounded-full" />@{form.result.user.login}
      </p>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>{form.result.capabilities.notifications ? "✓" : "✗"} 通知权限</span>
        <span>{form.result.capabilities.private_repos ? "✓" : "✗"} 私有仓库</span>
      </p>
      {form.result.warnings.map((warning) => <p key={warning} className="text-xs text-amber-700">{warning}</p>)}
    </div>}
    {form.error && <p role="alert" className="text-sm text-destructive">{form.error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={preview || !form.token.trim() || form.testing || form.saving}
        onClick={() => void actions.submitTest()}>测试</Button>
      <Button type="submit" disabled={preview || !form.token.trim() || form.saving || form.testing}>
        {form.saving ? "正在连接…" : "保存并连接"}
      </Button>
      {onCancel && <Button type="button" variant="ghost" disabled={form.saving} onClick={onCancel}>取消</Button>}
    </div>
  </form>;
}

const STATE_LABELS = { active: "已连接", reauth_required: "需要重新连接", forbidden: "授权受限" } as const;

export function ConnectionCard({ connection, form, actions, preview }: {
  connection: GithubConnection; form: ConnectionFormView; actions: GithubActions; preview?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // 每次保存都会生成新的 connection id：换号或重连后自动收起表单。
  useEffect(() => { setEditing(false); }, [connection.id]);
  return <section className="rounded-2xl border bg-white p-3" aria-label="GitHub 连接">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex min-w-0 items-center gap-2">
        <img src={connection.user.avatar_url} width={32} height={32} alt="" className="shrink-0 rounded-full" />
        <span className="font-semibold wrap-anywhere">@{connection.user.login}</span>
        <span className="work-tag">{STATE_LABELS[connection.state]}</span>
      </div>
      <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        <span>通知 {connection.capabilities.notifications ? "已授权" : "未授权"}</span>
        <span>私有仓库 {connection.capabilities.private_repos ? "已授权" : "未授权"}</span>
      </p>
      {!editing && <div className="ml-auto flex gap-2">
        <Button size="sm" variant="outline" disabled={preview} onClick={() => setEditing(true)}>更换令牌</Button>
        <Button size="sm" variant="ghost" className="text-destructive" disabled={preview} onClick={() => setConfirming(true)}>解绑</Button>
      </div>}
    </div>
    {!connection.configured && <p role="alert" className="mt-2 text-sm text-destructive">本机钥匙串读取不到令牌，请重新连接。</p>}
    {connection.cleanup_pending && <p className="mt-2 text-sm">钥匙串凭据尚未清理，
      <Button size="sm" variant="outline" disabled={preview} onClick={() => void actions.cleanupRetry()}>重试清理</Button>
    </p>}
    {editing && <div className="mt-3"><TokenForm form={form} actions={actions} preview={preview}
      onCancel={() => { actions.resetForm(); setEditing(false); }} /></div>}
    {confirming && <Dialog open onOpenChange={(open) => { if (!open) setConfirming(false); }}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>解绑 GitHub 账号？</DialogTitle>
          <DialogDescription>
            解绑会删除本机的 GitHub 缓存、本地已读、私有仓库追踪和账号备注，并删除钥匙串中的令牌。你此前主动保存到收藏库的条目与匿名公开追踪会保留。
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => setConfirming(false)}>取消</Button>
          <Button variant="destructive" disabled={preview} onClick={() => { setConfirming(false); void actions.disconnect(); }}>解绑</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </section>;
}

/** 平台与集成页的 GitHub 卡片：只展示连接状态与前往管理的入口，不搬令牌表单。 */
export function PlatformCard({ connection }: { connection: GithubConnection | null | undefined }) {
  return <section className="work-pane space-y-3" aria-label="平台与集成">
    <h2 className="text-base font-semibold">平台与集成</h2>
    <p className="flex flex-wrap items-center gap-2">
      <span className="font-medium">GitHub</span>
      {connection === undefined ? <span role="status" className="text-sm text-muted-foreground">正在读取连接状态…</span>
        : connection ? <>
          <span className="work-tag">{STATE_LABELS[connection.state]}</span>
          {connection.state === "active" && <span className="text-sm text-muted-foreground">@{connection.user.login}</span>}
        </>
          : <span className="work-tag">未连接</span>}
      <a className={buttonVariants({ variant: "outline", size: "sm" })} href="#/connections/github">前往管理</a>
    </p>
  </section>;
}

export function PlatformsPage({ preview }: { preview: boolean }) {
  const [connection, setConnection] = useState<GithubConnection | null>();
  useEffect(() => {
    if (preview) return;  // 预览渲染静态示例，零请求
    let alive = true;
    githubApi.getConnection().then((row) => { if (alive) setConnection(row); })
      .catch(() => { if (alive) setConnection(null); });
    return () => { alive = false; };
  }, [preview]);
  return <PlatformCard connection={preview ? exampleConnection : connection} />;
}
