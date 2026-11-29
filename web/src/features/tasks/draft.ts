// 跨页草稿：TaskPage 离开页面即卸载，未提交的目标与角色靠 sessionStorage 带回。
export const TASK_DRAFT_KEY = "mini-paw:task-draft";
// 上次使用的 Agent 工作目录：跨会话记忆，新建任务时回填。
export const TASK_FOLDER_KEY = "mini-paw:task-folder";

export type TaskDraft = { goal: string; roleId: string; roleChosen: boolean };
type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

// 无痕/预览环境下没有 sessionStorage：取不到就当作没有草稿。
function safeStorage(): DraftStorage | undefined {
  try {
    return sessionStorage ?? undefined;
  } catch {
    return undefined;
  }
}

export function readTaskDraft(storage: DraftStorage | undefined = safeStorage()): TaskDraft | null {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(TASK_DRAFT_KEY) ?? "null");
    if (!parsed || typeof parsed !== "object") return null;
    const { goal, roleId, roleChosen } = parsed as Record<string, unknown>;
    if (typeof goal !== "string") return null;
    // 旧草稿没有 roleChosen：按非显式还原，卡片仍可推荐角色。
    return { goal, roleId: typeof roleId === "string" ? roleId : "", roleChosen: roleChosen === true };
  } catch {
    return null;
  }
}

export function writeTaskDraft(draft: TaskDraft, storage: DraftStorage | undefined = safeStorage()): void {
  try {
    if (!draft.goal && !draft.roleId) storage?.removeItem(TASK_DRAFT_KEY);
    else storage?.setItem(TASK_DRAFT_KEY, JSON.stringify(draft));
  } catch { /* storage unavailable */ }
}

export function clearTaskDraft(storage: DraftStorage | undefined = safeStorage()): void {
  try {
    storage?.removeItem(TASK_DRAFT_KEY);
  } catch { /* storage unavailable */ }
}

// 启动时合并草稿与工作流卡片目标：卡片目标优先并写回草稿，角色沿用草稿。
export function bootTaskDraft(cardGoal?: string | null, storage: DraftStorage | undefined = safeStorage()): TaskDraft | null {
  const draft = readTaskDraft(storage);
  const goal = cardGoal || draft?.goal || "";
  const roleId = draft?.roleId ?? "";
  const roleChosen = draft?.roleChosen ?? false;
  if (!goal && !roleId) return null;
  if (goal !== draft?.goal) writeTaskDraft({ goal, roleId, roleChosen }, storage);
  return { goal, roleId, roleChosen };
}

function safeLocal(): DraftStorage | undefined {
  try {
    return localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

export function readLastFolder(storage: DraftStorage | undefined = safeLocal()): string {
  try {
    const value = storage?.getItem(TASK_FOLDER_KEY);
    return typeof value === "string" && value ? value : "";
  } catch {
    return "";
  }
}

export function writeLastFolder(folderId: string, storage: DraftStorage | undefined = safeLocal()): void {
  try {
    if (folderId) storage?.setItem(TASK_FOLDER_KEY, folderId);
  } catch { /* storage unavailable */ }
}
