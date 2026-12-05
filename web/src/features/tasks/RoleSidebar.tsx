import { Check, Search, Settings } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { RolePresetDialog, type RoleActions } from "./RolePresetDialog";
import { RoleAvatar } from "./roleIcons";
import type { TaskView } from "./taskFlow";

// Agent 专用左栏：这里是唯一的任务角色选择器（旧中部角色下拉已删除）。
// 保留角色默认值、显式选择、工作流注入与既有的改删 / Skills 管理。
export function AgentRoleSidebar({ view, roleActions, disabled, onSelectRole }: {
  view: TaskView;
  roleActions?: RoleActions;
  disabled?: boolean;
  onSelectRole: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const keyword = query.trim().toLowerCase();
  const roles = view.roles.filter((role) =>
    `${role.name} ${role.tag} ${role.instructions}`.toLowerCase().includes(keyword));
  return (
    <aside className="agent-sidebar thin-scrollbar" aria-label="角色预设列表">
      <div className="agent-sidebar-heading">
        <h2 className="agent-sidebar-title">角色 <span className="agent-sidebar-count tabular-nums">{view.roles.length} 个</span></h2>
        <a className="agent-sidebar-gear" href="#/assets/skills" aria-label="管理 Skills"><Settings aria-hidden="true" /></a>
      </div>
      {roleActions && <div className="flex items-center gap-1.5">
        <RolePresetDialog view={view} actions={roleActions} disabled={disabled} create />
        <RolePresetDialog view={view} actions={roleActions} disabled={disabled} />
      </div>}
      <Input aria-label="筛选角色" placeholder="搜索角色" value={query} onChange={(event) => setQuery(event.target.value)} />
      <div className="agent-sidebar-list thin-scrollbar" role="listbox" aria-label="可选角色">
        <button type="button" role="option" aria-selected={!view.roleId} disabled={disabled || view.busy}
          className={`agent-role-option flex w-full items-center justify-between gap-2 ${!view.roleId ? "is-selected" : ""}`}
          onClick={() => onSelectRole("")}>
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-[#F4F1EA] text-muted-foreground">
            <Search className="size-3.5" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1 text-left">不使用角色（通用模式）</span>
          {!view.roleId && <Check className="size-4 shrink-0 text-primary" aria-hidden="true" />}
        </button>
        {view.rolesError ? <p className="text-sm text-destructive">无法读取角色预设，请重试。</p>
          : view.roles.length === 0 ? <p className="agent-sidebar-empty">暂无角色预设，请通过「新建角色」创建。</p> :
            roles.map((role) => {
              const active = role.id === view.roleId;
              const skills = role.skill_ids ?? [];
              return (
                <button type="button" key={role.id} role="option" aria-selected={active} disabled={disabled || view.busy}
                  className={`agent-role-option flex w-full flex-col gap-1.5 ${active ? "is-selected" : ""}`}
                  onClick={() => onSelectRole(active ? "" : role.id)}>
                  <span className="flex w-full items-center gap-2">
                    <span className="grid size-7 shrink-0 place-items-center overflow-hidden rounded-lg bg-[#F4F1EA] text-primary" aria-hidden="true">
                      <RoleAvatar role={role} className="size-3.5" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-left font-medium">{role.name}</span>
                    {role.isDefault && <span className="work-tag shrink-0">默认</span>}
                    {active && <Check className="size-4 shrink-0 text-primary" aria-label="当前使用" />}
                  </span>
                  <span className="line-clamp-2 w-full text-left text-xs leading-snug text-muted-foreground">
                    {role.tag || role.instructions}
                  </span>
                  {skills.length > 0 && <span className="flex w-full flex-wrap gap-1">
                    {skills.slice(0, 3).map((id) => <span key={id} className="rounded-md bg-muted px-1.5 py-0.5 text-xs leading-tight text-muted-foreground">
                      {view.skills.find((skill) => skill.id === id)?.name ?? "Skill 不可用"}
                    </span>)}
                    {skills.length > 3 && <span className="text-xs text-muted-foreground">+{skills.length - 3}</span>}
                  </span>}
                </button>
              );
            })}
        {!view.rolesError && view.roles.length > 0 && roles.length === 0 && (
          <p className="agent-sidebar-empty">没有匹配「{query.trim()}」的角色。</p>
        )}
      </div>
      <p className="agent-sidebar-foot text-xs leading-relaxed text-muted-foreground">
        选择角色后，角色指令会随生成计划的请求发送；资料片段仍在确认后发送。
      </p>
    </aside>
  );
}
