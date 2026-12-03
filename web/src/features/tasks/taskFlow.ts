import type { ReasoningEffort } from "@/features/assistant/reasoning";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import type { Skill } from "@/features/skills/api";
import type { ApplyChangesResponse, FileChange, FileChangesResponse, PlanRequest, RolePreset, RolePresetInput, RunRequest,
  StepEdit, SuggestRequest, Task, TaskDetail, TaskStatus, WorkspaceFolder, WorkspaceSuggestResponse, WorkspaceSuggestion } from "./api";
import type { readTaskEvents } from "./taskStream";

export type TaskDeps = {
  planStream(body: PlanRequest, signal: AbortSignal): Promise<Response>;
  runStream(id: string, body: RunRequest, signal: AbortSignal): Promise<Response>;
  listTasks(): Promise<Task[]>;
  getTask(id: string): Promise<TaskDetail>;
  listRolePresets(): Promise<RolePreset[]>;
  createRolePreset(body: RolePresetInput): Promise<RolePreset>;
  updateRolePreset(id: string, body: RolePresetInput): Promise<RolePreset>;
  deleteRolePreset(id: string): Promise<void>;
  listSkills(): Promise<Skill[]>;
  getSkill(id: string): Promise<Skill>;
  // 工作目录：目录树与本地推荐。
  listFolders(): Promise<WorkspaceFolder[]>;
  suggestWorkspace(body: SuggestRequest): Promise<WorkspaceSuggestResponse>;
  // 文件变更：完成后加载待确认清单并提交。
  listFileChanges(id: string): Promise<FileChangesResponse>;
  applyFileChanges(id: string, body: { idempotency_key: string; change_ids: string[] }): Promise<ApplyChangesResponse>;
  readEvents: typeof readTaskEvents;
  wait?(ms: number): Promise<void>;
};

export type TaskPhase = "idle" | "planning" | "ready" | "running" | "done";

// 管理弹窗里正在编辑的表单；id 为空表示新建。
export type RoleForm = RolePresetInput & { id?: string };

const ROLE_GONE = "所选角色已删除，请重新选择。";
const SKILL_GONE = "所选 Skill 已不存在，请重新选择。";
// 一级资料库：根目录（未分类）不能作为 Agent 工作目录。
const ROOT_FOLDER_ID = "00000000-0000-4000-8000-0000000000f0";

export type TaskView = {
  tasks: Task[];
  task?: TaskDetail;
  phase: TaskPhase;
  planText: string;
  stepOutputs: Record<number, string>;
  activeStep?: number;
  runningSources?: ConfirmedSource[];
  error?: string;
  busy: boolean;
  // 断开后重读仍看到 running/planning：服务端尚未写完取消，页面应提示刷新。
  stale: boolean;
  roles: RolePreset[];
  rolesError?: string;
  // 本次计划选用的角色；"" = 不使用角色预设。roleChosen 记录用户是否显式选过，工作流卡片据此让步。
  roleId: string;
  roleChosen: boolean;
  roleForm?: RoleForm;
  roleError?: string;
  roleNotice?: string;
  roleSaving: boolean;
  skills: Skill[];
  skillsError?: string;
  // 本次计划选用的 Skill；"" = 不选。
  skillId: string;
  // Agent 工作目录：一级目录列表、所选目录（"" = 不使用目录，走手选资料）与推荐片段。
  folders: WorkspaceFolder[];
  foldersError?: string;
  folderId: string;
  suggestions: WorkspaceSuggestion[];
  suggestTotal: number;
  suggestTruncated: boolean;
  suggestLoading: boolean;
  suggestError?: string;
  // 勾选确认的片段（document_id）；推荐到达时默认全选。
  checked: string[];
  // 勾选片段的展示形态（复用旧来源字段：source_id/name/text）。
  confirmed: ConfirmedSource[];
  // Agent 文件变更：完成后加载待确认清单，勾选确认后提交；幂等键每次任务视图一个，重试复用。
  changes: FileChange[];
  changesBatch: { pending: number; applied: number };
  changesError?: string;
  changeChecked: string[];
  changeSkipped: { id: string; reason: string }[];
  // 提交进行中：面板按钮禁用，防双击双发。
  changeApplying: boolean;
};

// ponytail: 断开时服务端在自己的 finally 里写 cancelled，读得太早会拿到 running；
// 一次 300ms 重读足够覆盖本机单进程的写入延迟，再慢就交给「刷新」。
const SETTLE_RETRY_MS = 300;
const defaultWait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

function phaseOf(status: TaskStatus): TaskPhase {
  if (status === "awaiting_confirmation") return "ready";
  return status === "completed" ? "done" : status === "running" ? "running" : "idle";
}

async function readStreamError(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null) as
    { error?: { code?: string; message?: string }; task_id?: unknown } | null;
  return { message: payload?.error?.message ?? fallback, payload };
}

export type TaskWorkspaceDraft = {
  folderId: string;
  suggestions: WorkspaceSuggestion[];
  suggestTotal: number;
  suggestTruncated: boolean;
  checked: string[];
};
export function createTaskFlow(deps: TaskDeps, notify: () => void, workspaceDraft?: TaskWorkspaceDraft) {
  let tasks: Task[] = [];
  let task: TaskDetail | undefined;
  let phase: TaskPhase = "idle";
  let planText = "";
  let stepOutputs: Record<number, string> = {};
  let activeStep: number | undefined;
  let runningSources: ConfirmedSource[] | undefined;
  let error: string | undefined;
  let stale = false;
  let abort: AbortController | undefined;
  let roles: RolePreset[] = [];
  let rolesError: string | undefined;
  let roleId = "";
  let roleChosen = false;
  let roleForm: RoleForm | undefined;
  let roleError: string | undefined;
  let roleNotice: string | undefined;
  let roleSaving = false;
  let skills: Skill[] = [];
  let skillsError: string | undefined;
  let skillId = "";
  // 跨页交接的 Skill 已经过服务端 getSkill 确认；后到的列表失败不能把它清掉。
  let skillAdopted = false;
  let folders: WorkspaceFolder[] = [];
  let foldersError: string | undefined;
  let folderId = workspaceDraft?.folderId ?? "";
  let suggestions: WorkspaceSuggestion[] = workspaceDraft?.suggestions ?? [];
  let suggestTotal = workspaceDraft?.suggestTotal ?? 0;
  let suggestTruncated = workspaceDraft?.suggestTruncated ?? false;
  let suggestLoading = false;
  let suggestError: string | undefined;
  let checked: string[] = workspaceDraft?.checked ?? [];
  let suggestSeq = 0;
  // 同一目录范围只自动推荐一次；手动推荐后也不再重复触发。
  let autoKey = suggestions.length ? folderId : "";
  let changes: FileChange[] = [];
  let changesBatch = { pending: 0, applied: 0 };
  let changesError: string | undefined;
  let changeChecked: string[] = [];
  let changeSkipped: { id: string; reason: string }[] = [];
  let changeApplying = false;
  let applying: Promise<void> | undefined;
  let idempotencyKey = "";

  function view(): TaskView {
    return {
      tasks, task, phase, planText, stepOutputs, activeStep, runningSources, error, busy: abort !== undefined, stale,
      roles, rolesError, roleId, roleChosen, roleForm, roleError, roleNotice, roleSaving,
      skills, skillsError, skillId,
      folders, foldersError, folderId, suggestions, suggestTotal, suggestTruncated,
      suggestLoading, suggestError, checked,
      changes, changesBatch, changesError, changeChecked, changeSkipped, changeApplying,
      confirmed: suggestions
        .filter((fragment) => checked.includes(fragment.document_id))
        .map(({ source_id, document_name, text }) => ({ source_id, name: document_name, text })),
    };
  }

  function reset() {
    planText = "";
    stepOutputs = {};
    activeStep = undefined;
    error = undefined;
    stale = false;
    changes = [];
    changesBatch = { pending: 0, applied: 0 };
    changesError = undefined;
    changeChecked = [];
    changeSkipped = [];
    changeApplying = false;
    applying = undefined;
    idempotencyKey = "";
  }

  // 完成的工作目录任务读回文件变更清单；历史任务同样可确认。
  function syncChanges(current?: TaskDetail): Promise<void> {
    if (!current?.folder_id || current.status !== "completed") return Promise.resolve();
    return deps.listFileChanges(current.id).then((result) => {
      changes = result.items;
      changesBatch = result.batch;
      changesError = undefined;
      changeChecked = changes.filter((change) => change.status === "pending").map((change) => change.id);
      changeSkipped = [];
    }, (err) => {
      changes = [];
      changesBatch = { pending: 0, applied: 0 };
      changesError = err instanceof Error ? err.message : "无法读取文件变更。";
    }).then(() => notify());
  }

  function toggleChange(id: string) {
    changeChecked = changeChecked.includes(id)
      ? changeChecked.filter((item) => item !== id)
      : [...changeChecked, id];
    notify();
  }

  // 双击防护：提交进行中的第二次调用复用同一 promise，不再发第二个请求。
  function applyChanges(): Promise<void> {
    applying ??= submitChanges().finally(() => { applying = undefined; });
    return applying;
  }

  async function submitChanges() {
    if (abort) return;
    const ids = changeChecked.filter((id) => changes.some((change) => change.id === id && change.status === "pending"));
    if (!task || !ids.length) return;
    // 幂等键每次任务视图生成一次，失败重试复用；服务端按键重放原结果。
    idempotencyKey ||= crypto.randomUUID();
    changeApplying = true;
    notify();
    try {
      const result = await deps.applyFileChanges(task.id, { idempotency_key: idempotencyKey, change_ids: ids });
      const appliedIds = new Set(result.applied.map((change) => change.id));
      changes = changes.map((change) => (appliedIds.has(change.id) ? { ...change, status: "applied" } : change));
      changeSkipped = result.skipped;
      changesBatch = {
        pending: changes.filter((change) => change.status === "pending").length,
        applied: changes.filter((change) => change.status === "applied").length,
      };
      changeChecked = changes.filter((change) => change.status === "pending").map((change) => change.id);
    } catch (err) {
      changesError = err instanceof Error ? err.message : "提交变更失败，请重试。";
    } finally {
      changeApplying = false;
    }
    notify();
  }

  async function refresh(id?: string) {
    if (id !== undefined) {
      task = await deps.getTask(id);
      phase = phaseOf(task.status);
      // 重读即已不在流中；失败路径也走这里，否则失败步骤会一直标着「执行中」。
      activeStep = undefined;
    }
    tasks = await deps.listTasks();
    await syncChanges(task);
  }

  // 中止后的重读：仍在进行态就等一下再读一次，仍不收敛则标记 stale 提示刷新。
  async function rereadSettled(id: string) {
    let current = await deps.getTask(id);
    if (current.status === "planning" || current.status === "running") {
      await (deps.wait ?? defaultWait)(SETTLE_RETRY_MS);
      current = await deps.getTask(id);
    }
    task = current;
    phase = phaseOf(current.status);
    // 终止后不再有「当前步骤」，否则失败步骤会一直标成 aria-current。
    activeStep = undefined;
    stale = current.status === "planning" || current.status === "running";
    // 历史列表里同一条也同步，避免列表显示过期状态。
    tasks = tasks.map((item) => (item.id === current.id ? current : item));
  }

  async function load() {
    tasks = await deps.listTasks();
    notify();
  }

  async function loadRoles() {
    // 读取失败就清空列表：留着过期条目会让用户反复选到已删除的角色。
    try {
      roles = await deps.listRolePresets();
      rolesError = undefined;
    } catch (err) {
      roles = [];
      rolesError = err instanceof Error ? err.message : "无法读取角色预设。";
    }
    // 已选项不在最新列表里就复位，保证 roleId 总是来自 roles。
    if (!roleChosen) roleId = roles.find((role) => role.isDefault)?.id ?? "";
    else if (!roles.some((role) => role.id === roleId)) roleId = "";
    notify();
  }

  function selectRole(id: string, explicit = true) {
    // 生成计划和执行期间锁定角色变更。
    if (abort) return;
    // 工作流卡片的推荐不算用户显式选择，后面的卡片仍可重新推荐。
    if (explicit) roleChosen = true;
    roleId = id;
    notify();
  }

  async function loadSkills() {
    // 读取失败就清空列表并提示；不带 Skill 仍可继续生成计划。
    try {
      skills = await deps.listSkills();
      skillsError = undefined;
      // 列表里没有已选项就复位（含跨页交接后被别的窗口删除）。
      if (!skills.some((skill) => skill.id === skillId)) {
        skillId = "";
        skillAdopted = false;
      }
    } catch (err) {
      skills = [];
      skillsError = err instanceof Error ? err.message : "无法读取 Skill 列表。";
      // 交接的 Skill 已由服务端确认过，失败时保留选中，否则复位避免带过期 ID 提交。
      if (!skillAdopted) skillId = "";
    }
    notify();
  }

  function selectSkill(id: string) {
    // 与角色一致：生成计划和执行期间锁定变更。
    if (abort) return;
    skillId = id;
    skillAdopted = false;
    notify();
  }

  // 跨页交接：按服务端当前记录确认后选中，已删除则提示重选并刷新列表。
  async function adoptSkill(id: string) {
    if (abort || task) return;
    await loadRoles();
    const owner = roles.find((role) => role.skill_ids?.includes(id));
    if (owner) { selectRole(owner.id); error = undefined; }
    else error = "请在管理角色中将此 Skill 绑定到角色后，再选用该角色。";
    notify();
  }

  // —— Agent 工作目录 ——

  function clearSuggestions() {
    suggestions = [];
    suggestTotal = 0;
    suggestTruncated = false;
    suggestError = undefined;
    checked = [];
  }

  // 重新允许一次自动推荐（换目录或打开任务后）。
  function rearmAuto() {
    autoKey = "";
  }

  async function loadFolders() {
    try {
      folders = await deps.listFolders();
      foldersError = undefined;
      // 已选目录被删除（或旧版本记忆的根目录）后回退到不使用目录：工作目录只能是一级文件夹。
      if (folderId && !folders.some(({ id }) => id === folderId && id !== ROOT_FOLDER_ID)) {
        folderId = ""; clearSuggestions(); rearmAuto();
      }
    } catch (err) {
      folders = [];
      foldersError = err instanceof Error ? err.message : "无法读取文件夹。";
    }
    notify();
  }

  function selectFolder(id: string) {
    if (abort || folderId === id) return;
    folderId = id;
    clearSuggestions();
    rearmAuto();
    notify();
  }

  function suggest(goal: string): Promise<void> {
    if (!folderId || !goal.trim()) return Promise.resolve();
    const seq = ++suggestSeq;
    const request = { folder_id: folderId, goal };
    suggestLoading = true;
    suggestError = undefined;
    autoKey = folderId;
    notify();
    return deps.suggestWorkspace(request).then((result) => {
      if (seq !== suggestSeq) return; // 迟到的旧响应直接丢弃
      suggestions = result.fragments;
      suggestTotal = result.total_matched;
      suggestTruncated = result.truncated;
      checked = result.fragments.map((fragment) => fragment.document_id);
    }, (err) => {
      if (seq !== suggestSeq) return;
      clearSuggestions();
      suggestError = err instanceof Error ? err.message : "推荐失败，请重试。";
    }).finally(() => {
      if (seq === suggestSeq) suggestLoading = false;
      notify();
    });
  }

  function autoSuggest(goal: string): Promise<void> {
    if (!folderId || !goal.trim() || autoKey === folderId) return Promise.resolve();
    return suggest(goal);
  }

  function toggleFragment(documentId: string) {
    checked = checked.includes(documentId)
      ? checked.filter((id) => id !== documentId)
      : [...checked, documentId];
    notify();
  }

  function editRole(role?: RolePreset) {
    roleForm = role
      ? { id: role.id, name: role.name, instructions: role.instructions, boundary: role.boundary ?? "", skill_ids: role.skill_ids ?? [], tag: role.tag ?? "", icon: role.icon ?? "", isDefault: role.isDefault ?? false }
      : { name: "", instructions: "", tag: "", icon: "", isDefault: false };
    roleError = undefined;
    roleNotice = undefined;
    notify();
  }

  function setRoleForm(patch: Partial<RoleForm>) {
    if (!roleForm) return;
    roleForm = { ...roleForm, ...patch };
    notify();
  }

  function closeRoleForm() {
    roleForm = undefined;
    roleError = undefined;
    roleNotice = undefined;
    notify();
  }

  async function saveRole() {
    if (!roleForm || roleSaving) return;
    // 弹窗在保存途中被关掉会清空 roleForm：先拍快照，保存结果不依赖表单是否还开着。
    const draft = roleForm;
    const name = draft.name.trim();
    const instructions = draft.instructions.trim();
    if (!name || !instructions) { roleError = "名称和指令都必填。"; notify(); return; }
    roleSaving = true;
    roleError = undefined;
    notify();
    try {
      const input = { name, instructions, ...(draft.boundary !== undefined && { boundary: draft.boundary }), ...(draft.skill_ids !== undefined && { skill_ids: draft.skill_ids }), ...(draft.tag?.trim() && { tag: draft.tag.trim() }), ...(draft.icon?.trim() && { icon: draft.icon.trim() }), ...(draft.isDefault && { isDefault: true }) };
      if (draft.id) Object.assign(input, { tag: draft.tag?.trim() ?? "", icon: draft.icon?.trim() ?? "", isDefault: draft.isDefault ?? false });
      const saved = draft.id ? await deps.updateRolePreset(draft.id, input) : await deps.createRolePreset(input);
      if (saved.isDefault) roles = roles.map((role) => ({ ...role, isDefault: false }));
      roles = draft.id ? roles.map((role) => (role.id === saved.id ? saved : role)) : [saved, ...roles];
      // 新建后选中该角色；编辑不改变已选项。
      if (!draft.id) { roleChosen = true; roleId = saved.id; }
      roleNotice = `已保存角色「${saved.name}」。`;
      roleForm = undefined;
    } catch (err) {
      // 失败时保留已填写的内容，只提示服务端消息。
      roleError = err instanceof Error ? err.message : "保存失败，请重试。";
    } finally {
      roleSaving = false;
      notify();
    }
  }

  async function deleteRole(id: string) {
    roleError = undefined;
    roleNotice = undefined;
    // 请求在途中就锁住按钮（确认框按 roleSaving 禁用），双击「删除」不会发出第二个请求。
    roleSaving = true;
    notify();
    try {
      await deps.deleteRolePreset(id);
      const removed = roles.find((role) => role.id === id);
      roles = roles.filter((role) => role.id !== id);
      if (roleId === id) roleId = "";
      roleNotice = `已删除角色「${removed?.name}」。`;
    } catch (err) {
      roleError = err instanceof Error ? err.message : "删除失败，请重试。";
    } finally {
      roleSaving = false;
      notify();
    }
  }

  async function open(id?: string) {
    task = id === undefined ? undefined : await deps.getTask(id);
    phase = task ? phaseOf(task.status) : "idle";
    reset();
    roleChosen = false;
    roleId = task ? "" : roles.find((role) => role.isDefault)?.id ?? "";
    // 新任务默认不选 Skill；待执行任务沿用快照，更换需重新生成计划。
    skillId = "";
    skillAdopted = false;
    // 工作目录保留（上次选择仍在），但片段必须重新确认。
    clearSuggestions();
    rearmAuto();
    await syncChanges(task);
    notify();
  }

  async function plan(goal: string, modelProfileId?: string, effort: ReasoningEffort = "default",
                      workspace?: { folderId: string }, selectedSkillIds?: string[]) {
    if (abort || !goal.trim()) return;
    const request: PlanRequest = { request_id: crypto.randomUUID(), goal };
    if (modelProfileId) request.model_profile_id = modelProfileId;
    if (effort !== "default") request.reasoning_effort = effort;
    if (roleId) request.role_preset_id = roleId;
    if (selectedSkillIds !== undefined) request.skill_ids = selectedSkillIds;
    if (workspace) {
      // 工作目录任务：一级目录与勾选确认的片段一起提交；服务端会重新复核指纹。
      request.folder_id = workspace.folderId;
      request.confirmed_sources = suggestions
        .filter((fragment) => checked.includes(fragment.document_id))
        .map(({ source_id, document_id, fingerprint, text }) => ({ source_id, document_id, fingerprint, text }));
    }
    // Skill 只在计划阶段提交，执行按任务快照。

    task = undefined;
    reset();
    phase = "planning";
    abort = new AbortController();
    notify();
    let id: string | undefined;
    try {
      const response = await deps.planStream(request, abort.signal);
      if (!response.ok) {
        const { message, payload } = await readStreamError(response, "生成计划失败，请重试。");
        if (response.status === 409 && payload?.error?.code === "request_exists" && typeof payload.task_id === "string") {
          await open(payload.task_id);
          return;
        }
        if (response.status === 404 && payload?.error?.code === "role_preset_not_found") {
          // 角色已被其他页面删除：复位选择并刷新列表，由用户重新提交；不创建任务。
          roleId = "";
          phase = "idle";
          error = ROLE_GONE;
          await loadRoles();
          return;
        }
        if (response.status === 404 && payload?.error?.code === "skill_not_found") {
          // Skill 已被其他页面删除：复位选择、刷新列表并提示重选；不创建任务。
          skillId = "";
          phase = "idle";
          error = SKILL_GONE;
          await loadSkills();
          return;
        }
        if (response.status === 409 && payload?.error?.code === "workspace_stale") {
          // 片段已失效：清掉推荐让用户重新确认；重新推荐后可再次生成计划。
          phase = "idle";
          error = message;
          clearSuggestions();
          return;
        }
        throw new Error(message);
      }
      for await (const event of deps.readEvents(response.body!)) {
        if (event.type === "delta") {
          planText += event.text;
          notify();
          continue;
        }
        id = event.id;
        if (event.type === "error") error = event.message;
      }
      planText = "";
      await refresh(id);
    } catch (err) {
      const aborted = abort.signal.aborted;
      if (!aborted) error = err instanceof Error ? err.message : "生成计划失败，请重试。";
      phase = "idle";
      if (aborted && id !== undefined) await rereadSettled(id);
      else await refresh(id);
    } finally {
      abort = undefined;
      notify();
    }
  }

  async function run(sources: ConfirmedSource[], stepIds?: string[], edits?: StepEdit[], workspace = false) {
    if (abort || !task || task.status !== "awaiting_confirmation") return;
    const id = task.id;
    // 档案由后端按任务记录回退，历史打开的任务才会沿用规划时的选择。
    const request: RunRequest = { sources };
    if (stepIds) request.step_ids = stepIds;
    if (edits?.length) request.step_edits = edits;
    // 工作目录任务：执行以服务端复核后的任务快照为准，名称允许与目录内其他资料重复。
    if (workspace) request.workspace = true;
    reset();
    phase = "running";
    abort = new AbortController();
    notify();
    try {
      const response = await deps.runStream(id, request, abort.signal);
      if (!response.ok) throw new Error((await readStreamError(response, "无法开始执行，请重试。")).message);
      // The server records the run and its sources before returning the stream.
      runningSources = request.sources;
      notify();
      for await (const event of deps.readEvents(response.body!)) {
        if (event.type === "delta") {
          if (activeStep !== undefined) stepOutputs[activeStep] = (stepOutputs[activeStep] ?? "") + event.text;
          notify();
          continue;
        }
        if (event.type === "started" && stepIds && task) {
          task = { ...task, steps: task.steps.filter(({ id }) => stepIds.includes(id)).map((step) => ({ ...step, ...edits?.find(({ id }) => id === step.id) })) };
        }
        if (event.type === "step_started") activeStep = event.step_index;
        if (event.type === "step_completed" && task) {
          // 服务端在发出该事件前已落库，这里同步镜像，避免流式期间显示过期的步骤状态。
          task = { ...task, steps: task.steps.map((step) => step.step_index === event.step_index
            ? { ...step, status: "completed", output: stepOutputs[event.step_index] ?? "" }
            : step) };
        }
        if (event.type === "completed") activeStep = undefined;
        if (event.type === "error") error = event.message;
        notify();
      }
      await refresh(id);
    } catch (err) {
      const aborted = abort.signal.aborted;
      if (!aborted) error = err instanceof Error ? err.message : "任务执行失败，请重试。";
      if (aborted) await rereadSettled(id);
      else await refresh(id);
    } finally {
      runningSources = undefined;
      abort = undefined;
      notify();
    }
  }

  function stop() {
    abort?.abort();
  }

  // 强制重读：用于「刷新」按钮和断开后仍看到 running 的情形。
  async function reload(id: string) {
    stale = false;
    task = await deps.getTask(id);
    phase = phaseOf(task.status);
    notify();
  }

  return {
    view, load, open, plan, run, stop, reload,
    loadRoles, selectRole, editRole, setRoleForm, closeRoleForm, saveRole, deleteRole,
    loadSkills, selectSkill, adoptSkill,
    loadFolders, selectFolder, suggest, autoSuggest, toggleFragment,
    toggleChange, applyChanges,
  };
}
