import { expect, test, vi } from "vitest";
import { recommendedRole } from "@/features/assistant/Workflows";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import { TASK_SKILL_KEY, takePendingSkill } from "@/features/skills/api";
import type { Skill } from "@/features/skills/api";
import type { FileChange, PlanRequest, RolePreset, RolePresetInput, SuggestRequest, Task, TaskDetail, TaskStep,
  WorkspaceFolder, WorkspaceSuggestion, WorkspaceSuggestResponse } from "./api";
import { bootTaskDraft, writeTaskDraft } from "./draft";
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
    model_id: "test-model", model_profile_id: null, source_names: [], result: null, role_name: null,
    skill_name: null, skill_snapshot: null,
    created_at: "2026-01-01T00:00:00Z", started_at: null, finished_at: null,
    steps: [step(1), step(2)], ...overrides,
  };
}

const AT = "2026-01-01T00:00:00Z";
function role(id: string, name = `角色${id}`, instructions = `指令${id}`): RolePreset {
  return { id, name, instructions, created_at: AT, updated_at: AT };
}

type RoleDeps = Pick<TaskDeps, "listRolePresets" | "createRolePreset" | "updateRolePreset" | "deleteRolePreset">;

// 角色预设接口的内存实现：新建的排在最前，与接口的返回顺序一致。
function roleStore(initial: RolePreset[] = []): RoleDeps {
  let next = initial.length;
  const roles = [...initial];
  return {
    listRolePresets: vi.fn(async () => [...roles]),
    createRolePreset: vi.fn(async (body: RolePresetInput) => {
      const saved = role(`r${++next}`, body.name, body.instructions);
      roles.unshift(saved);
      return saved;
    }),
    updateRolePreset: vi.fn(async (id: string, body: RolePresetInput) => ({ ...roles.find((item) => item.id === id)!, ...body })),
    deleteRolePreset: vi.fn(async (id: string) => { roles.splice(roles.findIndex((item) => item.id === id), 1); }),
  };
}

function skill(id: string, name = `Skill${id}`, body = `# ${name}\n\n做法`): Skill {
  return { id, name, description: `${name}的用途`, body, created_at: AT, updated_at: AT };
}

// Skill 接口的内存实现；测试可以直接改 items 模拟另一窗口的修改。
function skillStore(initial: Skill[] = []) {
  const items = [...initial];
  return {
    items,
    listSkills: vi.fn(async () => [...items]),
    getSkill: vi.fn(async (id: string) => {
      const found = items.find((item) => item.id === id);
      if (!found) throw new Error("找不到该 Skill");
      return found;
    }),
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

const unexpectedRoleCall = async (): Promise<never> => { throw new Error("unexpected role preset call"); };
const unexpectedSkillCall = async (): Promise<never> => { throw new Error("unexpected skill call"); };

function storeDeps(store: { tasks: TaskDetail[] }, streams: {
  plan?: (body: { request_id: string; goal: string; model_profile_id?: string; role_preset_id?: string; skill_id?: string }, signal: AbortSignal) => Promise<Response>;
  run?: (id: string, body: { sources: ConfirmedSource[]; model_profile_id?: string }, signal: AbortSignal) => Promise<Response>;
} = {}, roleDeps: Partial<RoleDeps> = {}, skillDeps: Partial<Pick<TaskDeps, "listSkills" | "getSkill">> = {},
  workspaceDeps: Partial<Pick<TaskDeps, "listFolders" | "suggestWorkspace">> = {},
  changesDeps: Partial<Pick<TaskDeps, "listFileChanges" | "applyFileChanges">> = {},
): TaskDeps {
  return {
    listRolePresets: unexpectedRoleCall, createRolePreset: unexpectedRoleCall,
    updateRolePreset: unexpectedRoleCall, deleteRolePreset: unexpectedRoleCall,
    ...roleDeps,
    listSkills: unexpectedSkillCall, getSkill: unexpectedSkillCall,
    ...skillDeps,
    listFolders: async () => [],
    suggestWorkspace: async () => { throw new Error("unexpected suggestWorkspace"); },
    ...workspaceDeps,
    listFileChanges: async () => { throw new Error("unexpected listFileChanges"); },
    applyFileChanges: async () => { throw new Error("unexpected applyFileChanges"); },
    ...changesDeps,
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
    runningSources: undefined,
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

test("the selected role rides only on the plan request; the default and run carry none", async () => {
  const store = { tasks: [] as TaskDetail[] };
  const planBodies: unknown[] = [];
  const runBodies: unknown[] = [];
  const deps = storeDeps(store, {
    plan: async (body) => {
      planBodies.push(body);
      const id = `t${planBodies.length}`;
      store.tasks.push(task(id, { request_id: body.request_id }));
      return sse(`event: started\r\ndata: {"id":"${id}"}\r\n\r\nevent: completed\r\ndata: {"id":"${id}"}\r\n\r\n`);
    },
    run: async (_id, body) => {
      runBodies.push(body);
      store.tasks[1] = task("t2", { status: "completed", result: "输出", steps: [step(1, { status: "completed", output: "输出" })] });
      return sse('event: started\r\ndata: {"id":"t2"}\r\n\r\nevent: completed\r\ndata: {"id":"t2"}\r\n\r\n');
    },
  }, roleStore([role("r1", "求职顾问")]));
  const flow = createTaskFlow(deps, () => {});
  await flow.loadRoles();
  expect(flow.view()).toMatchObject({ roles: [{ id: "r1", name: "求职顾问" }], roleId: "", rolesError: undefined });
  // 默认「不使用角色预设」：请求体里根本没有这个键，而不是空值。
  await flow.plan("整理验收记录");
  expect(planBodies[0]).toEqual({ request_id: expect.any(String), goal: "整理验收记录" });
  flow.selectRole("r1");
  await flow.plan("换个目标");
  expect(planBodies[1]).toEqual({ request_id: expect.any(String), goal: "换个目标", role_preset_id: "r1" });
  await flow.run([SOURCE]);
  // 执行读取服务端保存的快照，页面不再传角色。
  expect(runBodies).toEqual([{ sources: [SOURCE] }]);
});

test("a deleted selection resets to the default, reloads roles and shows the message without a task", async () => {
  const store = { tasks: [] as TaskDetail[] };
  const roles = roleStore([role("r1", "求职顾问")]);
  const deps = storeDeps(store, {
    plan: async () => {
      await roles.deleteRolePreset("r1"); // 另一个窗口已删除该角色
      return httpError(404, "role_preset_not_found", "所选角色预设已不存在，请重新选择。");
    },
  }, roles);
  deps.getTask = vi.fn(deps.getTask);
  const flow = createTaskFlow(deps, () => {});
  await flow.loadRoles();
  flow.selectRole("r1");
  await flow.plan("整理验收记录");
  expect(flow.view()).toMatchObject({
    phase: "idle", busy: false, task: undefined, tasks: [], roleId: "", roles: [], error: "所选角色已删除，请重新选择。",
  });
  expect(roles.listRolePresets).toHaveBeenCalledTimes(2);
  expect(deps.getTask).not.toHaveBeenCalled();
});

test("an unrelated rejection keeps the selection and shows the server message", async () => {
  const roles = roleStore([role("r1")]);
  const deps = storeDeps({ tasks: [] }, {
    plan: async () => httpError(404, "other", "找不到该任务"),
  }, roles);
  const flow = createTaskFlow(deps, () => {});
  await flow.loadRoles();
  flow.selectRole("r1");
  await flow.plan("整理验收记录");
  expect(flow.view()).toMatchObject({ phase: "idle", roleId: "r1", error: "找不到该任务", rolesError: undefined });
  expect(roles.listRolePresets).toHaveBeenCalledTimes(1);
});

test("open() without id resets the role; selectRole is locked while a plan or run is in flight", async () => {
  const store = { tasks: [] as TaskDetail[] };
  let release!: () => void;
  const deps = storeDeps(store, {
    plan: () => new Promise((resolve) => {
      release = () => {
        store.tasks.push(task("t1"));
        resolve(sse('event: started\r\ndata: {"id":"t1"}\r\n\r\nevent: completed\r\ndata: {"id":"t1"}\r\n\r\n'));
      };
    }),
  }, roleStore([role("r1"), role("r2")]));
  const flow = createTaskFlow(deps, () => {});
  await flow.loadRoles();
  flow.selectRole("r1");
  // 新建任务、放弃和「重新发起」都经由 open() 回到表单：角色回到「不使用角色预设」。
  await flow.open();
  expect(flow.view().roleId).toBe("");
  flow.selectRole("r1");
  const planning = flow.plan("整理验收记录");
  expect(flow.view().busy).toBe(true);
  flow.selectRole("r2");
  expect(flow.view().roleId).toBe("r1");
  release();
  await planning;
  expect(flow.view().phase).toBe("ready");
});

test("a failed role list load reports rolesError and the default plan still works", async () => {
  const planBodies: unknown[] = [];
  const store = { tasks: [] as TaskDetail[] };
  const deps = storeDeps(store, {
    plan: async (body) => {
      planBodies.push(body);
      store.tasks.push(task("t1", { request_id: body.request_id }));
      return sse('event: started\r\ndata: {"id":"t1"}\r\n\r\nevent: completed\r\ndata: {"id":"t1"}\r\n\r\n');
    },
  }, {
    listRolePresets: vi.fn()
      .mockResolvedValueOnce([role("r1", "求职顾问")])
      .mockRejectedValueOnce(new Error("连接失败")),
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.loadRoles();
  flow.selectRole("r1");
  await flow.loadRoles();
  // 读取失败时清空旧列表，已选项随之复位，避免继续选到已删除的角色。
  expect(flow.view()).toMatchObject({ roles: [], roleId: "", rolesError: "连接失败" });
  await flow.plan("整理验收记录");
  expect(planBodies).toEqual([{ request_id: expect.any(String), goal: "整理验收记录" }]);
  expect(flow.view().phase).toBe("ready");
});

test("create selects the new role, edit keeps the selection, deleting the selected role returns to the default", async () => {
  const roles = roleStore([role("r1", "求职顾问"), role("r2", "验收编辑")]);
  const flow = createTaskFlow(storeDeps({ tasks: [] }, {}, roles), () => {});
  await flow.loadRoles();
  flow.editRole();
  flow.setRoleForm({ name: " 选购顾问 ", instructions: " 对比参数 " });
  await flow.saveRole();
  expect(roles.createRolePreset).toHaveBeenCalledWith({ name: "选购顾问", instructions: "对比参数" });
  expect(flow.view()).toMatchObject({ roleId: "r3", roleForm: undefined, roleError: undefined, roleNotice: "已保存角色「选购顾问」。" });
  expect(flow.view().roles.map(({ name }) => name)).toEqual(["选购顾问", "求职顾问", "验收编辑"]);
  // 编辑的是未选中的角色：编辑保留选中项，而不是改为刚保存的那一个。
  flow.selectRole("r3");
  flow.editRole(flow.view().roles[1]);
  flow.setRoleForm({ name: "求职导师" });
  await flow.saveRole();
  expect(flow.view().roleId).toBe("r3");
  expect(flow.view().roles.map(({ name }) => name)).toEqual(["选购顾问", "求职导师", "验收编辑"]);
  await flow.deleteRole("r1");
  expect(flow.view().roleId).toBe("r3");
  await flow.deleteRole("r3");
  expect(flow.view()).toMatchObject({ roleId: "", roleNotice: "已删除角色「选购顾问」。" });
  expect(flow.view().roles.map(({ name }) => name)).toEqual(["验收编辑"]);
});

test("a delete in flight sets roleSaving until the request settles", async () => {
  let release!: () => void;
  const deleteRolePreset = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
  const flow = createTaskFlow(storeDeps({ tasks: [] }, {}, {
    listRolePresets: vi.fn(async () => [role("r1", "求职顾问")]), deleteRolePreset,
  }), () => {});
  await flow.loadRoles();
  const deleting = flow.deleteRole("r1");
  // 确认框的「删除」靠 roleSaving 禁用：请求在途中时它必须已经是 true，双击才不会发出第二个 DELETE。
  expect(flow.view().roleSaving).toBe(true);
  release();
  await deleting;
  expect(flow.view()).toMatchObject({ roleSaving: false, roles: [], roleError: undefined, roleNotice: "已删除角色「求职顾问」。" });
  // 失败也要解锁，否则整个角色面板会一直禁用。
  deleteRolePreset.mockRejectedValueOnce(new Error("找不到该角色预设"));
  await flow.deleteRole("r1");
  expect(flow.view()).toMatchObject({ roleSaving: false, roleError: "找不到该角色预设" });
});

test("closing the form while a save is pending still keeps the saved role", async () => {
  let release!: () => void;
  const createRolePreset = vi.fn(() => new Promise<RolePreset>((resolve) => {
    release = () => resolve(role("r2", "选购顾问", "对比参数"));
  }));
  const flow = createTaskFlow(storeDeps({ tasks: [] }, {}, {
    listRolePresets: vi.fn(async () => [role("r1", "求职顾问")]), createRolePreset,
  }), () => {});
  await flow.loadRoles();
  flow.editRole();
  flow.setRoleForm({ name: "选购顾问", instructions: "对比参数" });
  const saving = flow.saveRole();
  expect(flow.view().roleSaving).toBe(true);
  // Esc / 点击遮罩 / 右上角 X：弹窗一关就 closeRoleForm()，而此时请求还在途中。
  flow.closeRoleForm();
  expect(flow.view().roleForm).toBeUndefined();
  release();
  await saving;
  expect(flow.view().roles.map(({ id }) => id)).toEqual(["r2", "r1"]);
  expect(flow.view().roleId).toBe("r2");
  expect(flow.view().roleError).toBeUndefined();
  expect(flow.view().roleSaving).toBe(false);
  // 保存成功的提示留在列表里；下次关闭弹窗时清掉，不会在重新打开后残留。
  expect(flow.view().roleNotice).toBe("已保存角色「选购顾问」。");
  flow.closeRoleForm();
  expect(flow.view().roleNotice).toBeUndefined();
});

test("a failed save keeps the form values and shows the server message; blank fields never reach the API", async () => {
  const roles = roleStore([role("r1", "求职顾问")]);
  vi.mocked(roles.createRolePreset).mockRejectedValueOnce(new Error("角色名称已存在。"));
  const flow = createTaskFlow(storeDeps({ tasks: [] }, {}, roles), () => {});
  await flow.loadRoles();
  flow.editRole();
  flow.setRoleForm({ name: "求职顾问", instructions: "比对岗位与简历" });
  await flow.saveRole();
  expect(flow.view()).toMatchObject({
    roleForm: { name: "求职顾问", instructions: "比对岗位与简历" }, roleError: "角色名称已存在。", roleSaving: false, roleId: "",
  });
  flow.editRole();
  flow.setRoleForm({ name: "  ", instructions: "比对" });
  await flow.saveRole();
  expect(flow.view().roleError).toBe("名称和指令都必填。");
  expect(roles.createRolePreset).toHaveBeenCalledTimes(1);
  flow.closeRoleForm();
  expect(flow.view()).toMatchObject({ roleForm: undefined, roleError: undefined });
});

test("Agent applies the default to a new task and respects an explicit clear", async () => {
  const deps = storeDeps({ tasks: [] }, {}, roleStore([{ ...role("r1"), isDefault: true }]));
  const flow = createTaskFlow(deps, () => {});
  await flow.loadRoles();
  expect(flow.view().roleId).toBe("r1");
  flow.selectRole("");
  await flow.loadRoles();
  expect(flow.view().roleId).toBe("");
  await flow.open();
  expect(flow.view().roleId).toBe("r1");
});

test("the selected skill rides only on the plan request, together with the role", async () => {
  const store = { tasks: [] as TaskDetail[] };
  const planBodies: unknown[] = [];
  const runBodies: unknown[] = [];
  const deps = storeDeps(store, {
    plan: async (body) => {
      planBodies.push(body);
      const id = `t${planBodies.length}`;
      store.tasks.push(task(id, { request_id: body.request_id, skill_name: "简历与 JD 对照", skill_snapshot: { name: "简历与 JD 对照", description: "对照岗位要求", body: "# 简历与 JD 对照\n\n逐条比对。" } }));
      return sse(`event: started\r\ndata: {"id":"${id}"}\r\n\r\nevent: completed\r\ndata: {"id":"${id}"}\r\n\r\n`);
    },
    run: async (_id, body) => {
      runBodies.push(body);
      store.tasks[1] = task("t2", {
        status: "completed", result: "输出", skill_name: "简历与 JD 对照", skill_snapshot: { name: "简历与 JD 对照", description: "对照岗位要求", body: "# 简历与 JD 对照\n\n逐条比对。" },
        steps: [step(1, { status: "completed", output: "输出" })],
      });
      return sse('event: started\r\ndata: {"id":"t2"}\r\n\r\nevent: completed\r\ndata: {"id":"t2"}\r\n\r\n');
    },
  }, roleStore([role("r1", "求职顾问")]), skillStore([skill("k1", "简历与 JD 对照")]));
  const flow = createTaskFlow(deps, () => {});
  await flow.loadRoles();
  await flow.loadSkills();
  expect(flow.view()).toMatchObject({ skills: [{ id: "k1" }], skillId: "", skillsError: undefined });
  // 不选 Skill：请求体里没有这个键。
  await flow.plan("整理验收记录");
  expect(planBodies[0]).toEqual({ request_id: expect.any(String), goal: "整理验收记录" });
  flow.selectSkill("k1");
  flow.selectRole("r1");
  await flow.plan("比对岗位与简历");
  expect(planBodies[1]).toEqual({ request_id: expect.any(String), goal: "比对岗位与简历", role_preset_id: "r1" });
  await flow.run([SOURCE]);
  // 执行读任务快照，页面不再传 skill_id。
  expect(runBodies).toEqual([{ sources: [SOURCE] }]);
  expect(flow.view().task?.skill_snapshot?.body).toContain("逐条比对");
});

test("a deleted skill resets the selection, reloads the list and creates no task", async () => {
  const store = { tasks: [] as TaskDetail[] };
  const skills = skillStore([skill("k1", "简历与 JD 对照")]);
  const deps = storeDeps(store, {
    plan: async () => {
      skills.items.splice(0); // 另一个窗口已删除该 Skill
      return httpError(404, "skill_not_found", "所选 Skill 已不存在，请重新选择。");
    },
  }, {}, skills);
  deps.getTask = vi.fn(deps.getTask);
  const flow = createTaskFlow(deps, () => {});
  await flow.loadSkills();
  flow.selectSkill("k1");
  await flow.plan("整理验收记录");
  expect(flow.view()).toMatchObject({
    phase: "idle", busy: false, task: undefined, tasks: [], skillId: "", skills: [], error: "所选 Skill 已不存在，请重新选择。",
  });
  expect(skills.listSkills).toHaveBeenCalledTimes(2);
  expect(deps.getTask).not.toHaveBeenCalled();
});

test("a failed skill list still plans without a skill", async () => {
  const planBodies: unknown[] = [];
  const store = { tasks: [] as TaskDetail[] };
  const deps = storeDeps(store, {
    plan: async (body) => {
      planBodies.push(body);
      store.tasks.push(task("t1", { request_id: body.request_id }));
      return sse('event: started\r\ndata: {"id":"t1"}\r\n\r\nevent: completed\r\ndata: {"id":"t1"}\r\n\r\n');
    },
  }, {}, {
    listSkills: vi.fn()
      .mockResolvedValueOnce([skill("k1", "简历与 JD 对照")])
      .mockRejectedValueOnce(new Error("连接失败")),
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.loadSkills();
  flow.selectSkill("k1");
  await flow.loadSkills();
  expect(flow.view()).toMatchObject({ skills: [], skillId: "", skillsError: "连接失败" });
  await flow.plan("整理验收记录");
  expect(planBodies).toEqual([{ request_id: expect.any(String), goal: "整理验收记录" }]);
  expect(flow.view().phase).toBe("ready");
});

test("adopting a Skill selects its owner role and prompts when none is configured", async () => {
  const flow = createTaskFlow(storeDeps({ tasks: [] }, {}, roleStore([
    { ...role("r1"), skill_ids: ["k1"] },
  ])), () => {});
  await flow.adoptSkill("k1");
  expect(flow.view().roleId).toBe("r1");
  await flow.adoptSkill("gone");
  expect(flow.view().error).toContain("绑定到角色");
});

test("open() resets the skill and selectSkill is ignored while planning", async () => {
  const store = { tasks: [] as TaskDetail[] };
  let release!: () => void;
  const deps = storeDeps(store, {
    plan: () => new Promise((resolve) => {
      release = () => {
        store.tasks.push(task("t1"));
        resolve(sse('event: started\r\ndata: {"id":"t1"}\r\n\r\nevent: completed\r\ndata: {"id":"t1"}\r\n\r\n'));
      };
    }),
  }, {}, skillStore([skill("k1", "A"), skill("k2", "B")]));
  const flow = createTaskFlow(deps, () => {});
  await flow.loadSkills();
  flow.selectSkill("k1");
  // 新建任务、放弃和「重新发起」都经由 open() 回到表单：Skill 回到未选择。
  await flow.open();
  expect(flow.view().skillId).toBe("");
  flow.selectSkill("k1");
  const planning = flow.plan("整理验收记录");
  expect(flow.view().busy).toBe(true);
  flow.selectSkill("k2");
  expect(flow.view().skillId).toBe("k1");
  release();
  await planning;
  expect(flow.view().phase).toBe("ready");
});

test("a workflow-card handoff id is consumed once and selects that skill for the next plan", async () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => { values.delete(key); },
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  writeTaskDraft({ goal: "整理验收记录", roleId: "", roleChosen: false }, storage);
  // Skill 详情页的「在 Agent 中使用」只写待选 ID（bringSkillToTask），目标仍走草稿。
  storage.setItem(TASK_SKILL_KEY, "k1");
  // TaskPage 启动时消费待选 ID：读一次就删除，刷新页面不会再次选中。
  const pending = takePendingSkill(storage);
  expect(pending).toBe("k1");
  expect(values.has(TASK_SKILL_KEY)).toBe(false);

  const store = { tasks: [] as TaskDetail[] };
  const planBodies: { role_preset_id?: string }[] = [];
  const flow = createTaskFlow(storeDeps(store, {
    plan: async (body) => {
      planBodies.push(body);
      store.tasks.push(task("t1", { request_id: body.request_id, skill_name: "验收" }));
      return sse('event: started\r\ndata: {"id":"t1"}\r\n\r\nevent: completed\r\ndata: {"id":"t1"}\r\n\r\n');
    },
  }, roleStore([{ ...role("r1"), skill_ids: ["k1"] }]), skillStore([skill("k1", "验收")])), () => {});
  await flow.adoptSkill(pending!);
  expect(flow.view().roleId).toBe("r1");
  await flow.plan("整理验收记录");
  expect(planBodies[0]?.role_preset_id).toBe("r1");
});

test("a card recommendation never counts as an explicit role choice, so the next card still recommends", async () => {
  const roles = roleStore([
    { ...role("r1", "文档验收员"), tag: "文档验收" },
    { ...role("r2", "架构分析师"), tag: "架构分析" },
  ]);
  const flow = createTaskFlow(storeDeps({ tasks: [] }, {}, roles), () => {});
  await flow.loadRoles();
  // 与 TaskPage 的卡片处理一致：卡片推荐不算用户显式选择。
  const card = (roleTag: string) => {
    const recommended = recommendedRole(flow.view().roles, roleTag, flow.view().roleChosen);
    if (recommended) flow.selectRole(recommended, false);
  };
  card("文档验收");
  expect(flow.view()).toMatchObject({ roleId: "r1", roleChosen: false });
  card("架构分析");
  expect(flow.view().roleId).toBe("r2");
  // 显式选过的角色永远优先，卡片不再覆盖。
  flow.selectRole("r1");
  card("架构分析");
  expect(flow.view()).toMatchObject({ roleId: "r1", roleChosen: true });
});

test("a restored draft saved as non-explicit still lets a card recommend a role", async () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => { values.delete(key); },
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  writeTaskDraft({ goal: "整理验收记录", roleId: "r1", roleChosen: false }, storage);
  const roles = roleStore([
    { ...role("r1", "文档验收员"), tag: "文档验收" },
    { ...role("r2", "架构分析师"), tag: "架构分析" },
  ]);
  const flow = createTaskFlow(storeDeps({ tasks: [] }, {}, roles), () => {});
  await flow.loadRoles();
  // TaskPage 启动时的还原路径：草稿里的 roleChosen 决定这次选中算不算显式。
  const draft = bootTaskDraft(null, storage)!;
  flow.selectRole(draft.roleId, draft.roleChosen);
  expect(flow.view()).toMatchObject({ roleId: "r1", roleChosen: false });
  // 刷新后点另一张卡片：仍能重新推荐角色。
  const recommended = recommendedRole(flow.view().roles, "架构分析", flow.view().roleChosen);
  expect(recommended).toBe("r2");
});

test("a restored draft saved as explicit keeps its role against a card", async () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => { values.delete(key); },
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  writeTaskDraft({ goal: "整理验收记录", roleId: "r1", roleChosen: true }, storage);
  const roles = roleStore([
    { ...role("r1", "文档验收员"), tag: "文档验收" },
    { ...role("r2", "架构分析师"), tag: "架构分析" },
  ]);
  const flow = createTaskFlow(storeDeps({ tasks: [] }, {}, roles), () => {});
  await flow.loadRoles();
  const draft = bootTaskDraft(null, storage)!;
  flow.selectRole(draft.roleId, draft.roleChosen);
  expect(flow.view()).toMatchObject({ roleId: "r1", roleChosen: true });
  expect(recommendedRole(flow.view().roles, "架构分析", flow.view().roleChosen)).toBeUndefined();
});

test("a failing skill list load cannot wipe a skill adopted from another page", async () => {
  const skills = skillStore([skill("k1", "验收")]);
  const deps = storeDeps({ tasks: [] }, {}, roleStore([{ ...role("r1"), skill_ids: ["k1"] }]), skills);
  const flow = createTaskFlow(deps, () => {});
  await flow.adoptSkill("k1");
  vi.mocked(deps.listSkills).mockRejectedValueOnce(new Error("连接失败"));
  await flow.loadSkills();
  // 交接的 Skill 已经过服务端确认，后到的列表失败不能把它清掉。
  expect(flow.view()).toMatchObject({ roleId: "r1", skillsError: "连接失败" });
});

test("adopting a skill switches only the skill and keeps the chosen role", async () => {
  const skills = skillStore([skill("k1", "验收"), skill("k2", "架构")]);
  const flow = createTaskFlow(storeDeps({ tasks: [] }, {}, roleStore([role("r1", "文档验收员"), { ...role("r2"), skill_ids: ["k2"] }]), skills), () => {});
  await flow.loadRoles();
  await flow.loadSkills();
  flow.selectRole("r1");
  await flow.adoptSkill("k2");
  expect(flow.view()).toMatchObject({ roleId: "r2", roleChosen: true, skillId: "" });
});

test("a restored draft role that no longer exists falls back to no role without crashing", async () => {
  const flow = createTaskFlow(storeDeps({ tasks: [] }, {}, roleStore([role("r1")])), () => {});
  await flow.loadRoles();
  flow.selectRole("gone"); // 草稿里还原的角色已被另一个窗口删除
  await flow.loadRoles();
  expect(flow.view()).toMatchObject({ roles: [{ id: "r1" }], roleId: "", rolesError: undefined });
});

// —— Agent 工作目录：范围推荐、外发确认与目录快照 ——

function workspaceFolder(id: string, name = `目录${id}`, parent_id: string | null = null): WorkspaceFolder {
  return { id, parent_id, name, document_count: 0 };
}

const FRAGMENTS: WorkspaceSuggestion[] = [
  { source_id: "S1", document_id: "d1", document_name: "周报.md", fingerprint: "a".repeat(32), text: "周报片段" },
  { source_id: "S2", document_id: "d2", document_name: "纪要.md", fingerprint: "b".repeat(32), text: "纪要片段" },
];

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test("workspace suggest checks all fragments by default and the plan request carries them", async () => {
  const store = { tasks: [] as TaskDetail[] };
  const planBodies: PlanRequest[] = [];
  const pending = deferred<WorkspaceSuggestResponse>();
  const suggestWorkspace = vi.fn(() => pending.promise);
  const deps = storeDeps(store, {
    plan: async (body) => {
      planBodies.push(body);
      store.tasks.push(task("t1", { folder_id: "f1", folder_path: "全部文档/产品设计", include_descendants: true }));
      return sse('event: started\r\ndata: {"id":"t1"}\r\n\r\nevent: completed\r\ndata: {"id":"t1"}\r\n\r\n');
    },
  }, {}, {}, { listFolders: async () => [workspaceFolder("f1")], suggestWorkspace });
  const flow = createTaskFlow(deps, () => {});
  await flow.loadFolders();
  flow.selectFolder("f1");
  const loading = flow.suggest("整理周报");
  expect(flow.view().suggestLoading).toBe(true);
  pending.resolve({ fragments: FRAGMENTS, total_matched: 2, truncated: false });
  await loading;
  const state = flow.view();
  expect(state.suggestions).toEqual(FRAGMENTS);
  expect(state.checked).toEqual(["d1", "d2"]); // 默认全部勾选
  expect(state.confirmed).toEqual([
    { source_id: "S1", name: "周报.md", text: "周报片段" },
    { source_id: "S2", name: "纪要.md", text: "纪要片段" },
  ]);
  flow.toggleFragment("d2");
  expect(flow.view().confirmed).toEqual([{ source_id: "S1", name: "周报.md", text: "周报片段" }]);
  await flow.plan("整理周报", undefined, "default", { folderId: "f1" });
  expect(planBodies[0]).toMatchObject({
    folder_id: "f1",
    confirmed_sources: [{ source_id: "S1", document_id: "d1", fingerprint: FRAGMENTS[0]!.fingerprint, text: "周报片段" }],
  });
  // 一级目录：请求不再携带 include_descendants。
  expect("include_descendants" in planBodies[0]!).toBe(false);
  expect(flow.view().phase).toBe("ready");
});

test("a stale suggest response is discarded by sequence", async () => {
  const first = deferred<WorkspaceSuggestResponse>();
  const second = deferred<WorkspaceSuggestResponse>();
  let call = 0;
  const deps = storeDeps({ tasks: [] }, {}, {}, {}, {
    listFolders: async () => [workspaceFolder("f1")],
    suggestWorkspace: vi.fn(() => (++call === 1 ? first.promise : second.promise)),
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.loadFolders();
  flow.selectFolder("f1");
  void flow.suggest("第一版目标");
  const latest = flow.suggest("第二版目标");
  first.resolve({ fragments: [FRAGMENTS[0]!], total_matched: 1, truncated: false });
  await Promise.resolve();
  // 先发出的旧响应不能覆盖后发请求的状态。
  expect(flow.view().suggestions).toEqual([]);
  expect(flow.view().suggestLoading).toBe(true);
  second.resolve({ fragments: FRAGMENTS, total_matched: 2, truncated: false });
  await latest;
  expect(flow.view()).toMatchObject({ suggestions: FRAGMENTS, suggestLoading: false, checked: ["d1", "d2"] });
});

test("auto suggest fires once per folder scope and only with folder and goal", async () => {
  const suggestWorkspace = vi.fn(async (_body: SuggestRequest) => ({ fragments: FRAGMENTS, total_matched: 2, truncated: false }));
  const deps = storeDeps({ tasks: [] }, {}, {}, {}, {
    listFolders: async () => [workspaceFolder("f1"), workspaceFolder("f2", "目录f2")],
    suggestWorkspace,
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.loadFolders();
  await flow.autoSuggest("整理周报");
  expect(suggestWorkspace).not.toHaveBeenCalled(); // 未选目录
  flow.selectFolder("f1");
  await flow.autoSuggest("");
  expect(suggestWorkspace).not.toHaveBeenCalled(); // 目标为空
  await flow.autoSuggest("整理周报");
  expect(suggestWorkspace).toHaveBeenCalledTimes(1);
  await flow.autoSuggest("换个说法");
  expect(suggestWorkspace).toHaveBeenCalledTimes(1); // 同一范围只自动推荐一次
  flow.selectFolder("f2");
  await flow.autoSuggest("换个说法");
  expect(suggestWorkspace).toHaveBeenCalledTimes(2); // 换了目录重新推荐
  expect(suggestWorkspace.mock.calls[0]![0]).toEqual({ folder_id: "f1", goal: "整理周报" });
  expect(suggestWorkspace.mock.calls[1]![0]).toEqual({ folder_id: "f2", goal: "换个说法" });
});

test("plan without a folder keeps the legacy request shape", async () => {
  const store = { tasks: [] as TaskDetail[] };
  const planBodies: PlanRequest[] = [];
  const deps = storeDeps(store, {
    plan: async (body) => {
      planBodies.push(body);
      store.tasks.push(task("t1", { request_id: body.request_id }));
      return sse('event: started\r\ndata: {"id":"t1"}\r\n\r\nevent: completed\r\ndata: {"id":"t1"}\r\n\r\n');
    },
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.plan("整理验收记录");
  const body = planBodies[0]!;
  expect(body.goal).toBe("整理验收记录");
  expect("folder_id" in body).toBe(false);
  expect("include_descendants" in body).toBe(false);
  expect("confirmed_sources" in body).toBe(false);
});

test("a workspace_stale plan response clears the fragments and asks to re-confirm", async () => {
  const deps = storeDeps({ tasks: [] }, {
    plan: async () => httpError(409, "workspace_stale", "所选资料已变动，请重新确认。"),
  }, {}, {}, {
    listFolders: async () => [workspaceFolder("f1")],
    suggestWorkspace: async () => ({ fragments: FRAGMENTS, total_matched: 2, truncated: false }),
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.loadFolders();
  flow.selectFolder("f1");
  await flow.suggest("整理周报");
  await flow.plan("整理周报", undefined, "default", { folderId: "f1" });
  expect(flow.view()).toMatchObject({
    phase: "idle", error: "所选资料已变动，请重新确认。",
    suggestions: [], checked: [],
  });
});

test("a stale prefilled folder (root or deleted) clears on folder load with its suggestions", async () => {
  const ROOT = "00000000-0000-4000-8000-0000000000f0";
  const deps = storeDeps({ tasks: [] }, {}, {}, {}, {
    listFolders: async () => [workspaceFolder("f1", "产品设计", ROOT)],
    suggestWorkspace: async () => ({ fragments: FRAGMENTS, total_matched: 2, truncated: false }),
  });
  const flow = createTaskFlow(deps, () => {});
  // 旧版本的记忆 / 旧任务可能预填根目录或已删除目录。
  flow.selectFolder(ROOT);
  await flow.suggest("整理周报");
  expect(flow.view().suggestions).toHaveLength(2);
  await flow.loadFolders();
  expect(flow.view()).toMatchObject({ folderId: "", suggestions: [], checked: [] });
  flow.selectFolder("removed");
  await flow.loadFolders();
  expect(flow.view().folderId).toBe("");
  // 一级目录照常保留。
  flow.selectFolder("f1");
  await flow.loadFolders();
  expect(flow.view().folderId).toBe("f1");
});

test("opening a task keeps the folder but clears the fragments for re-confirmation", async () => {
  const store = { tasks: [planned({ id: "t1", folder_id: "f1", folder_path: "全部文档" })] };
  const deps = storeDeps(store, {}, {}, {}, {
    listFolders: async () => [workspaceFolder("f1")],
    suggestWorkspace: async () => ({ fragments: FRAGMENTS, total_matched: 2, truncated: false }),
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.loadFolders();
  flow.selectFolder("f1");
  await flow.suggest("整理周报");
  expect(flow.view().suggestions).toHaveLength(2);
  await flow.open("t1");
  expect(flow.view()).toMatchObject({ folderId: "f1", suggestions: [], checked: [] });
});

test("a failed folder list load is recoverable and the missing selection resets", async () => {
  const folders = [workspaceFolder("f1")];
  const listFolders = vi.fn(async () => folders);
  const deps = storeDeps({ tasks: [] }, {}, {}, {}, { listFolders, suggestWorkspace: async () => ({ fragments: [], total_matched: 0, truncated: false }) });
  const flow = createTaskFlow(deps, () => {});
  listFolders.mockRejectedValueOnce(new Error("连接失败"));
  await flow.loadFolders();
  expect(flow.view()).toMatchObject({ folders: [], foldersError: "连接失败" });
  flow.selectFolder("f1"); // 列表为空：选择无效
  await flow.loadFolders();
  flow.selectFolder("f1");
  expect(flow.view()).toMatchObject({ folderId: "f1", foldersError: undefined });
});

// —— 文件变更确认 ——

function change(id: string, overrides: Partial<FileChange> = {}): FileChange {
  return { id, operation: "modify_md", document_id: "doc-1", file_name: "周报.md", reason: "补充结论", status: "pending", ...overrides };
}

const APPLIED_TASK = task("t1", { status: "completed", folder_id: "f1", folder_path: "全部文档", result: "结果",
  steps: [step(1, { status: "completed", output: "输出1" })] });

test("completed workspace task loads changes checked by default and reuses the idempotency key on retry", async () => {
  const items = [change("c1"), change("c2", { operation: "create_md", document_id: null, file_name: "纪要.md" })];
  const store = { tasks: [APPLIED_TASK] };
  const keys: string[] = [];
  const deps = storeDeps(store, {}, {}, {}, {}, {
    listFileChanges: vi.fn(async () => ({ items, batch: { pending: 2, applied: 0 } })),
    applyFileChanges: vi.fn(async (_id, body) => {
      keys.push(body.idempotency_key);
      return { applied: [{ ...items[1]!, status: "applied" as const }], skipped: [{ id: "c1", reason: "所选资料已变动，请重新确认。" }] };
    }),
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.open("t1");
  expect(flow.view()).toMatchObject({
    changes: items, changesBatch: { pending: 2, applied: 0 }, changeChecked: ["c1", "c2"],
  });

  flow.toggleChange("c2");
  await flow.applyChanges();
  expect(keys).toHaveLength(1);
  // 服务端结果镜像到视图：applied 完成，skipped 保留原因且仍可选
  expect(flow.view()).toMatchObject({
    changesBatch: { pending: 1, applied: 1 },
    changeChecked: ["c1"],
    changeSkipped: [{ id: "c1", reason: "所选资料已变动，请重新确认。" }],
  });
  // 重试复用同一幂等键
  await flow.applyChanges();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
});

test("overlapping applyChanges shares one in-flight request and flips changeApplying", async () => {
  const items = [change("c1")];
  const store = { tasks: [APPLIED_TASK] };
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const deps = storeDeps(store, {}, {}, {}, {}, {
    listFileChanges: vi.fn(async () => ({ items, batch: { pending: 1, applied: 0 } })),
    applyFileChanges: vi.fn(async () => {
      await gate;
      return { applied: [{ ...items[0]!, status: "applied" as const }], skipped: [] };
    }),
  });
  const flow = createTaskFlow(deps, () => {});
  await flow.open("t1");
  const first = flow.applyChanges();
  const second = flow.applyChanges(); // 双击：第一次未完成前不发第二个请求，复用同一 promise
  expect(second).toBe(first);
  expect(flow.view().changeApplying).toBe(true);
  release?.();
  await Promise.all([first, second]);
  expect(deps.applyFileChanges).toHaveBeenCalledTimes(1);
  expect(flow.view()).toMatchObject({ changeApplying: false, changesBatch: { pending: 0, applied: 1 } });
});

test("legacy completed tasks never load file changes", async () => {
  const store = { tasks: [task("t1", { status: "completed", result: "结果", steps: [step(1, { status: "completed" })] })] };
  const deps = storeDeps(store, {}, {}, {}, {}, { listFileChanges: vi.fn(), applyFileChanges: vi.fn() });
  const flow = createTaskFlow(deps, () => {});
  await flow.open("t1");
  expect(flow.view().changes).toEqual([]);
  expect(deps.listFileChanges).not.toHaveBeenCalled();
});

test("restoring a workspace draft keeps its exact fragment selection", async () => {
  const deps = storeDeps({ tasks: [] }, {}, {}, {}, {
    listFolders: async () => [workspaceFolder("f1")],
    suggestWorkspace: vi.fn(),
  });
  const flow = createTaskFlow(deps, () => {}, {
    folderId: "f1", suggestions: FRAGMENTS, suggestTotal: FRAGMENTS.length,
    suggestTruncated: false, checked: [],
  });
  await flow.loadFolders();
  await flow.autoSuggest("整理周报");
  expect(flow.view()).toMatchObject({ folderId: "f1", suggestions: FRAGMENTS, checked: [], confirmed: [] });
  expect(deps.suggestWorkspace).not.toHaveBeenCalled();
});
