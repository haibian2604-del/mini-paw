import type { ReasoningEffort } from "@/features/assistant/reasoning";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";

export type TaskStatus = "planning" | "awaiting_confirmation" | "running" | "completed" | "failed" | "cancelled";

export type TaskStep = {
  id: string;
  step_index: number;
  title: string;
  description: string;
  status: "pending" | "completed" | "failed";
  output: string | null;
};

export type RolePreset = {
  id: string;
  name: string;
  instructions: string;
  boundary?: string;
  skill_ids?: string[];
  tag?: string;
  icon?: string;
  isDefault?: boolean;
  created_at: string;
  updated_at: string;
};
export type RolePresetInput = { name: string; instructions: string; boundary?: string; skill_ids?: string[]; tag?: string; icon?: string; isDefault?: boolean };

export type Task = {
  id: string;
  request_id: string;
  goal: string;
  status: TaskStatus;
  error_code: string | null;
  model_id: string;
  // 规划时所选的模型档案；执行按它解析，历史打开的任务因此仍用原档案。
  model_profile_id: string | null;
  source_names: string[];
  result: string | null;
  // 创建任务时固化的角色名称；旧任务和未选角色的任务为 null。快照指令只在服务端。
  role_name: string | null;
  reasoning_effort?: ReasoningEffort;
  // 创建任务时固化的 Skill 名称；旧任务和未选 Skill 的任务为 null。
  skill_name: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  // 工作目录任务：创建时固化的目录 ID 与路径快照；历史无目录任务为 null。
  // include_descendants 是一级资料库之前的旧任务快照字段，仅用于历史展示。
  folder_id?: string | null;
  folder_path?: string | null;
  include_descendants?: boolean;
  // 列表接口不带 steps；只有 getTask 返回带步骤的完整任务。
  steps?: TaskStep[];
};

// 工作目录：/api/document-folders 的目录树节点。
export type WorkspaceFolder = { id: string; parent_id: string | null; name: string; document_count: number };
export type WorkspaceSuggestion = { source_id: string; document_id: string; document_name: string; fingerprint: string; text: string };
export type WorkspaceSuggestResponse = { fragments: WorkspaceSuggestion[]; total_matched: number; truncated: boolean };
export type ConfirmedWorkspaceSource = { source_id: string; document_id: string; fingerprint: string; text: string };

// 详情额外带 Skill 快照：之后编辑或删除 Skill 只影响新任务。
export type SkillSnapshot = { name: string; description: string; body: string };
export type TaskDetail = Task & { steps: TaskStep[]; skill_snapshot: SkillSnapshot | null };

export type PlanRequest = {
  reasoning_effort?: ReasoningEffort; request_id: string; goal: string;
  model_profile_id?: string; role_preset_id?: string; skill_id?: string; skill_ids?: string[];
  // 工作目录任务：一级目录与本次确认的片段一起提交（include_descendants 已废弃，不再发送）。
  folder_id?: string; confirmed_sources?: ConfirmedWorkspaceSource[];
};
export type StepEdit = Pick<TaskStep, "id" | "title" | "description">;
export type RunRequest = { sources: ConfirmedSource[]; step_ids?: string[]; step_edits?: StepEdit[]; model_profile_id?: string; workspace?: boolean };
export type SuggestRequest = { folder_id: string; goal: string };

// 文件变更：Agent 建议的新建/修改/回收操作，用户确认后才应用。
export type FileChange = {
  id: string;
  operation: "create_md" | "modify_md" | "trash";
  document_id: string | null;
  file_name: string;
  reason: string;
  status: "pending" | "applied" | "discarded";
  diff?: { before: string; after: string };
};
export type FileChangesResponse = { items: FileChange[]; batch: { pending: number; applied: number } };
export type ApplyChangesResponse = { applied: FileChange[]; skipped: { id: string; reason: string }[]; duplicate?: boolean };

export function listFileChanges(id: string): Promise<FileChangesResponse> {
  return readJson(`/api/tasks/${encodeURIComponent(id)}/file-changes`);
}

export function applyFileChanges(id: string, body: { idempotency_key: string; change_ids: string[] }): Promise<ApplyChangesResponse> {
  return readJson(`/api/tasks/${encodeURIComponent(id)}/file-changes/apply`, "POST", body);
}

async function readJson<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 204) return undefined as T;
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message ?? "请求失败，请重试。");
  return payload;
}

function postStream(url: string, body: unknown, signal: AbortSignal): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

export async function listTasks(): Promise<Task[]> {
  const page = await readJson<{ items: Task[] }>("/api/tasks");
  return page.items;
}

export function getTask(id: string): Promise<TaskDetail> {
  return readJson(`/api/tasks/${encodeURIComponent(id)}`);
}

export function planStream(body: PlanRequest, signal: AbortSignal): Promise<Response> {
  return postStream("/api/tasks/plan/stream", body, signal);
}

export function runStream(id: string, body: RunRequest, signal: AbortSignal): Promise<Response> {
  return postStream(`/api/tasks/${encodeURIComponent(id)}/run/stream`, body, signal);
}

export async function listRolePresets(): Promise<RolePreset[]> {
  const page = await readJson<{ items: RolePreset[] }>("/api/tasks/role-presets");
  return page.items;
}

export function createRolePreset(body: RolePresetInput): Promise<RolePreset> {
  return readJson("/api/tasks/role-presets", "POST", body);
}

export function updateRolePreset(id: string, body: RolePresetInput): Promise<RolePreset> {
  return readJson(`/api/tasks/role-presets/${encodeURIComponent(id)}`, "PUT", body);
}

export function deleteRolePreset(id: string): Promise<void> {
  return readJson(`/api/tasks/role-presets/${encodeURIComponent(id)}`, "DELETE");
}

export async function listFolders(): Promise<WorkspaceFolder[]> {
  const page = await readJson<{ items: WorkspaceFolder[] }>("/api/document-folders");
  return page.items;
}

export function suggestWorkspace(body: SuggestRequest): Promise<WorkspaceSuggestResponse> {
  return readJson("/api/tasks/workspace/suggest", "POST", body);
}
