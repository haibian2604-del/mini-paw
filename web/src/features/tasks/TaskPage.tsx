import { LatticeLoader } from "@/components/ui/lattice-loader";
import { ReasoningSelect, reasoningOptions, reasoningLabels, type ReasoningEffort } from "@/features/assistant/reasoning";
import { Input } from "@/components/ui/input";
import { ArrowRight, Check, Download, FolderInput, Play, Plus, Square } from "lucide-react";
import Markdown from "react-markdown";
import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { AssistantModel, ConfirmedSourcesPanel, HistoryDrawer, SaveAssistantBrief, SourcePickerModal } from "@/features/assistant/Controls";
import { WorkflowCards, recommendedRole } from "@/features/assistant/Workflows";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useLoad } from "@/lib/api";
import { exampleFolders, folderRows, ROOT_FOLDER_ID } from "@/features/documents/DocumentsPage";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import type { ModelSettings } from "@/features/settings/SettingsPage";
import { getSkill, listSkills, SKILL_SECRET_NOTICE, takePendingSkill } from "@/features/skills/api";
import { bootTaskDraft, clearTaskDraft, readLastFolder, writeLastFolder, writeTaskDraft, type TaskDraft } from "./draft";
import { AssistantHeader } from "@/features/workspace/assistantTabs";
import { exampleTasks } from "@/features/workspace/examples";
import * as api from "./api";
import type { FileChange, StepEdit, Task, TaskStep } from "./api";
import { RolePresetDialog, type RoleActions } from "./RolePresetDialog";
import { RoleIcon } from "./roleIcons";
import { createTaskFlow, type TaskDeps, type TaskView, type TaskWorkspaceDraft } from "./taskFlow";
import { readTaskEvents } from "./taskStream";

const statusLabels: Record<Task["status"], string> = {
  planning: "规划中", awaiting_confirmation: "待确认", running: "执行中", completed: "已完成", failed: "失败", cancelled: "已停止",
};
const stepLabels: Record<TaskStep["status"], string> = { pending: "等待中", completed: "已完成", failed: "失败" };
// 历史任务只有 error_code；实时失败的文案由流里的 message 给出。
const errorLabels: Record<string, string> = {
  plan_invalid: "模型返回的计划格式不正确。", model_failed: "模型生成失败，请检查模型配置。", model_timeout: "模型响应超时。",
  empty_output: "模型未返回正文。", output_too_large: "生成内容超过长度限制。", interrupted: "服务重启，任务被中断。",
};
const DISCLOSURE_ROLE = (name: string) => `角色「${name}」的指令`;
const DISCLOSURE_SKILL = (name: string) => `Skill「${name}」的正文`;
// 计划阶段实际外发的内容：目标 + 可选的角色指令与 Skill 正文；工作目录任务的确认片段随计划一起发送。
export function planDisclosure(roleName?: string | null, skillName?: string | null, workspace = false) {
  const sent = ["目标"];
  if (roleName) sent.push(DISCLOSURE_ROLE(roleName));
  if (skillName) sent.push(DISCLOSURE_SKILL(skillName));
  const tail = workspace ? "已确认的资料片段随计划一起发送。" : "资料片段在确认执行后发送。";
  return `本次将发送：${sent.join("、")}；${tail}`;
}
// 下拉框里「不使用目录」的值；空字符串会被选择器当成占位符。
const NO_FOLDER = "none";
// 下拉框里「不使用角色预设」的值；空字符串会被选择器当成占位符。
const NO_ROLE = "none";

// 创建任务时固化的角色名称；快照指令只在服务端。
function TaskRole({ name }: { name: string | null }) {
  return name ? <p className="text-sm text-muted-foreground">角色 · {name}</p> : null;
}

// 创建任务时固化的 Skill 名称；快照正文可在审阅阶段展开。
function TaskSkill({ name }: { name: string | null }) {
  return name ? <p className="text-sm text-muted-foreground">Skill · {name}</p> : null;
}

// 任务上固化的目录快照：路径（含旧任务的子目录标记）；历史无目录任务不显示。
function TaskFolder({ path, includeDescendants }: { path?: string | null; includeDescendants?: boolean }) {
  return path ? (
    <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <FolderInput className="size-4 shrink-0 text-primary" aria-hidden="true" />
      <span className="wrap-anywhere">工作目录 · {path}</span>
      {includeDescendants && <span className="work-tag">含子文件夹</span>}
    </p>
  ) : null;
}

// 任务上固化的 Skill 快照；预设之后被编辑或删除也不变。
function TaskSkillSnapshot({ snapshot }: { snapshot: { body: string } | null }) {
  return snapshot ? (
    <details className="rounded-xl bg-[#FAF9F6] px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium text-foreground/80">查看 Skill 正文</summary>
      <div className="mt-2">
        <SafeMarkdown text={snapshot.body} />
      </div>
    </details>
  ) : null;
}

export function SafeMarkdown({ text }: { text: string }) {
  return (
    <div className="brief-markdown">
      <Markdown skipHtml components={{
        img: ({ alt }) => <span>{alt ? `[图片：${alt}]` : "[图片]"}</span>,
        a: ({ children, href }) => href
          ? <a href={href} target="_blank" rel="noreferrer">{children}</a>
          : <span>{children}</span>,
      }}>{text}</Markdown>
    </div>
  );
}

export function TaskStepList({ steps, activeStep, outputs = {}, review }: {
  steps: TaskStep[];
  activeStep?: number;
  outputs?: Record<number, string>;
  review?: { edits: Record<string, StepEdit>; edit: (step: StepEdit) => void; excluded: string[]; toggle: (id: string) => void; disabled: boolean };
}) {
  if (!steps.length) return <p className="text-muted-foreground">计划还没有步骤。</p>;
  return (
    <ol className="space-y-3" aria-label="任务步骤">
      {steps.map((step) => {
        const edited = review?.edits[step.id] ?? step;
        const output = outputs[step.step_index] ?? step.output;
        return (
          <li key={step.id} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-lg border p-3 aria-[current=step]:border-primary"
            aria-current={step.step_index === activeStep ? "step" : undefined}>
            <span className="grid size-7 place-items-center rounded-md bg-muted text-xs font-semibold tabular-nums" aria-hidden="true">{step.step_index}</span>
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <h3 className="flex items-center gap-2 font-semibold wrap-anywhere">
                  {review && <Checkbox aria-label={`执行步骤：${step.title}`} checked={!review.excluded.includes(step.id)}
                    disabled={review.disabled} onCheckedChange={() => review.toggle(step.id)} />}
                  {edited.title}
                </h3>
                <span className="work-tag">{step.step_index === activeStep ? "执行中" : stepLabels[step.status]}</span>
              </div>
              <p className="text-sm text-muted-foreground wrap-anywhere">{edited.description}</p>
              {review && !review.disabled && <details className="space-y-2 text-sm">
                <summary className="cursor-pointer text-primary">编辑步骤</summary>
                <label className="grid gap-1">步骤标题
                  <Input maxLength={120} value={edited.title} onChange={(event) => review.edit({ ...edited, title: event.target.value })} />
                </label>
                <label className="grid gap-1">预期动作
                  <Textarea maxLength={2000} value={edited.description} onChange={(event) => review.edit({ ...edited, description: event.target.value })} />
                </label>
              </details>}
              {output && <SafeMarkdown text={output} />}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function TaskHistoryList({ tasks, activeId, onOpen }: {
  tasks: Task[];
  activeId?: string;
  onOpen: (id: string) => void;
}) {
  if (!tasks.length) return <p className="text-muted-foreground">暂无任务。</p>;
  return (
    <ul className="divide-y">
      {tasks.map((task) => (
        <li key={task.id}>
          <button type="button"
            className={`block w-full rounded px-2 py-2 text-left wrap-anywhere hover:bg-accent ${task.id === activeId ? "bg-accent font-medium" : ""}`}
            data-history-entry="" aria-current={task.id === activeId ? "true" : undefined}
            onClick={() => onOpen(task.id)}>
            <span className="block">{task.goal}</span>
            <span className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
              <span className="work-tag">{statusLabels[task.status]}</span>
              {task.folder_path && <span className="wrap-anywhere">{task.folder_path}</span>}
              {task.role_name && <span>角色 · {task.role_name}</span>}
              {task.skill_name && <span>Skill · {task.skill_name}</span>}
              <time dateTime={task.created_at}>{new Date(task.created_at).toLocaleDateString("zh-CN")}</time>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

type StageActions = {
  goal: string;
  setGoal: (goal: string) => void;
  sources: ConfirmedSource[];
  setSources: (sources: ConfirmedSource[]) => void;
  edits: Record<string, StepEdit>;
  editStep: (step: StepEdit) => void;
  selectRole: (id: string, explicit?: boolean) => void;
  selectSkill: (id: string) => void;
  selectedSkills: string[];
  toggleBoundSkill: (id: string) => void;
  adoptSkill: (id: string) => void;
  selectFolder: (id: string) => void;
  suggest: () => void;
  toggleFragment: (documentId: string) => void;
  excluded: string[];
  toggleStep: (id: string) => void;
  plan: () => void;
  run: () => void;
  stop: () => void;
  abandon: () => void;
  restart: () => void;
  refresh: () => void;
  retryRoles: () => void;
  retrySkills: () => void;
  retryFolders: () => void;
  toggleChange: (id: string) => void;
  applyChanges: () => void;
};

// 文件变更确认面板：操作徽章 + 前后差异 + 勾选确认；移入回收站不影响 Finder 原件。
export function FileChangesPanel({ changes, checked, skipped, busy, applying, error, batch, onToggle, onApply }: {
  changes: FileChange[];
  checked: string[];
  skipped: { id: string; reason: string }[];
  busy: boolean;
  applying: boolean;
  error?: string;
  batch: { pending: number; applied: number };
  onToggle: (id: string) => void;
  onApply: () => void;
}) {
  if (!changes.length) return null;
  const badges: Record<FileChange["operation"], string> = { create_md: "新建", modify_md: "修改", trash: "移入回收站" };
  return (
    <section className="work-pane space-y-3" aria-label="文件变更">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="pane-title">文件变更</h3>
        <span className="work-tag">待确认 {batch.pending} · 已提交 {batch.applied}</span>
      </div>
      <p className="text-sm text-muted-foreground">Agent 建议的资料改动需勾选确认后才会写入资料库；移入回收站不影响 Finder 原件。</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <ul className="space-y-2">
        {changes.map((change) => (
          <li key={change.id} className="space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2">
              {change.status === "pending" && (
                <Checkbox checked={checked.includes(change.id)} aria-label={`选择变更：${change.file_name}`}
                  onCheckedChange={() => onToggle(change.id)} />
              )}
              <span className="work-tag">{badges[change.operation]}</span>
              <span className="min-w-0 flex-1 font-medium wrap-anywhere">{change.file_name}</span>
              <span className="work-tag">{change.status === "applied" ? "已提交" : change.status === "discarded" ? "已放弃" : "待确认"}</span>
            </div>
            {change.reason && <p className="text-sm text-muted-foreground wrap-anywhere">{change.reason}</p>}
            {skipped.find((item) => item.id === change.id) && (
              <p role="alert" className="text-sm text-destructive">{skipped.find((item) => item.id === change.id)!.reason}</p>
            )}
            {change.diff && (
              <details>
                <summary className="cursor-pointer text-xs text-primary">查看差异</summary>
                <div className="mt-2 grid gap-2">
                  <pre aria-label="变更前" className="max-h-48 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap wrap-anywhere">{change.diff.before}</pre>
                  <pre aria-label="变更后" className="max-h-48 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap wrap-anywhere">{change.diff.after}</pre>
                </div>
              </details>
            )}
          </li>
        ))}
      </ul>
      <Button type="button" disabled={busy || applying || !checked.length} onClick={onApply}>确认提交变更</Button>
    </section>
  );
}

const headings: Record<TaskView["phase"], string> = {
  idle: "新建任务", planning: "正在生成计划", ready: "审阅步骤", running: "正在执行", done: "任务结果",
};

export function TaskStage({ view, preview, actions, roleActions, reasoningControl, previewSelection }: {
  view: TaskView;
  preview: boolean;
  actions?: StageActions;
  roleActions?: RoleActions;
  reasoningControl?: ReactNode;
  previewSelection?: Pick<StageActions, "sources" | "setSources">;
}) {
  const { task, phase } = view;
  const [roleQuery, setRoleQuery] = useState("");
  const disabled = !actions;
  const selectedRole = view.roles.find(({ id }) => id === view.roleId);
  const boundSkills = (selectedRole?.skill_ids ?? []).map((id) => view.skills.find((skill) => skill.id === id));
  const planValid = !!(task && actions && actions.excluded.length < task.steps.length
    && !Object.values(actions.edits).some((step) => !actions.excluded.includes(step.id) && (!step.title.trim() || !step.description.trim())));
  const selection = actions ?? previewSelection;
  const sources = selection?.sources ?? [];
  const showSources = phase === "planning" || phase === "ready" || phase === "running" || !task;
  const planningScope = selectedRole
    ? `生成计划会发送任务目标、角色「${selectedRole.name}」的指令及本次勾选的 Skills。资料片段在确认执行后发送。`
    : "生成计划只发送任务目标。资料片段在确认执行后发送。";
  const pendingBinding = phase === "running" && view.busy && !view.runningSources && !task?.source_names.length;
  const current = phase === "ready" && planValid && sources.length ? 1 : phase === "running" || phase === "done" ? 2 : 0;
  return (
    <div className={phase === "idle" && !task ? "task-workbench" : showSources ? "assistant-grid" : undefined}>
    <div className="min-w-0 space-y-4">
      {view.error && (
        <Alert variant="destructive"><AlertDescription>{view.error}</AlertDescription></Alert>
      )}
      {(phase !== "idle" || task) && <ol aria-label="任务进度" className="grid grid-cols-3 gap-2 text-xs font-medium sm:text-sm">
        {["审阅计划", "确认资料", "执行与交付"].map((label, index) => {
          const isCurrent = phase !== "done" && current === index;
          const isDone = phase === "done" || index < current;
          return (
            <li key={label}
              aria-current={isCurrent ? "step" : undefined}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 transition-colors ${isCurrent ? "border-primary bg-[#F4F1EA] text-primary" : isDone ? "border-[#E5E0D8] bg-white text-foreground" : "border-[#E5E0D8] bg-white/60 text-muted-foreground"}`}>
              <span className={`grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold tabular-nums ${isCurrent ? "bg-primary text-primary-foreground" : isDone ? "bg-accent text-accent-foreground" : "bg-muted text-muted-foreground"}`} aria-hidden="true">
                {isDone ? <Check className="size-3" /> : index + 1}
              </span>
              <span>{label}<span className="sr-only">{isDone ? "，已完成" : ""}</span></span>
            </li>
          );
        })}
      </ol>}
      {phase === "idle" && !task && (
        <section className="work-pane task-goal-pane space-y-4" aria-label="新建任务">
          <form id="task-plan-form" className="space-y-2" onSubmit={(event) => { event.preventDefault(); actions?.plan(); }}>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-foreground">任务目标</span>
              <Textarea id="task-goal" className="min-h-24 resize-y bg-white" rows={3} maxLength={4000} disabled={disabled}
                value={actions?.goal ?? ""} placeholder="描述要完成的任务，例如：整理项目文档并输出验收清单…"
                onChange={(event) => actions?.setGoal(event.target.value)} />
            </label>
          </form>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {/* 一级资料库：工作目录只列真实一级文件夹，根目录（未分类）与递归开关都已移除。 */}
            <ChoiceSelect singleLine className="w-48" aria-label="工作目录" value={view.folderId || NO_FOLDER}
              disabled={disabled || view.busy}
              items={[{ value: NO_FOLDER, label: "不使用目录（手选资料）" },
                ...folderRows(view.folders).filter(({ folder }) => folder.id !== ROOT_FOLDER_ID)
                  .map(({ folder }) => ({ value: folder.id, label: folder.name }))]}
              onValueChange={(id) => actions?.selectFolder(id === NO_FOLDER ? "" : id)} />
          </div>
          {view.folderId && <section className="space-y-2 border-t pt-3" aria-label="推荐片段">
            <div className="flex items-center justify-between gap-2">
              <h3 className="pane-title">推荐片段</h3>
              <Button type="button" variant="outline" size="sm" disabled={disabled || view.busy}
                onClick={actions?.suggest}>
                {view.suggestLoading ? "推荐中…" : "推荐资料"}
              </Button>
            </div>
            {view.suggestError && <p role="alert" className="text-sm text-destructive">{view.suggestError}</p>}
            {view.suggestTruncated && <p className="text-xs text-muted-foreground">共匹配 {view.suggestTotal} 份，仅显示前 4 份。</p>}
            {view.suggestions.length ? view.suggestions.map((fragment) => (
              <label key={fragment.document_id} className="flex items-start gap-2 rounded-lg border p-2 text-sm">
                <Checkbox className="mt-0.5" checked={view.checked.includes(fragment.document_id)} disabled={disabled}
                  onCheckedChange={() => actions?.toggleFragment(fragment.document_id)}
                  aria-label={`确认片段：${fragment.document_name}`} />
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="block font-medium wrap-anywhere">{fragment.document_name}</span>
                  <details>
                    <summary className="cursor-pointer text-xs text-primary">预览片段</summary>
                    <p className="mt-1 text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">{fragment.text}</p>
                  </details>
                </span>
              </label>
            )) : <p className="text-sm text-muted-foreground">还没有推荐片段：填写目标后点击「推荐资料」，或从目录中另选资料。</p>}
          </section>}
          <div className="task-plan-toolbar flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <ChoiceSelect singleLine className="w-44" aria-label="角色预设" value={view.roleId || NO_ROLE}
                disabled={disabled || view.busy}
                items={[{ value: NO_ROLE, label: "不使用角色预设" }, ...view.roles.map(({ id, name }) => ({ value: id, label: name }))]}
                onValueChange={(id) => actions?.selectRole(id === NO_ROLE ? "" : id)} />
              <a className="work-link text-xs" href="#/assets/skills">管理 Skills</a>
            </div>
            <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
              {reasoningControl}
              <Button type="submit" form="task-plan-form" size="sm" className="min-h-11"
                disabled={disabled || !actions?.goal.trim() || (!!view.folderId && !view.checked.length)}>
                <Play aria-hidden="true" />{view.folderId ? "确认资料并生成计划" : "生成计划"}
              </Button>
            </div>
          </div>
          <details className="space-y-2 rounded-lg border p-3">
            <summary className="min-h-8 cursor-pointer font-medium">查找角色预设</summary>
            <Input aria-label="筛选角色" placeholder="搜索角色" value={roleQuery} onChange={(event) => setRoleQuery(event.target.value)} />
            <button type="button" aria-pressed={!view.roleId} disabled={disabled || view.busy} className={`role-preset-option flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm ${!view.roleId ? "is-selected" : ""}`} onClick={() => actions?.selectRole("")}>不使用角色（通用模式）{!view.roleId && <Check className="size-4 shrink-0 text-primary" aria-hidden="true" />}</button>
            {view.rolesError ? <p className="text-sm text-destructive">无法读取角色预设，请重试。</p> : view.roles.length === 0 ? <p className="text-sm text-muted-foreground">暂无角色预设，请通过管理角色新建。</p> :
              <ul className="role-preset-list space-y-1.5 overflow-y-auto pb-3 pr-2" aria-label="可选角色">
                {view.roles.filter((role) => `${role.name} ${role.tag} ${role.instructions}`.toLowerCase().includes(roleQuery.trim().toLowerCase())).map((role) => {
                  const active = role.id === view.roleId;
                  const skills = role.skill_ids ?? [];
                  return <li key={role.id}><button type="button" aria-pressed={active} disabled={disabled || view.busy}
                    onClick={() => actions?.selectRole(active ? "" : role.id)}
                    className={`role-preset-option flex w-full flex-col gap-1 rounded-lg border px-3 py-2 text-left text-sm ${active ? "is-selected" : ""}`}>
                    <span className="flex items-center justify-between gap-2"><span className="truncate font-medium">{role.name}</span>{active && <Check className="size-4 shrink-0 text-primary" aria-label="当前使用" />}</span>
                    <span className="line-clamp-2 text-xs leading-snug text-muted-foreground">{role.tag || role.instructions}</span>
                    {skills.length > 0 && <span className="flex flex-wrap gap-1">{skills.slice(0, 3).map((id) => <span key={id} className="rounded-md bg-muted px-1.5 py-0.5 text-xs leading-tight text-muted-foreground">{view.skills.find((skill) => skill.id === id)?.name ?? "Skill 不可用"}</span>)}{skills.length > 3 && <span className="text-xs text-muted-foreground">+{skills.length - 3}</span>}</span>}
                  </button></li>;
                })}
              </ul>}
          </details>
          {!selectedRole && <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">当前为通用 Agent 模式，可选择专业角色预设。</p>}
          {selectedRole && <div className="space-y-2 border-t pt-3">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <RoleIcon icon={selectedRole.icon} className="size-4 text-primary" />
              <span className="font-medium wrap-anywhere">{selectedRole.name}</span>
              {selectedRole.tag && <span className="work-tag">{selectedRole.tag}</span>}
            </p>
            {selectedRole && <div className="flex flex-wrap items-center gap-2 text-xs">
              <span>已绑定 Skills：</span>
              {boundSkills.length ? boundSkills.map((skill, index) =>
                <label key={selectedRole.skill_ids?.[index]} className="work-tag inline-flex items-center gap-1"><Checkbox checked={actions?.selectedSkills.includes(selectedRole.skill_ids![index]) ?? false} disabled={disabled || !skill} onCheckedChange={() => actions?.toggleBoundSkill(selectedRole.skill_ids![index])} />{skill?.name ?? "Skill 不可用，请检查绑定"}</label>)
                : <span className="text-muted-foreground">暂未绑定</span>}
            </div>}
            {selectedRole && (
              <details className="rounded-xl bg-[#FAF9F6] px-3 py-2 text-sm text-muted-foreground">
                <summary className="cursor-pointer font-medium text-foreground/80">角色指令与职责边界</summary>
                <p className="mt-2 leading-relaxed whitespace-pre-wrap wrap-anywhere">{selectedRole.instructions}</p>
                <p className="mt-2 whitespace-pre-wrap wrap-anywhere">{selectedRole.boundary || "请在管理角色中补充职责边界。"}</p>
              </details>
            )}
          </div>}
          <p className="text-xs leading-relaxed text-muted-foreground">{view.folderId
            ? "推荐与计划只读取所选目录的本机文件；只有勾选确认的片段会随计划一起发送给云端模型。"
            : planningScope}</p>
          {/* 列表读取失败不影响不带角色的任务；重试入口就在表单里。 */}
          {view.rolesError && (
            <p role="alert" className="text-sm text-destructive">无法读取角色预设。{view.rolesError}
              {actions && <Button variant="ghost" size="sm" onClick={actions.retryRoles}>重试</Button>}
            </p>
          )}
          {/* Skill 列表读取失败同样不阻断：不带 Skill 也能生成计划。 */}
          {view.skillsError && (
            <p role="alert" className="text-sm text-destructive">无法读取 Skill 列表。{view.skillsError}
              {actions && <Button variant="ghost" size="sm" onClick={actions.retrySkills}>重试</Button>}
            </p>
          )}
          {view.foldersError && (
            <p role="alert" className="text-sm text-destructive">无法读取文件夹。{view.foldersError}
              {actions && <Button variant="ghost" size="sm" onClick={actions.retryFolders}>重试</Button>}
            </p>
          )}
        </section>
      )}
      {phase === "idle" && !task && <section className="space-y-3" aria-label="推荐任务工作流模板">
        <h3 className="pane-title">推荐任务工作流模板</h3>
        <WorkflowCards preferredTag={selectedRole?.tag} onUse={(goal, roleTag) => {
          actions?.setGoal(goal);
          const recommended = recommendedRole(view.roles, roleTag, view.roleChosen);
          if (recommended) actions?.selectRole(recommended, false);

          document.getElementById("task-goal")?.focus();
        }} />
      </section>}
      {phase === "planning" && (
        <section className="work-pane space-y-3" aria-label="正在生成计划">
          <LatticeLoader label="正在生成计划…" />
          <p className="wrap-anywhere">{actions?.goal}</p>
          {view.planText && (
            <pre className="overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap wrap-anywhere">{view.planText}</pre>
          )}
          {view.busy && (
            <Button type="button" variant="outline" onClick={actions?.stop}><Square aria-hidden="true" />停止</Button>
          )}
        </section>
      )}
      {phase === "ready" && task && (
        <section className="work-pane space-y-3" aria-label="审阅步骤">
          <h3 className="pane-title">执行计划</h3>
          <p className="text-sm text-muted-foreground wrap-anywhere">{task.goal}</p>
          {/* 任务上固化的目录快照、角色与 Skill；预设之后被编辑或删除也不变。 */}
          <TaskFolder path={task.folder_path} includeDescendants={task.include_descendants} />
          <TaskRole name={task.role_name} />
          <TaskSkill name={task.skill_name} />
          <TaskSkillSnapshot snapshot={task.skill_snapshot} />
          <TaskStepList steps={task.steps} review={{
            edits: actions?.edits ?? {}, edit: actions?.editStep ?? (() => {}), excluded: actions?.excluded ?? [], toggle: actions?.toggleStep ?? (() => {}), disabled,
          }} />
          {/* 此处 task.model_id 仍是规划时记录的模型；执行会用 start_run 覆写为实际模型。 */}
          <p className="text-sm text-muted-foreground">计划模型 · {task.model_id} · {reasoningLabels[task.reasoning_effort ?? "default"]}</p>
        </section>
      )}
      {phase === "running" && task && (
        <section className="work-pane space-y-4" aria-label="正在执行">
          <h3 className="pane-title">执行进度</h3>
          {view.busy ? <LatticeLoader label="正在执行…" /> : <p role="status" className="text-sm text-muted-foreground">{view.stale ? "任务状态尚未更新，请刷新后查看。" : "任务正在执行"}</p>}
          <p className="wrap-anywhere">{task.goal}</p>
          <TaskFolder path={task.folder_path} includeDescendants={task.include_descendants} />
          <TaskRole name={task.role_name} />
          <TaskSkill name={task.skill_name} />
          <p className="text-xs text-muted-foreground">执行模型 · {task.model_id} · {reasoningLabels[task.reasoning_effort ?? "default"]}</p>
          <TaskStepList steps={task.steps} activeStep={view.activeStep} outputs={view.stepOutputs} />
          {view.busy ? (
            <Button type="button" variant="outline" onClick={actions?.stop}><Square aria-hidden="true" />停止执行</Button>
          ) : (
            <Button type="button" variant="outline" disabled={disabled} onClick={actions?.refresh}>刷新</Button>
          )}
        </section>
      )}
      {phase === "done" && task && (
        <section className="space-y-4" aria-label="任务结果">
          <div className="work-pane space-y-2">
            <h3 className="pane-title">任务交付物</h3>
            <p className="text-sm text-muted-foreground wrap-anywhere">{task.goal}</p>
            <TaskFolder path={task.folder_path} includeDescendants={task.include_descendants} />
            <TaskRole name={task.role_name} />
            <TaskSkill name={task.skill_name} />
            <TaskSkillSnapshot snapshot={task.skill_snapshot} />
            {task.result ? <>
              <SafeMarkdown text={task.result} />
              {!!task.source_names.length && <p className="text-xs text-muted-foreground">资料来源 · {task.source_names.join("、")}</p>}
              {!preview && <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                <SaveAssistantBrief kind="task" id={task.id} key={task.id} />
                <Button variant="outline" size="sm" onClick={() => {
                  const url = URL.createObjectURL(new Blob([task.result ?? ""], { type: "text/markdown;charset=utf-8" }));
                  const link = document.createElement("a");
                  link.href = url; link.download = `task-${task.id}.md`; link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}><Download />导出 Markdown</Button>
              </div>}
            </>
              : <p className="text-muted-foreground">任务已完成，模型没有返回结果文本。</p>}
          </div>
          {task.folder_id && <FileChangesPanel changes={view.changes} checked={view.changeChecked}
            skipped={view.changeSkipped} busy={view.busy} applying={view.changeApplying} error={view.changesError}
            batch={view.changesBatch}
            onToggle={(id) => actions?.toggleChange(id)} onApply={() => actions?.applyChanges()} />}
          <details className="work-pane space-y-3">
            <summary className="cursor-pointer font-medium">查看执行步骤</summary>
            <p className="text-xs text-muted-foreground">执行模型 · {task.model_id} · {reasoningLabels[task.reasoning_effort ?? "default"]}</p>
            <TaskStepList steps={task.steps} outputs={view.stepOutputs} />
          </details>
        </section>
      )}
      {phase === "idle" && task && (
        <section className="work-pane space-y-4" aria-label="未完成的任务">
          <p className="wrap-anywhere">{task.goal}</p>
          <TaskFolder path={task.folder_path} includeDescendants={task.include_descendants} />
          <TaskRole name={task.role_name} />
          <TaskSkill name={task.skill_name} />
          <TaskSkillSnapshot snapshot={task.skill_snapshot} />
          <p role="status" className="flex flex-wrap items-center gap-2 text-sm">
            <span className="work-tag">{statusLabels[task.status]}</span>
            {task.error_code && (
              <span className="text-muted-foreground">{errorLabels[task.error_code] ?? `错误代码：${task.error_code}`}</span>
            )}
          </p>
          <TaskStepList steps={task.steps} activeStep={view.activeStep} outputs={view.stepOutputs} />
          <Button type="button" variant="outline" disabled={disabled} onClick={actions?.restart}>重新发起</Button>
        </section>
      )}
    </div>
    {showSources && <div className="min-w-0 space-y-3"><ConfirmedSourcesPanel
      sources={phase === "ready" || phase === "idle" ? sources : view.runningSources}
      sourceNames={phase === "running" ? task?.source_names : undefined}
      pending={pendingBinding}
      onChange={(phase === "ready" && !task?.folder_id) || (phase === "idle" && !view.folderId) ? selection?.setSources : undefined}
      description={phase === "ready"
        ? preview ? "预览中的示例片段仅供演示。" : task?.folder_id
          ? "以下片段已在生成计划时确认；执行将按任务快照整体复核后发送。"
          : "仅以下已确认的本地文本片段会在开始执行后发送给云端模型。"
        : phase === "running" ? pendingBinding ? "正在确认本次执行绑定的资料…" : "本次执行绑定的资料。"
        : view.folderId ? "工作目录中勾选的片段将在生成计划时发送。" : "审阅计划后选择资料，确认执行后发送。"}>
      {phase === "idle" && !view.folderId && <div className="border-t pt-3"><p className="mb-2 text-xs text-muted-foreground">预览并确认本轮资料片段，最多 4 份。</p><SourcePickerModal sources={sources} preview={preview} disabled={disabled || view.busy} onConfirm={(confirmed) => selection?.setSources(confirmed)} /></div>}
      {phase === "ready" && <div className="space-y-3 border-t pt-3">
        {!task?.folder_id && <SourcePickerModal sources={sources} preview={preview} onConfirm={(confirmed) => selection?.setSources(confirmed)} />}
        <p role="status" className="text-sm text-muted-foreground">
          {actions && !planValid ? "请保留至少一个已填写的执行步骤。" : sources.length ? `已确认 ${sources.length} 份片段，开始执行后发送。` : "请先选择并确认资料片段。"}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={disabled} onClick={actions?.abandon}>放弃</Button>
          <Button type="button" disabled={!planValid || !sources.length} onClick={actions?.run}>
            <Play aria-hidden="true" />确认资料并开始执行
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{planDisclosure(task?.role_name, task?.skill_name, !!task?.folder_id)}</p>
      </div>}
    </ConfirmedSourcesPanel>

    </div>}
    </div>
  );
}

type StopConfirm = { kind: "open"; id?: string } | { kind: "leave"; hash: string };

const exampleReview = exampleTasks.find(({ status }) => status === "awaiting_confirmation")!;

export type TaskModeDraft = {
  sources: ConfirmedSource[];
  workspace?: TaskWorkspaceDraft;
  taskId?: string;
  edits: Record<string, StepEdit>;
  excluded: string[];
};

export function TaskPage({ preview, initialGoal, initialTaskId, initialSources, modeDraft }: {
  preview: boolean;
  // 首页一次性交接（App 层 handoff 注入）：goal 预填目标输入（像用户输入一样，可编辑可清空）；
  // initialSources 是首页片段确认后的 ConfirmedSource[]，进入手选资料通路（不绕过目录片段确认）；
  // initialTaskId 来自「最近工作」的旧任务点击。挂载时消费一次，之后 props 不再变化。
  initialGoal?: string;
  initialTaskId?: string;
  initialSources?: ConfirmedSource[];
  modeDraft?: { current: TaskModeDraft | undefined };
}) {
  const { data: modelSettings } = useLoad<ModelSettings>(preview ? undefined : "/api/settings");
  const [, force] = useReducer((count: number) => count + 1, 0);
  const saved = initialGoal || initialTaskId || initialSources ? undefined : modeDraft?.current;
  const flow = useMemo(() => preview ? null : createTaskFlow({
    planStream: api.planStream,
    runStream: api.runStream,
    listTasks: api.listTasks,
    getTask: api.getTask,
    listRolePresets: api.listRolePresets,
    createRolePreset: api.createRolePreset,
    updateRolePreset: api.updateRolePreset,
    deleteRolePreset: api.deleteRolePreset,
    listSkills,
    getSkill,
    listFolders: api.listFolders,
    suggestWorkspace: api.suggestWorkspace,
    listFileChanges: api.listFileChanges,
    applyFileChanges: api.applyFileChanges,
    readEvents: readTaskEvents,
  } satisfies TaskDeps, force, saved?.workspace), [preview]);
  const view = flow?.view();
  const [goal, setGoal] = useState(initialGoal ?? "");
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  useEffect(() => { setSelectedSkills(view?.roles.find((role) => role.id === view.roleId)?.skill_ids ?? []); }, [view?.roleId]);
  const [edits, setEdits] = useState<Record<string, StepEdit>>(() => saved?.edits ?? {});
  const [excluded, setExcluded] = useState<string[]>(() => saved?.excluded ?? []);
  // 交接片段走手选资料通路（taskId "draft" = 当前新建任务）；用户可再编辑或移除。
  const [selection, setSelection] = useState<{ taskId: string; sources: ConfirmedSource[] } | undefined>(
    () => ({ taskId: saved?.taskId ?? "draft", sources: initialSources ?? saved?.sources ?? [] }));
  const taskId = view?.task?.id ?? (preview ? exampleReview.id : "draft");
  const sources = selection && selection.taskId === taskId ? selection.sources : [];
  const setSources = (next: ConfirmedSource[]) => {
    if (taskId) setSelection({ taskId, sources: next });
  };
  useEffect(() => () => {
    if (!modeDraft || !flow) return;
    const { task, folderId, suggestions, suggestTotal, suggestTruncated, checked } = flow.view();
    const id = task?.id;
    modeDraft.current = {
      taskId: id,
      sources: selection?.taskId === (id ?? "draft") ? selection.sources : [],
      workspace: id ? undefined : { folderId, suggestions, suggestTotal, suggestTruncated, checked },
      edits,
      excluded,
    };
  }, [flow, modeDraft, selection, edits, excluded]);
  const [effort, setEffort] = useState<ReasoningEffort>("default");
  const [modelProfileId, setModelProfileId] = useState("default");
  const [notice, setNotice] = useState("");
  const [confirm, setConfirm] = useState<StopConfirm | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const flowPromise = useRef<Promise<void> | undefined>(undefined);
  const disarm = useRef(false);
  const busy = view?.busy ?? false;
  const loadTasks = () => flow?.load().then(() => setLoadFailed(false), () => setLoadFailed(true));

  const booted = useRef(false);
  const pendingSkill = useRef<string | null>(null);
  const draftWritable = useRef(false);
  useEffect(() => {
    if (!flow || booted.current) return;
    booted.current = true;
    let draft: TaskDraft | null = null;
    try {
      // 启动时还原跨页草稿（目标 + 角色）；工作流卡片已经就地写入表单，不再走存储交接。
      // 首页 handoff 的 goal 优先：不还原旧草稿，避免覆盖交接目标。
      draft = initialGoal ? null : bootTaskDraft();
      if (draft?.goal) setGoal(draft.goal);
      // 跨页交接：只拿到待选 ID，写入后立即从存储中消费掉。
      pendingSkill.current = takePendingSkill(sessionStorage);
    } catch { /* storage unavailable */ }
    const draftRole = draft ? { id: draft.roleId, chosen: draft.roleChosen } : undefined;
    void loadTasks()?.finally(() => setLoaded(true));
    const restoreTaskId = initialTaskId ?? saved?.taskId;
    if (restoreTaskId) {
      // 「最近工作」点击旧任务：按 id 打开详情；打开后不再是未提交草稿。
      void flow.open(restoreTaskId)
        .then(() => {
          clearTaskDraft(); setGoal("");
        })
        .catch(() => setNotice("无法打开任务，请重试。"));
    } else if (!saved && !initialSources?.length) {
      // 上次使用的工作目录先回填，列表到达后校准（目录已删除则回退到不使用目录）。
      // 带着交接片段进入时不回填目录：目录流程用勾选片段，交接片段走手选资料通路。
      const lastFolder = readLastFolder();
      if (lastFolder) flow.selectFolder(lastFolder);
    }
    void flow.loadFolders();
    // 角色列表到了再还原：草稿里的角色已被删除就退回默认，不选中不存在的记录。
    void flow.loadRoles().then(() => {
      const pending = pendingSkill.current;
      if (pending) { pendingSkill.current = null; void flow.adoptSkill(pending); return; }
      if (draftRole?.id && flow.view().roles.some((role) => role.id === draftRole.id)) flow.selectRole(draftRole.id, draftRole.chosen);
    });
    void flow.loadSkills();
    return () => flow.stop();
    // handoff props（initialGoal/initialTaskId/initialSources）仅作挂载初始化，不进依赖数组。
  }, [flow]);

  // 表单闲置时把目标与角色写回草稿；首次渲染只还原不回写。
  useEffect(() => {
    if (!flow || !view || view.task) return;
    if (!draftWritable.current) { draftWritable.current = true; return; }
    writeTaskDraft({ goal, roleId: view.roleId, roleChosen: view.roleChosen });
  }, [flow, goal, view?.roleId, view?.roleChosen, view?.task]);

  // 上次使用的目录跨会话记忆；打开任务时目录保留，不覆写。
  const savedFolder = view && !view.task ? view.folderId : undefined;
  useEffect(() => {
    if (savedFolder) writeLastFolder(savedFolder);
  }, [savedFolder]);

  // 目录与目标都就绪时自动推荐一次；换目录或手动推荐后不重复触发。
  useEffect(() => {
    if (!flow || view?.task) return;
    void flow.autoSuggest(goal);
  }, [flow, goal, view?.folderId, view?.task]);

  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  useEffect(() => {
    if (!busy) return;
    disarm.current = false;
    const anchor = window.location.hash || "#/task";
    const onHashChange = () => {
      if (disarm.current) { disarm.current = false; return; }
      const target = window.location.hash;
      if (!target || target === anchor) return;
      window.location.hash = anchor;
      setConfirm({ kind: "leave", hash: target });
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [busy]);

  function track(promise: Promise<void>) {
    const tracked = promise
      .catch(() => setNotice("无法读取任务状态，请刷新后重试。"))
      .finally(() => { if (flowPromise.current === tracked) flowPromise.current = undefined; });
    flowPromise.current = tracked;
  }

  function beginPlan() {
    if (!flow || !view || view.busy || !goal.trim()) return;
    const workspace = view.folderId ? { folderId: view.folderId } : undefined;
    setNotice("");
    setExcluded([]);
    setEdits({});
    track(flow.plan(goal, modelProfileId === "default" ? undefined : modelProfileId, reasoningOptions(modelSettings, modelProfileId).includes(effort) ? effort : "default", workspace, selectedSkills).then(() => {
      if (flow.view().phase !== "idle") {
        setGoal("");
        // 计划已提交：清掉草稿，避免历史任务/新建任务时旧内容又冒出来。
        clearTaskDraft();
        // 工作目录任务：审阅阶段直接展示已确认的片段（只读，整体复核后发送）。
        const state = flow.view();
        if (state.task) setSelection({ taskId: state.task.id, sources: state.confirmed.length ? state.confirmed : sources });
      }
    }));
  }

  function beginRun() {
    if (!flow || !view?.task || view.busy || !sources.length) return;
    const stepIds = view.task.steps.filter(({ id }) => !excluded.includes(id)).map(({ id }) => id);
    if (!stepIds.length) return;
    setNotice("");
    const updates = Object.values(edits).filter(({ id }) => stepIds.includes(id));
    if (updates.some(({ title, description }) => !title.trim() || !description.trim())) return;
    track(flow.run(sources, stepIds, updates, !!view.task.folder_id));
  }

  // ponytail: settle() waits for the aborted stream's task re-read so a follow-up
  // open() wins the race; a controller-level settle hook would be cleaner if more
  // call sites appear.
  async function settle() {
    if (!flow) return;
    flow.stop();
    await flowPromise.current;
  }

  async function openTask(id?: string) {
    if (!flow || !view || (id !== undefined && id === view.task?.id)) return;
    if (flow.view().busy) {
      setConfirm({ kind: "open", id });
      return;
    }
    setNotice("");
    setSelection(undefined);
    setExcluded([]);
    setEdits({});
    try {
      await flow.open(id);
      // 打开历史任务不再是「未提交草稿」：先清键再清表单值，否则写回草稿的 effect 会把它复活。
      if (id !== undefined) { clearTaskDraft(); setGoal(""); }
    } catch {
      setNotice("无法打开任务，请重试。");
    }
  }

  async function confirmStop() {
    if (!flow || !confirm) return;
    const decision = confirm;
    setConfirm(null);
    await settle();
    if (decision.kind === "open") await openTask(decision.id);
    else {
      disarm.current = true;
      window.location.hash = decision.hash;
    }
  }

  function restart() {
    if (!view?.task) return;
    setGoal(view.task.goal);
    // 重新发起沿用任务的工作目录，但片段已清空：需要重新推荐并确认。
    // 旧任务的根目录绑定（或已删除目录）不是有效的一级目录：不预填，让用户重新选择。
    if (view.task.folder_id && view.task.folder_id !== ROOT_FOLDER_ID
      && view.folders.some(({ id }) => id === view.task!.folder_id)) {
      flow?.selectFolder(view.task.folder_id);
    }
    void openTask();
  }

  const actions: StageActions | undefined = flow && view ? {
    goal, setGoal, sources, setSources, excluded, edits, selectedSkills,
    toggleBoundSkill: (id) => setSelectedSkills((items) => items.includes(id) ? items.filter((item) => item !== id) : [...items, id]),
    editStep: ({ id, title, description }) => setEdits((previous) => ({ ...previous, [id]: { id, title, description } })),
    selectRole: flow.selectRole,
    selectSkill: flow.selectSkill,
    adoptSkill: (id) => void flow.adoptSkill(id),
    toggleStep: (id) => setExcluded((items) => items.includes(id) ? items.filter((item) => item !== id) : [...items, id]),
    selectFolder: flow.selectFolder,
    suggest: () => { if (goal.trim()) void flow.suggest(goal); },
    toggleFragment: flow.toggleFragment,
    plan: beginPlan,
    run: beginRun,
    stop: () => flow.stop(),
    abandon: () => void openTask(),
    restart,
    refresh: () => {
      const id = view?.task?.id;
      if (id) track(flow.reload(id));
    },
    retryRoles: () => void flow.loadRoles(),
    retrySkills: () => void flow.loadSkills(),
    retryFolders: () => void flow.loadFolders(),
    toggleChange: flow.toggleChange,
    applyChanges: () => void flow.applyChanges(),
  } : undefined;

  // 角色管理只改本机预设；失败时控制器保留表单内容并给出服务端消息。
  const displayedCanSelect = !view?.task && !view?.busy;
  const roleActions: RoleActions | undefined = flow ? {
    select: displayedCanSelect ? flow.selectRole : undefined,
    retry: () => void flow.loadRoles(),
    create: () => flow.editRole(),
    edit: flow.editRole,
    change: flow.setRoleForm,
    cancel: flow.closeRoleForm,
    save: flow.saveRole,
    remove: flow.deleteRole,
  } : undefined;

  const history = preview ? <TaskHistoryList tasks={exampleTasks} activeId={exampleReview.id} onOpen={() => {}} />
    : !view ? null
    : !loaded && !loadFailed ? <p role="status">正在读取任务…</p>
    : loadFailed ? (
      <p role="alert">无法读取任务列表。
        <Button variant="outline" size="sm" onClick={() => { setLoadFailed(false); void loadTasks(); }}>重试</Button>
      </p>
    ) : <TaskHistoryList tasks={view.tasks} activeId={view.task?.id} onOpen={(id) => void openTask(id)} />;

  const displayed: TaskView = view ?? {
    tasks: exampleTasks, task: exampleReview, phase: "ready", planText: "", stepOutputs: {}, busy: false, stale: false,
    roles: [], roleId: "", roleChosen: false, roleSaving: false, skills: [], skillId: "",
    folders: exampleFolders, folderId: "", suggestions: [], suggestTotal: 0,
    suggestTruncated: false, suggestLoading: false, checked: [], confirmed: [],
    changes: [], changesBatch: { pending: 0, applied: 0 }, changeChecked: [], changeSkipped: [], changeApplying: false,
  };
  const title = displayed.task?.goal ?? headings[displayed.phase];

  return (
    <>
      <AssistantHeader title={title} preview={preview}>
        {roleActions && <><RolePresetDialog view={displayed} actions={roleActions} disabled={displayed.busy} create /><RolePresetDialog view={displayed} actions={roleActions} disabled={displayed.busy} /></>}
        <Button variant="outline" size="sm" disabled={!actions || displayed.busy} onClick={() => {
          setGoal("");
          void openTask();
        }}><Plus aria-hidden="true" />新建任务</Button>
        <HistoryDrawer title="历史任务">{history}</HistoryDrawer>
      </AssistantHeader>
      <div className="mx-auto w-full space-y-4 p-3 sm:p-5">
        <TaskStage view={displayed} preview={preview} actions={actions} roleActions={roleActions}
          previewSelection={preview ? { sources, setSources } : undefined} reasoningControl={
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            <AssistantModel settings={modelSettings} value={modelProfileId} onChange={setModelProfileId}
              disabled={displayed.busy || preview} label="规划模型" />
            <ReasoningSelect settings={modelSettings} profile={modelProfileId} value={effort} onChange={setEffort} disabled={displayed.busy || preview} />
          </div>
        } />
        {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
      </div>
      {confirm && (
        <Dialog open onOpenChange={(open) => { if (!open) setConfirm(null); }}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>停止当前任务？</DialogTitle>
              <DialogDescription>
                {view?.phase === "planning" ? "计划生成将停止，需要重新发起。" : "执行将停止，已完成的步骤会保留，可重新发起。"}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirm(null)}>继续</Button>
              <Button onClick={() => void confirmStop()}>
                {confirm.kind === "open" ? "停止并切换" : "停止并离开"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
