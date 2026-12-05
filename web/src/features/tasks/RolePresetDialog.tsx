import { Pencil, Plus, Settings, Trash2 } from "lucide-react";
import { useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { RolePreset } from "./api";
import { ROLE_ICON_OPTIONS, RoleAvatar, RoleIcon, pickerIconKey, pickerStoredKey } from "./roleIcons";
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
  const listDisabled = disabled || Boolean(roleForm);
  const [pendingDelete, setPendingDelete] = useState<RolePreset>();
  const [inspectedId, setInspectedId] = useState<string>(view.roleId);
  const inspectedRole = roles.find((role) => role.id === inspectedId)
    ?? roles.find((role) => role.id === view.roleId)
    ?? roles[0];

  return (
    // 桌面端弹窗外壳不再滚动（不出现贴边滚动条）：滚动下沉到内层两列，
    // 根节点要能在 DialogContent 的 minmax(0,1fr) 行内收缩并把高度传给列。
    <div className="flex min-h-0 flex-col gap-3">
      {rolesError && (
        <Alert variant="destructive">
          <AlertDescription>无法读取角色预设。{rolesError}
            <Button className="ml-2" variant="outline" size="sm" onClick={actions.retry}>重试</Button>
          </AlertDescription>
        </Alert>
      )}
      {roleError && <p role="alert" className="text-sm text-destructive">{roleError}</p>}
      {roleNotice && <p role="status" className="text-sm text-muted-foreground">{roleNotice}</p>}
      <div className="grid min-h-0 flex-1 gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
        <div className="flex min-h-0 flex-col gap-3 rounded-2xl border bg-[#FAF9F6] p-3">
          <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
            <span>角色列表</span>
            <span className="tabular-nums">{roles.length} 个</span>
          </div>
          {/* 窄屏保持自身 360px 内滚（外壳滚动兜底）；桌面端由 flex 撑满列高，pb-3 留出到底部呼吸空间。 */}
          <ul className="thin-scrollbar max-h-[360px] min-h-0 flex-1 space-y-3 overflow-y-auto pb-3 pr-0.5 md:max-h-none" aria-label="角色预设">
            {roles.map((role) => {
              const active = !roleForm && inspectedRole?.id === role.id;
              const selected = view.roleId === role.id;
              return (
                <li key={role.id}
                  onClick={() => { if (!roleForm) setInspectedId(role.id); }}
                  className={`space-y-1.5 rounded-xl border p-2.5 transition-colors ${roleForm ? "opacity-75" : "cursor-pointer"} ${active ? "border-primary bg-white shadow-xs" : "bg-white/80 hover:bg-white"}`}>
                  <div className="flex flex-wrap items-center gap-1.5 font-medium wrap-anywhere">
                    <span className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-lg bg-[#F4F1EA] text-primary">
                      <RoleAvatar role={role} className="size-3.5" />
                    </span>
                    <span className="text-sm">{role.name}</span>
                    {role.tag && <span className="work-tag">{role.tag}</span>}
                    {role.isDefault && <span className="work-tag">默认</span>}
                    {selected && <span className="work-tag bg-accent text-accent-foreground">当前选用</span>}
                  </div>
                  <p className="line-clamp-1 text-xs text-muted-foreground wrap-anywhere">{role.instructions}</p>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={listDisabled}
                      aria-label={`编辑角色：${role.name}`}
                      onClick={(event) => { event.stopPropagation(); setInspectedId(role.id); actions.edit(role); }}>
                      <Pencil className="size-3.5" />编辑
                    </Button>
                    <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={listDisabled}
                      aria-label={`删除角色：${role.name}`} aria-haspopup="dialog"
                      onClick={(event) => { event.stopPropagation(); setPendingDelete(role); }}>
                      <Trash2 className="size-3.5" />删除
                    </Button>
                  </div>
                </li>
              );
            })}
            {!roles.length && !rolesError && <li className="py-4 text-center text-sm text-muted-foreground">还没有角色预设。</li>}
          </ul>
          <Button size="sm" className="w-full shrink-0" disabled={listDisabled} onClick={actions.create}>
            <Plus />新建角色
          </Button>
        </div>
        {/* 右列表单/详情为实际滚动者：6px custom-scrollbar + 卡片内边距，滚动条不再贴外壳。 */}
        <div className="custom-scrollbar min-h-0 rounded-2xl border bg-white p-4 md:overflow-y-auto">
          {roleForm ? (
            <form className="space-y-3" aria-label={roleForm.id ? "编辑角色" : "新建角色"} noValidate
              onSubmit={(event) => { event.preventDefault(); void actions.save(); }}>
              <h3 className="pane-title">{roleForm.id ? "编辑角色" : "新建角色"}</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1.5 text-sm font-medium">名称
                  <Input value={roleForm.name} maxLength={60} disabled={disabled} aria-required="true"
                    onChange={(event) => actions.change({ name: event.target.value })} />
                </label>
                <label className="grid gap-1.5 text-sm font-medium">定位标签
                  <Input value={roleForm.tag ?? ""} maxLength={40} disabled={disabled}
                    onChange={(event) => actions.change({ tag: event.target.value })} />
                </label>
              </div>
              <label className="grid gap-1.5 text-sm font-medium">能力边界说明
                <Textarea rows={3} maxLength={2000} value={roleForm.boundary ?? ""} disabled={disabled}
                  placeholder="描述该角色负责的工作和职责边界"
                  onChange={(event) => actions.change({ boundary: event.target.value })} />
              </label>
              <fieldset className="space-y-2" disabled={disabled}>
                <legend className="text-sm font-medium">绑定 Skills</legend>
                {view.skillsError && <p role="alert" className="text-sm text-destructive">{view.skillsError}</p>}
                {!view.skills.length && <a href="#/assets/skills" className="work-link text-sm">前往 Skills / 工作流创建技能</a>}
                {view.skills.map((skill) => <label key={skill.id} className="flex items-start gap-2 rounded-xl border p-2 text-sm">
                  <Checkbox checked={roleForm.skill_ids?.includes(skill.id) ?? false}
                    disabled={disabled || (!roleForm.skill_ids?.includes(skill.id) && (roleForm.skill_ids?.length ?? 0) >= 10)}
                    onCheckedChange={(checked) => actions.change({ skill_ids: checked
                      ? [...(roleForm.skill_ids ?? []), skill.id] : roleForm.skill_ids?.filter((id) => id !== skill.id) ?? [] })} />
                  <span>{skill.name}<span className="block text-xs text-muted-foreground">{skill.description}</span></span>
                </label>)}
                {roleForm.skill_ids?.filter((id) => !view.skills.some((skill) => skill.id === id)).map((id) =>
                  <Button key={id} type="button" size="sm" variant="outline"
                    onClick={() => actions.change({ skill_ids: roleForm.skill_ids?.filter((item) => item !== id) })}>移除不可用绑定</Button>)}
              </fieldset>
              <fieldset className="space-y-1.5" disabled={disabled}>
                <legend className="text-sm font-medium">角色图标</legend>
                <p className="text-xs text-muted-foreground">前四项为卡通头像，也可选下方原线稿图标。</p>
                <div className="grid grid-cols-5 gap-2" role="radiogroup" aria-label="角色图标">
                  {ROLE_ICON_OPTIONS.map((option) => {
                    const checked = pickerIconKey(roleForm.icon, roleForm.id) === option.key;
                    return (
                      <label key={option.key} title={option.label}
                        className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl border p-2 text-center transition-colors ${checked ? "border-primary bg-accent/60 text-primary" : "border-border bg-[#FAF9F6] text-muted-foreground hover:bg-white hover:text-foreground"} ${disabled ? "pointer-events-none opacity-50" : ""}`}>
                        <input type="radio" name="role-icon" className="sr-only" value={option.key}
                          checked={checked} disabled={disabled} aria-label={option.label}
                          onChange={() => actions.change({ icon: pickerStoredKey(option.key, roleForm.id) })} />
                        <RoleIcon icon={option.key} className={option.src ? "size-5 rounded-md object-cover" : "size-5"} />
                        <span className="w-full truncate text-[11px] leading-tight">{option.label}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
              <label className="grid gap-1.5 text-sm font-medium">角色指令（System Prompt）
                <Textarea rows={7} value={roleForm.instructions} maxLength={4000} disabled={disabled} aria-required="true"
                  onChange={(event) => actions.change({ instructions: event.target.value })} />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={roleForm.isDefault ?? false} disabled={disabled}
                  onCheckedChange={(isDefault) => actions.change({ isDefault })} />设为新建任务的默认角色
              </label>
              <p className="text-xs text-muted-foreground">{WARNING}</p>
              <div className="flex gap-2 pt-1">
                <Button type="submit" disabled={disabled}>{roleSaving ? "保存中…" : "保存"}</Button>
                <Button type="button" variant="outline" disabled={disabled} onClick={actions.cancel}>取消</Button>
              </div>
            </form>
          ) : inspectedRole ? (
            <div className="space-y-3">
              <p className="text-sm whitespace-pre-wrap">{inspectedRole.boundary}</p>
              <div className="flex flex-wrap gap-2 text-xs">已绑定 Skills：
                {(inspectedRole.skill_ids ?? []).map((id) => <span className="work-tag" key={id}>{view.skills.find((skill) => skill.id === id)?.name ?? "Skill 不可用"}</span>)}
              </div>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="grid size-7 shrink-0 place-items-center overflow-hidden rounded-xl bg-[#F4F1EA] text-primary">
                      <RoleAvatar role={inspectedRole} className="size-4" />
                    </span>
                    <h3 className="pane-title wrap-anywhere">{inspectedRole.name}</h3>
                    {inspectedRole.tag && <span className="work-tag">{inspectedRole.tag}</span>}
                    {inspectedRole.isDefault && <span className="work-tag">默认</span>}
                  </div>
                </div>
                {actions.select && (
                  <Button variant={view.roleId === inspectedRole.id ? "outline" : "default"} size="sm"
                    disabled={disabled || view.roleId === inspectedRole.id}
                    onClick={() => actions.select?.(inspectedRole.id)}>
                    {view.roleId === inspectedRole.id ? "当前选用" : "选用角色"}
                  </Button>
                )}
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">角色指令（System Prompt）</p>
                <div className="max-h-[300px] overflow-y-auto rounded-xl bg-[#FAF9F6] p-3 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere">
                  {inspectedRole.instructions}
                </div>
              </div>
            </div>
          ) : (
            <div className="py-10 text-center text-sm text-muted-foreground">
              暂无角色详情，请点击左侧「新建角色」创建。
            </div>
          )}
        </div>
      </div>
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

export function RolePresetDialog({ view, actions, disabled, create = false }: { view: TaskView; actions: RoleActions; disabled?: boolean; create?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) actions.cancel(); else if (create) actions.create(); setOpen(next); }}>
      <DialogTrigger render={<Button variant="outline" size="sm" disabled={disabled} />}>
        {create ? <Plus aria-hidden="true" /> : <Settings aria-hidden="true" />}
        {create ? "新建角色" : "管理角色"}
      </DialogTrigger>
      {/* 弹窗锁滚动复用 Base UI Dialog modal 自带锁（引用计数，嵌套删除确认不会提前解锁），不另加锁。
          桌面端外壳停止滚动、高度下沉到内层两列；窄屏仍由外壳滚动兜底，保证长内容可达。 */}
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl md:overflow-hidden md:[grid-template-rows:auto_minmax(0,1fr)]">
        <DialogHeader>
          <DialogTitle>管理角色</DialogTitle>
          <DialogDescription>角色预设只保存在本机；生成计划时，角色指令会随所选模型的请求发送。</DialogDescription>
        </DialogHeader>
        <RolePresetPanel view={view} actions={{ ...actions, select: actions.select && ((id) => { actions.select?.(id); setOpen(false); }) }} />
      </DialogContent>
    </Dialog>
  );
}
