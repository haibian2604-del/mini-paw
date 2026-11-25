import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { exampleRolePresets, exampleTasks } from "@/features/workspace/examples";
import type { TaskDetail, TaskStep } from "./api";
import { TaskHistoryList, TaskPage, TaskStage, TaskStepList } from "./TaskPage";
import { createTaskFlow, type TaskView } from "./taskFlow";

const exampleReview = exampleTasks.find(({ status }) => status === "awaiting_confirmation")!;

// SSR 不跑 useEffect 但会跑 useMemo：预览零请求只能靠「控制器是否被构建」来证明，fetch spy 永远不会被触发。
vi.mock("./taskFlow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./taskFlow")>();
  return { ...actual, createTaskFlow: vi.fn(actual.createTaskFlow) };
});

const createFlow = vi.mocked(createTaskFlow);
// 用块体：箭头函数简写会返回 mock 本身，Vitest 5 会把它当成每个用例后的清理函数再调一次。
beforeEach(() => { createFlow.mockClear(); });

function step(index: number, overrides: Partial<TaskStep> = {}): TaskStep {
  return {
    id: `st${index}`, step_index: index, title: `步骤${index}`, description: `做法${index}`,
    status: "pending", output: null, ...overrides,
  };
}

function detail(overrides: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: "t1", request_id: "req-1", goal: "比对岗位 JD 与简历", status: "awaiting_confirmation", error_code: null,
    model_id: "test-model", model_profile_id: null, source_names: [], result: null, role_name: "求职顾问",
    created_at: "2026-01-01T00:00:00Z", started_at: null, finished_at: null,
    steps: [step(1), step(2)], ...overrides,
  };
}

const DISCLOSURE = "计划阶段只发送任务目标；资料片段仅在你确认后随执行发送";
const ROLE_DISCLOSURE = "角色指令会随所选模型的请求发送；计划阶段只发送目标和角色指令，资料片段在确认执行后才发送";

test("preview shows the example task under review with disabled controls and never builds the flow", () => {
  const html = renderToStaticMarkup(<TaskPage preview />);
  expect(createFlow).not.toHaveBeenCalled();
  expect(html).toContain("对比两款静音机箱并给出选购建议");
  expect(html).toContain("审阅步骤");
  expect(html).toContain("开始执行");
  // 审阅页的披露随任务走：带角色快照的任务，计划阶段也发送了角色指令。
  expect(html).toContain(ROLE_DISCLOSURE);
  expect(html).not.toContain(DISCLOSURE);
  // 示例任务带角色快照：审阅页显示「角色 · 名称」。
  expect(html).toContain("角色 · 选购顾问");
  expect(html).toContain('disabled=""');
  expect(html).not.toContain('type="submit"');
  // 不带角色的任务仍用普通披露。
  const plain = renderToStaticMarkup(
    <TaskStage view={{ tasks: [], task: detail({ role_name: null }), phase: "ready", planText: "", stepOutputs: {}, busy: false, stale: false, roles: [], roleId: "", roleSaving: false }} preview={false} />,
  );
  expect(plain).toContain(`${DISCLOSURE}。`);
  expect(plain).not.toContain(ROLE_DISCLOSURE);
});

test("real mode builds the flow once and offers the role select and management entry", () => {
  const html = renderToStaticMarkup(<TaskPage preview={false} />);
  expect(createFlow).toHaveBeenCalledTimes(1);
  expect(html).toContain(ROLE_DISCLOSURE);
  expect(html).toContain('aria-label="角色预设"');
  expect(html).toContain("不使用角色预设");
  expect(html).toContain("管理角色");
  expect(html).toContain('id="task-goal"');
  expect(html).toContain("生成计划");
  expect(html).toContain("历史记录");
});

test("every task screen shows the snapshot role name, and nothing when there is none", () => {
  const view: TaskView = { tasks: [], task: detail(), phase: "ready", planText: "", stepOutputs: {}, busy: false, stale: false, roles: [], roleId: "", roleSaving: false };
  for (const phase of ["ready", "running", "done", "idle"] as const) {
    expect(renderToStaticMarkup(<TaskStage view={{ ...view, phase }} preview={false} />)).toContain("角色 · 求职顾问");
  }
  const plain = renderToStaticMarkup(
    <TaskStage view={{ ...view, task: detail({ role_name: null }) }} preview={false} />,
  );
  expect(plain).not.toContain("角色 ·");
});

test("step list shows titles, descriptions, status labels and marks the active step", () => {
  const html = renderToStaticMarkup(
    <TaskStepList steps={[
      step(1, { title: "提炼要点", description: "从确认的资料中提炼三条关注点。", status: "completed", output: "输出1" }),
      step(2),
      step(3, { status: "failed" }),
    ]} activeStep={2} outputs={{ 2: "进行中的输出" }} />,
  );
  expect(html).toContain("提炼要点");
  expect(html).toContain("从确认的资料中提炼三条关注点。");
  // 活动步骤在流式期间显示「执行中」，而不是它的持久化状态「待执行」。
  expect(html).toContain("执行中");
  expect(html).toContain("已完成");
  expect(html).toContain("失败");
  expect(html).toContain("输出1");
  expect(html).toContain("进行中的输出");
  expect(html.match(/aria-current="step"/g)).toHaveLength(1);
});

test("history list shows goals, status labels and role names as buttons and marks the active task", () => {
  const html = renderToStaticMarkup(
    <TaskHistoryList tasks={exampleTasks} activeId={exampleTasks[0]!.id} onOpen={() => {}} />,
  );
  expect(html).toContain("整理本周工作站验收记录");
  expect(html).toContain("对比两款静音机箱");
  expect(html).toContain("已完成");
  expect(html).toContain("待确认");
  expect(html).toContain("角色 · 选购顾问");
  expect(html.match(/角色 ·/g)).toHaveLength(1);
  expect(html.match(/<button type="button"/g)).toHaveLength(exampleTasks.length);
  expect(html.match(/aria-current="true"/g)).toHaveLength(1);
});

test("example data covers the feature: a 求职顾问 preset and a role on the task under review", () => {
  expect(exampleRolePresets.map(({ name }) => name)).toEqual(["求职顾问", "选购顾问"]);
  expect(exampleReview.role_name).toBe("选购顾问");
});
