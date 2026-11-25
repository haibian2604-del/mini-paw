import { Pencil, Plus, Trash2, Users } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { RolePreset } from "./api";
import type { RoleForm, TaskView } from "./taskFlow";

export type RoleActions = {
  select?: (id: string) => void;
  retry: () => void;
  create: () => void;
  edit: (role: RolePreset) => void;
  change: (patch: Partial<RoleForm>) => void;
  cancel: () => void;
  save: () => Promise<void>;
  remove: (id: string) => Promise<void>;
};

const WARNING = "请勿在指令中填写密钥或敏感信息，模型可能在输出中复述指令。";

export function RolePresetPanel({ view, actions }: { view: TaskView; actions: RoleActions }) {
  const { roles, rolesError, roleForm, roleError, roleNotice, roleSaving } = view;
  const disabled = roleSaving;
  const [pendingDelete, setPendingDelete] = useState<RolePreset>();
  return (
    <div className="space-y-3">
      {rolesError && (
        <Alert variant="destructive">
          <AlertDescription>无法读取角色预设。{rolesError}
            <Button className="ml-2" variant="outline" size="sm" onClick={actions.retry}>重试</Button>
          </AlertDescription>
        </Alert>
      )}
      {roleError && <p role="alert" className="text-sm text-destructive">{roleError}</p>}
      {roleNotice && <p role="status" className="text-sm text-muted-foreground">{roleNotice}</p>}
      {roleForm ? (
        <form className="space-y-3" aria-label={roleForm.id ? "编辑角色" : "新建角色"} noValidate
          onSubmit={(event) => { event.preventDefault(); void actions.save(); }}>
          <h3 className="pane-title">{roleForm.id ? "编辑角色" : "新建角色"}</h3>
          <label className="grid gap-1.5 text-sm font-medium">名称
            <Input value={roleForm.name} maxLength={60} disabled={disabled} aria-required="true"
              onChange={(event) => actions.change({ name: event.target.value })} />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">定位标签
            <Input value={roleForm.tag ?? ""} maxLength={40} disabled={disabled}
              onChange={(event) => actions.change({ tag: event.target.value })} />
          </label>
          <label className="grid gap-1.5 text-sm font-medium">角色指令（System Prompt）
            <Textarea rows={6} value={roleForm.instructions} maxLength={4000} disabled={disabled} aria-required="true"
              onChange={(event) => actions.change({ instructions: event.target.value })} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={roleForm.isDefault ?? false} disabled={disabled}
              onCheckedChange={(isDefault) => actions.change({ isDefault })} />设为新建任务的默认角色
          </label>
          <p className="text-xs text-muted-foreground">{WARNING}</p>
          <div className="flex gap-2">
            <Button type="submit" disabled={disabled}>{roleSaving ? "保存中…" : "保存"}</Button>
            <Button type="button" variant="outline" disabled={disabled} onClick={actions.cancel}>取消</Button>
          </div>
        </form>
      ) : (
        <>
          <ul className="space-y-2" aria-label="角色预设">
            {roles.map((role) => (
              <li key={role.id} className="space-y-1 rounded-2xl border bg-white p-3">
                <p className="flex flex-wrap items-center gap-2 font-medium wrap-anywhere">
                  {role.name}{role.tag && <span className="work-tag">{role.tag}</span>}
                  {role.isDefault && <span className="work-tag">默认</span>}
                </p>
                <p className="line-clamp-2 text-sm text-muted-foreground wrap-anywhere">{role.instructions}</p>
                <div className="flex flex-wrap gap-1">
                  {actions.select && <Button variant="outline" size="sm" disabled={disabled || view.roleId === role.id}
                    onClick={() => actions.select?.(role.id)}>{view.roleId === role.id ? "当前选用" : "选用角色"}</Button>}
                  <Button variant="ghost" size="sm" disabled={disabled} aria-label={`编辑角色：${role.name}`}
                    onClick={() => actions.edit(role)}><Pencil />编辑</Button>
                  <Button variant="ghost" size="sm" disabled={disabled} aria-label={`删除角色：${role.name}`} aria-haspopup="dialog"
                    onClick={() => setPendingDelete(role)}><Trash2 />删除</Button>
                </div>
              </li>
            ))}
            {!roles.length && !rolesError && <li className="text-sm text-muted-foreground">还没有角色预设。</li>}
          </ul>
          <div><Button size="sm" disabled={disabled} onClick={actions.create}><Plus />新建角色</Button></div>
        </>
      )}
      {pendingDelete && (
        <Dialog open onOpenChange={(open) => { if (!open) setPendingDelete(undefined); }}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>删除角色「{pendingDelete.name}」？</DialogTitle>
              <DialogDescription>删除后无法恢复；已生成的任务仍沿用创建时的角色。</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" disabled={roleSaving} onClick={() => setPendingDelete(undefined)}>取消</Button>
              <Button variant="destructive" disabled={roleSaving}
                onClick={() => { void actions.remove(pendingDelete.id).then(() => setPendingDelete(undefined)); }}>删除</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

export function RolePresetDialog({ view, actions, disabled }: { view: TaskView; actions: RoleActions; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) actions.cancel(); setOpen(next); }}>
      <DialogTrigger render={<Button variant="outline" size="sm" disabled={disabled} />}><Users />管理角色</DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>管理角色</DialogTitle>
          <DialogDescription>角色预设只保存在本机；生成计划时，角色指令会随所选模型的请求发送。</DialogDescription>
        </DialogHeader>
        <RolePresetPanel view={view} actions={{ ...actions, select: actions.select && ((id) => { actions.select?.(id); setOpen(false); }) }} />
      </DialogContent>
    </Dialog>
  );
}
