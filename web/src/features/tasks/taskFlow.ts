import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import type { PlanRequest, RunRequest, Task, TaskStatus } from "./api";
import type { readTaskEvents } from "./taskStream";

export type TaskDeps = {
  planStream(body: PlanRequest, signal: AbortSignal): Promise<Response>;
  runStream(id: string, body: RunRequest, signal: AbortSignal): Promise<Response>;
  listTasks(): Promise<Task[]>;
  getTask(id: string): Promise<Task>;
  readEvents: typeof readTaskEvents;
};

export type TaskPhase = "idle" | "planning" | "ready" | "running" | "done";

export type TaskView = {
  tasks: Task[];
  task?: Task;
  phase: TaskPhase;
  planText: string;
  stepOutputs: Record<number, string>;
  activeStep?: number;
  error?: string;
  busy: boolean;
};

function phaseOf(status: TaskStatus): TaskPhase {
  if (status === "awaiting_confirmation") return "ready";
  return status === "completed" ? "done" : status === "running" ? "running" : "idle";
}

async function readStreamError(response: Response, fallback: string) {
  const payload = await response.json().catch(() => null) as
    { error?: { code?: string; message?: string }; task_id?: unknown } | null;
  return { message: payload?.error?.message ?? fallback, payload };
}

export function createTaskFlow(deps: TaskDeps, notify: () => void) {
  let tasks: Task[] = [];
  let task: Task | undefined;
  let phase: TaskPhase = "idle";
  let planText = "";
  let stepOutputs: Record<number, string> = {};
  let activeStep: number | undefined;
  let error: string | undefined;
  let abort: AbortController | undefined;
  // 规划时所选的档案按任务 id 记住，执行时透传；从历史打开的任务不在表中，走默认模型。
  const plannedProfiles = new Map<string, string | undefined>();

  function view(): TaskView {
    return { tasks, task, phase, planText, stepOutputs, activeStep, error, busy: abort !== undefined };
  }

  function reset() {
    planText = "";
    stepOutputs = {};
    activeStep = undefined;
    error = undefined;
  }

  async function refresh(id?: string) {
    if (id !== undefined) {
      task = await deps.getTask(id);
      phase = phaseOf(task.status);
    }
    tasks = await deps.listTasks();
  }

  async function load() {
    tasks = await deps.listTasks();
    notify();
  }

  async function open(id?: string) {
    task = id === undefined ? undefined : await deps.getTask(id);
    phase = task ? phaseOf(task.status) : "idle";
    reset();
    notify();
  }

  async function plan(goal: string, modelProfileId?: string) {
    if (abort || !goal.trim()) return;
    const request: PlanRequest = { request_id: crypto.randomUUID(), goal };
    if (modelProfileId) request.model_profile_id = modelProfileId;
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
      if (id !== undefined) plannedProfiles.set(id, modelProfileId);
      planText = "";
      await refresh(id);
    } catch (err) {
      if (!abort.signal.aborted) error = err instanceof Error ? err.message : "生成计划失败，请重试。";
      phase = "idle";
      await refresh(id);
    } finally {
      abort = undefined;
      notify();
    }
  }

  async function run(sources: ConfirmedSource[]) {
    if (abort || !task || task.status !== "awaiting_confirmation") return;
    const id = task.id;
    const request: RunRequest = { sources };
    const profile = plannedProfiles.get(id);
    if (profile) request.model_profile_id = profile;
    reset();
    phase = "running";
    abort = new AbortController();
    notify();
    try {
      const response = await deps.runStream(id, request, abort.signal);
      if (!response.ok) throw new Error((await readStreamError(response, "无法开始执行，请重试。")).message);
      for await (const event of deps.readEvents(response.body!)) {
        if (event.type === "delta") {
          if (activeStep !== undefined) stepOutputs[activeStep] = (stepOutputs[activeStep] ?? "") + event.text;
          notify();
          continue;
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
      if (!abort.signal.aborted) error = err instanceof Error ? err.message : "任务执行失败，请重试。";
      await refresh(id);
    } finally {
      abort = undefined;
      notify();
    }
  }

  function stop() {
    abort?.abort();
  }

  return { view, load, open, plan, run, stop };
}
