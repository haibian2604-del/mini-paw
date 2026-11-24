import { expect, test, vi } from "vitest";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import type { Task, TaskDetail, TaskStep } from "./api";
import { createTaskFlow, type TaskDeps } from "./taskFlow";
import { readTaskEvents } from "./taskStream";

function step(index: number, overrides: Partial<TaskStep> = {}): TaskStep {
  return {
    id: `st${index}`, step_index: index, title: `步骤${index}`, description: `做法${index}`,
    status: "pending", output: null, ...overrides,
  };
}

function task(id: string, overrides: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id, request_id: `req-${id}`, goal: "整理验收记录", status: "awaiting_confirmation", error_code: null,
    model_id: "test-model", model_profile_id: null, source_names: [], result: null,
    created_at: "2026-01-01T00:00:00Z", started_at: null, finished_at: null,
    steps: [step(1), step(2)], ...overrides,
  };
}

const SOURCE: ConfirmedSource = { source_id: "S1", name: "验收材料.md", text: "片段" };
const enc = new TextEncoder();

function sse(frames: string): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(enc.encode(frames));
      controller.close();
    },
  }), { status: 200 });
}

const httpError = (status: number, code: string, message: string, extra = {}) =>
  new Response(JSON.stringify({ error: { code, message }, ...extra }), { status });

function storeDeps(store: { tasks: TaskDetail[] }, streams: {
  plan?: (body: { request_id: string; goal: string; model_profile_id?: string }, signal: AbortSignal) => Promise<Response>;
  run?: (id: string, body: { sources: ConfirmedSource[]; model_profile_id?: string }, signal: AbortSignal) => Promise<Response>;
} = {}): TaskDeps {
  return {
    listTasks: async () => store.tasks,
    getTask: async (id) => {
      const found = store.tasks.find((item) => item.id === id);
      if (!found) throw new Error("找不到该任务");
      return found;
    },
    planStream: streams.plan ?? (async () => { throw new Error("unexpected planStream"); }),
    runStream: streams.run ?? (async () => { throw new Error("unexpected runStream"); }),
    readEvents: readTaskEvents,
  };
}

function planned(overrides: Partial<TaskDetail> = {}): TaskDetail {
  return task("t1", overrides);
}

// Records every distinct phase and active step seen at each notify, in order.
function timeline(view: () => { phase: string; activeStep?: number }) {
  const phases: string[] = [];
  const steps: number[] = [];
  return {
    notify() {
      const { phase, activeStep } = view();
      if (phases[phases.length - 1] !== phase) phases.push(phase);
      if (activeStep !== undefined && steps[steps.length - 1] !== activeStep) steps.push(activeStep);
    },
    snapshot: () => ({ phases, steps }),
  };
}

test("plan streams the plan text, then shows the saved steps for review", async () => {
  const store = { tasks: [] as TaskDetail[] };
  const deps = storeDeps(store, {
    plan: async (body) => {
      await Promise.resolve();
      store.tasks.push(task("t1", { request_id: body.request_id }));
      return sse(
        'event: started\r\ndata: {"id":"t1"}\r\n\r\n' +
        'event: delta\r\ndata: {"text":"[{\\"title\\":\\"步骤1\\""}\r\n\r\n' +
        'event: completed\r\ndata: {"id":"t1"}\r\n\r\n',
      );
    },
  });
  const seen: string[] = [];
  let flow: ReturnType<typeof createTaskFlow>;
  flow = createTaskFlow(deps, () => { seen.push(`${flow.view().phase}:${flow.view().planText}`); });
  await flow.plan("整理验收记录");
  expect(seen[0]).toBe("planning:");
  expect(seen).toContain('planning:[{"title":"步骤1"');
  expect(seen[seen.length - 1]).toBe("ready:");
  const state = flow.view();
  expect(state.phase).toBe("ready");
  expect(state.busy).toBe(false);
  expect(state.planText).toBe("");
  expect(state.error).toBeUndefined();
  expect(state.task?.status).toBe("awaiting_confirmation");
  expect(state.task?.steps).toHaveLength(2);
  expect(state.tasks.map(({ id }) => id)).toEqual(["t1"]);
});

test("invalid plan keeps the message, returns to idle and lists the failed task", async () => {
  const store = { tasks: [] as TaskDetail[] };
  const deps = storeDeps(store, {
    plan: async (body) => {
      store.tasks.push(task("t1", { request_id: body.request_id, status: "failed", error_code: "plan_invalid", steps: [] }));
      return sse(
        'event: started\r\ndata: {"id":"t1"}\r\n\r\n' +
        'event: error\r\ndata: {"id":"t1","code":"plan_invalid","message":"模型返回的计划格式不正确，请重试。"}\r\n\r\n',
      );
    },
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.plan("整理验收记录");
  const state = flow.view();
  expect(state.error).toBe("模型返回的计划格式不正确，请重试。");
  expect(state.phase).toBe("idle");
  expect(state.busy).toBe(false);
  expect(state.task?.status).toBe("failed");
  expect(state.tasks.map(({ id, status }) => [id, status])).toEqual([["t1", "failed"]]);
});

test("duplicate plan request opens the existing task instead of failing", async () => {
  const store = { tasks: [planned({ status: "completed", result: "结果", steps: [step(1, { status: "completed", output: "输出1" })] })] };
  const deps = storeDeps(store, {
    plan: async () => httpError(409, "request_exists", "该请求已提交过，请勿重复发送。", { task_id: "t1" }),
  });
  deps.getTask = vi.fn(deps.getTask);
  const flow = createTaskFlow(deps, () => {});
  await expect(flow.plan("整理验收记录")).resolves.toBeUndefined();
  expect(deps.getTask).toHaveBeenCalledWith("t1");
  expect(flow.view()).toMatchObject({ phase: "done", busy: false, task: { id: "t1" } });
  expect(flow.view().error).toBeUndefined();
});

test("plan rejected before a task exists shows the message and stays idle", async () => {
  const deps = storeDeps({ tasks: [] }, {
    plan: async () => httpError(503, "model_not_configured", "请配置模型地址、名称和密钥。"),
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.plan("整理验收记录");
  expect(flow.view()).toMatchObject({
    phase: "idle", busy: false, task: undefined, error: "请配置模型地址、名称和密钥。",
  });
});

test("run streams each step, leaves the profile to the task record and ends done", async () => {
  const store = { tasks: [] as TaskDetail[] };
  const runBodies: unknown[] = [];
  const deps = storeDeps(store, {
    plan: async (body) => {
      store.tasks.push(task("t1", { request_id: body.request_id }));
      return sse('event: started\r\ndata: {"id":"t1"}\r\n\r\nevent: completed\r\ndata: {"id":"t1"}\r\n\r\n');
    },
    run: async (id, body) => {
      runBodies.push({ id, body });
      store.tasks[0] = task("t1", {
        status: "completed", result: "输出2", source_names: ["验收材料.md"], started_at: "2026-01-01T00:01:00Z",
        steps: [step(1, { status: "completed", output: "输出1" }), step(2, { status: "completed", output: "输出2" })],
      });
      return sse(
        'event: started\r\ndata: {"id":"t1"}\r\n\r\n' +
        'event: step_started\r\ndata: {"id":"st1","step_index":1}\r\n\r\n' +
        'event: delta\r\ndata: {"text":"输出"}\r\n\r\nevent: delta\r\ndata: {"text":"1"}\r\n\r\n' +
        'event: step_completed\r\ndata: {"id":"st1","step_index":1}\r\n\r\n' +
        'event: step_started\r\ndata: {"id":"st2","step_index":2}\r\n\r\n' +
        'event: delta\r\ndata: {"text":"输出2"}\r\n\r\n' +
        'event: step_completed\r\ndata: {"id":"st2","step_index":2}\r\n\r\n' +
        'event: completed\r\ndata: {"id":"t1"}\r\n\r\n',
      );
    },
  });
  let flow: ReturnType<typeof createTaskFlow>;
  const rec = timeline(() => flow.view());
  flow = createTaskFlow(deps, rec.notify);
  await flow.plan("整理验收记录", "profile-a");
  expect(flow.view().phase).toBe("ready");
  await flow.run([SOURCE]);
  expect(rec.snapshot()).toEqual({ phases: ["planning", "ready", "running", "done"], steps: [1, 2] });
  // 档案由后端按任务记录回退，页面不再自己传，历史打开的任务才不会退回默认模型。
  expect(runBodies).toEqual([{ id: "t1", body: { sources: [SOURCE] } }]);
  const state = flow.view();
  expect(state.phase).toBe("done");
  expect(state.busy).toBe(false);
  expect(state.activeStep).toBeUndefined();
  expect(state.stepOutputs).toEqual({ 1: "输出1", 2: "输出2" });
  expect(state.task?.result).toBe("输出2");
  expect(state.error).toBeUndefined();
});

test("a busy server rejection keeps the task ready and shows the message", async () => {
  const store = { tasks: [planned()] };
  const deps = storeDeps(store, {
    run: async () => httpError(409, "generation_busy", "已有生成正在进行，请稍后重试。"),
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.open("t1");
  await flow.run([SOURCE]);
  expect(flow.view()).toMatchObject({
    phase: "ready", busy: false, error: "已有生成正在进行，请稍后重试。", task: { id: "t1" },
  });
});

test("step failure keeps completed outputs, returns to idle and leaves the task in history", async () => {
  const store = { tasks: [] as TaskDetail[] };
  const requestIds: string[] = [];
  const deps = storeDeps(store, {
    plan: async (body) => {
      requestIds.push(body.request_id);
      const id = `t${requestIds.length}`;
      store.tasks.push(task(id, { request_id: body.request_id }));
      return sse(`event: started\r\ndata: {"id":"${id}"}\r\n\r\nevent: completed\r\ndata: {"id":"${id}"}\r\n\r\n`);
    },
    run: async () => {
      store.tasks[0] = task("t1", {
        status: "failed", error_code: "model_error", started_at: "2026-01-01T00:01:00Z",
        steps: [step(1, { status: "completed", output: "输出1" }), step(2, { status: "failed" })],
      });
      return sse(
        'event: started\r\ndata: {"id":"t1"}\r\n\r\n' +
        'event: step_started\r\ndata: {"id":"st1","step_index":1}\r\n\r\n' +
        'event: delta\r\ndata: {"text":"输出1"}\r\n\r\n' +
        'event: step_completed\r\ndata: {"id":"st1","step_index":1}\r\n\r\n' +
        'event: step_started\r\ndata: {"id":"st2","step_index":2}\r\n\r\n' +
        'event: delta\r\ndata: {"text":"部分"}\r\n\r\n' +
        'event: error\r\ndata: {"id":"t1","code":"model_error","message":"模型调用失败"}\r\n\r\n',
      );
    },
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.plan("整理验收记录");
  await flow.run([SOURCE]);
  const failed = flow.view();
  expect(failed.error).toBe("模型调用失败");
  expect(failed.phase).toBe("idle");
  // 失败后重新读取会清掉活动步骤，否则失败步骤会一直标着「执行中」。
  expect(failed.activeStep).toBeUndefined();
  expect(failed.busy).toBe(false);
  expect(failed.stepOutputs).toEqual({ 1: "输出1", 2: "部分" });
  expect(failed.task?.status).toBe("failed");
  expect(failed.task?.steps[0]?.output).toBe("输出1");
  await flow.plan("换个目标再试");
  expect(requestIds).toHaveLength(2);
  expect(requestIds[1]).not.toBe(requestIds[0]);
  expect(flow.view().tasks.map(({ id }) => id)).toEqual(["t1", "t2"]);
  expect(flow.view().error).toBeUndefined();
});

function streamUntilAbort(signal: AbortSignal, onAbort: () => void): Response {
  return new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(enc.encode(
        'event: started\r\ndata: {"id":"t1"}\r\n\r\n' +
        'event: step_started\r\ndata: {"id":"st1","step_index":1}\r\n\r\n' +
        'event: delta\r\ndata: {"text":"输出1"}\r\n\r\n' +
        'event: step_completed\r\ndata: {"id":"st1","step_index":1}\r\n\r\n' +
        'event: step_started\r\ndata: {"id":"st2","step_index":2}\r\n\r\n' +
        'event: delta\r\ndata: {"text":"部"}\r\n\r\n',
      ));
      const fail = () => {
        onAbort();
        controller.error(signal.reason);
      };
      if (signal.aborted) fail();
      else signal.addEventListener("abort", fail, { once: true });
    },
  }), { status: 200 });
}

test("stop aborts the run, rereads the task and returns to idle once cancelled", async () => {
  const store = { tasks: [planned()] };
  const deps = storeDeps(store, {
    run: (_id, _body, signal) => Promise.resolve(streamUntilAbort(signal, () => {
      store.tasks[0] = task("t1", {
        status: "cancelled", started_at: "2026-01-01T00:01:00Z", finished_at: "2026-01-01T00:02:00Z",
        steps: [step(1, { status: "completed", output: "输出1" }), step(2, { status: "failed" })],
      });
    })),
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.open("t1");
  const running = flow.run([SOURCE]);
  await vi.waitFor(() => expect(flow.view().stepOutputs[2]).toBe("部"));
  expect(flow.view()).toMatchObject({ phase: "running", busy: true, activeStep: 2 });
  flow.stop();
  await running;
  const state = flow.view();
  expect(state.phase).toBe("idle");
  expect(state.busy).toBe(false);
  expect(state.error).toBeUndefined();
  expect(state.task?.status).toBe("cancelled");
  expect(state.task?.steps[0]?.output).toBe("输出1");
  expect(state.stepOutputs).toEqual({ 1: "输出1", 2: "部" });
});

test("run on a task opened from history omits the profile; open() without id clears the task", async () => {
  const store = { tasks: [planned()] };
  const runBodies: unknown[] = [];
  const deps = storeDeps(store, {
    run: async (_id, body) => {
      runBodies.push(body);
      store.tasks[0] = task("t1", {
        status: "completed", result: "输出1",
        steps: [step(1, { status: "completed", output: "输出1" }), step(2, { status: "completed", output: "输出1" })],
      });
      return sse('event: started\r\ndata: {"id":"t1"}\r\n\r\nevent: completed\r\ndata: {"id":"t1"}\r\n\r\n');
    },
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.load();
  expect(flow.view().tasks).toHaveLength(1);
  await flow.open("t1");
  expect(flow.view().phase).toBe("ready");
  await flow.run([SOURCE]);
  expect(runBodies).toEqual([{ sources: [SOURCE] }]);
  expect(flow.view().phase).toBe("done");
  await flow.open();
  expect(flow.view()).toMatchObject({ phase: "idle", task: undefined, stepOutputs: {}, busy: false });
  expect(flow.view().activeStep).toBeUndefined();
});

test("stop rereads once when the server has not written the cancel yet", async () => {
  const store = { tasks: [planned()] };
  const deps = storeDeps(store, {
    run: (_id, _body, signal) => Promise.resolve(streamUntilAbort(signal, () => {
      // 断开瞬间服务端还没写完 cancelled：本次读到 running，下一次读取才收敛。
      store.tasks[0] = task("t1", { status: "running", started_at: "2026-01-01T00:01:00Z" });
    })),
  });
  const original = deps.getTask;
  let seen = 0;
  deps.getTask = async (id) => {
    const found = await original(id);
    if (found.status === "running" && ++seen > 1) {
      store.tasks[0] = task("t1", {
        status: "cancelled", steps: [step(1, { status: "completed", output: "输出1" }), step(2, { status: "failed" })],
      });
      return store.tasks[0];
    }
    return found;
  };
  const waits: number[] = [];
  deps.wait = async (ms) => { waits.push(ms); };
  const flow = createTaskFlow(deps, () => {});
  await flow.open("t1");
  const running = flow.run([SOURCE]);
  await vi.waitFor(() => expect(flow.view().busy).toBe(true));
  flow.stop();
  await running;
  expect(waits).toEqual([300]);
  expect(flow.view()).toMatchObject({ phase: "idle", busy: false, stale: false });
  expect(flow.view().task?.status).toBe("cancelled");
});

test("stop flags a stale view when the cancel never lands, and reload clears it", async () => {
  const store = { tasks: [planned()] };
  const deps = storeDeps(store, {
    run: (_id, _body, signal) => Promise.resolve(streamUntilAbort(signal, () => {
      store.tasks[0] = task("t1", { status: "running", started_at: "2026-01-01T00:01:00Z" });
    })),
  });
  deps.wait = async () => {};
  const flow = createTaskFlow(deps, () => {});
  await flow.open("t1");
  const running = flow.run([SOURCE]);
  await vi.waitFor(() => expect(flow.view().busy).toBe(true));
  flow.stop();
  await running;
  expect(flow.view()).toMatchObject({ phase: "running", busy: false, stale: true });
  expect(flow.view().task?.status).toBe("running");

  store.tasks[0] = task("t1", { status: "cancelled", steps: [step(1, { status: "failed" }), step(2, { status: "pending" })] });
  await flow.reload("t1");
  expect(flow.view()).toMatchObject({ phase: "idle", stale: false });
  expect(flow.view().task?.status).toBe("cancelled");
});
