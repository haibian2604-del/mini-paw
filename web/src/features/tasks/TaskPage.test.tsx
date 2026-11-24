import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { exampleTasks } from "@/features/workspace/examples";
import type { TaskStep } from "./api";
import { TaskHistoryList, TaskPage, TaskStepList } from "./TaskPage";

function step(index: number, overrides: Partial<TaskStep> = {}): TaskStep {
  return {
    id: `st${index}`, step_index: index, title: `步骤${index}`, description: `做法${index}`,
    status: "pending", output: null, ...overrides,
  };
}

const DISCLOSURE = "计划阶段只发送任务目标；资料片段仅在你确认后随执行发送";

test("preview shows the example task under review with disabled controls and never fetches", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  try {
    const html = renderToStaticMarkup(<TaskPage preview />);
    expect(html).toContain("对比两款静音机箱并给出选购建议");
    expect(html).toContain("审阅步骤");
    expect(html).toContain("开始执行");
    expect(html).toContain(DISCLOSURE);
    expect(html).toContain('disabled=""');
    expect(html).not.toContain('type="submit"');
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
  }
});

test("real mode discloses what each stage sends without fetching on first render", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  try {
    const html = renderToStaticMarkup(<TaskPage preview={false} />);
    expect(html).toContain(DISCLOSURE);
    expect(html).toContain('id="task-goal"');
    expect(html).toContain("生成计划");
    expect(html).toContain('class="chat-history"');
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
  }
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

test("history list shows goals with status labels as buttons and marks the active task", () => {
  const html = renderToStaticMarkup(
    <TaskHistoryList tasks={exampleTasks} activeId={exampleTasks[0]!.id} onOpen={() => {}} />,
  );
  expect(html).toContain("整理本周工作站验收记录");
  expect(html).toContain("对比两款静音机箱");
  expect(html).toContain("已完成");
  expect(html).toContain("待确认");
  expect(html.match(/<button type="button"/g)).toHaveLength(exampleTasks.length);
  expect(html.match(/aria-current="true"/g)).toHaveLength(1);
});
