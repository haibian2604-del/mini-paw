import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import type { PlanRequest, RunRequest, Task, TaskDetail, TaskStatus } from "./api";
import type { readTaskEvents } from "./taskStream";

export type TaskDeps = {
  planStream(body: PlanRequest, signal: AbortSignal): Promise<Response>;
  runStream(id: string, body: RunRequest, signal: AbortSignal): Promise<Response>;
  listTasks(): Promise<Task[]>;
  getTask(id: string): Promise<TaskDetail>;
  readEvents: typeof readTaskEvents;
  wait?(ms: number): Promise<void>;
};

export type TaskPhase = "idle" | "planning" | "ready" | "running" | "done";

export type TaskView = {
  tasks: Task[];
  task?: TaskDetail;
  phase: TaskPhase;
  planText: string;
  stepOutputs: Record<number, string>;
  activeStep?: number;
  error?: string;
  busy: boolean;
  // 断开后重读仍看到 running/planning：服务端尚未写完取消，页面应提示刷新。
  stale: boolean;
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

export function createTaskFlow(deps: TaskDeps, notify: () => void) {
  let tasks: Task[] = [];
  let task: TaskDetail | undefined;
  let phase: TaskPhase = "idle";
  let planText = "";
  let stepOutputs: Record<number, string> = {};
  let activeStep: number | undefined;
  let error: string | undefined;
  let stale = false;
  let abort: AbortController | undefined;

  function view(): TaskView {
    return { tasks, task, phase, planText, stepOutputs, activeStep, error, busy: abort !== undefined, stale };
  }

  function reset() {
    planText = "";
    stepOutputs = {};
    activeStep = undefined;
    error = undefined;
    stale = false;
  }

  async function refresh(id?: string) {
    if (id !== undefined) {
      task = await deps.getTask(id);
      phase = phaseOf(task.status);
      // 重读即已不在流中；失败路径也走这里，否则失败步骤会一直标着「执行中」。
      activeStep = undefined;
    }
    tasks = await deps.listTasks();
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

  async function run(sources: ConfirmedSource[], stepIds?: string[]) {
    if (abort || !task || task.status !== "awaiting_confirmation") return;
    const id = task.id;
    // 档案由后端按任务记录回退，历史打开的任务才会沿用规划时的选择。
    const request: RunRequest = { sources };
    if (stepIds) request.step_ids = stepIds;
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
        if (event.type === "started" && stepIds && task) {
          task = { ...task, steps: task.steps.filter(({ id }) => stepIds.includes(id)) };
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

  return { view, load, open, plan, run, stop, reload };
}
