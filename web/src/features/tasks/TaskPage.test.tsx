// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { exampleRolePresets, exampleSkills, exampleTasks } from "@/features/workspace/examples";
import { exampleFolders } from "@/features/documents/DocumentsPage";
import { SKILL_SECRET_NOTICE } from "@/features/skills/api";
import type { FileChange, TaskDetail, TaskStep } from "./api";
import { FileChangesPanel, planDisclosure, TaskHistoryList, TaskPage, TaskStage, TaskStepList, taskDrawerState } from "./TaskPage";
import { AgentRoleSidebar } from "./RoleSidebar";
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

const SNAPSHOT = { name: "求职技能", description: "比对岗位要求与简历证据。", body: "## 对照方法\n\n逐条比对岗位要求与简历证据。" };

function detail(overrides: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: "t1", request_id: "req-1", goal: "比对岗位 JD 与简历", status: "awaiting_confirmation", error_code: null,
    model_id: "test-model", model_profile_id: null, source_names: [], result: null, role_name: "求职顾问",
    skill_name: SNAPSHOT.name, skill_snapshot: SNAPSHOT,
    created_at: "2026-01-01T00:00:00Z", started_at: null, finished_at: null,
    steps: [step(1), step(2)], ...overrides,
  };
}

const idleView = (overrides: Partial<TaskView> = {}): TaskView => ({
  tasks: [], phase: "idle", planText: "", stepOutputs: {}, busy: false, stale: false,
  roles: [], roleId: "", roleChosen: false, roleSaving: false, skills: [], skillId: "",
  folders: [], folderId: "", suggestions: [], suggestTotal: 0,
  suggestTruncated: false, suggestLoading: false, checked: [], confirmed: [],
  changes: [], changesBatch: { pending: 0, applied: 0 }, changeChecked: [], changeSkipped: [], changeApplying: false, ...overrides,
});

const BOTH = "本次将发送：目标、角色「求职顾问」的指令、Skill「求职技能」的正文；资料片段在确认执行后发送。";
const NONE = "本次将发送：目标；资料片段在确认执行后发送。";

test("Agent shows a pending source binding without an empty count", () => {
  const html = renderToStaticMarkup(<TaskStage preview={false} view={idleView({ task: detail(), phase: "running", busy: true })} />);
  expect(html).toContain("正在确认本次执行绑定的资料");
  expect(html).not.toContain("0 / 4 份");
  expect(html).not.toContain("暂无已确认资料");
});

test("preview shows the example task under review with disabled controls and never builds the flow", () => {
  const html = renderToStaticMarkup(<TaskPage preview />);
  expect(createFlow).not.toHaveBeenCalled();
  expect(html).toContain("对比两款静音机箱并给出选购建议");
  expect(html).toContain("审阅步骤");
  expect(html).toContain("开始执行");
  // 审阅页的披露随任务快照走：带角色和 Skill 的任务，计划阶段两者都发送了。
  expect(html).toContain("本次将发送：目标、角色「选购顾问」的指令、Skill「候选对比清单」的正文；资料片段在确认执行后发送。");
  expect(html).not.toContain(NONE);
  expect(html).toContain("角色 · 选购顾问");
  expect(html).toContain("Skill · 候选对比清单");
  // 审阅阶段可以展开快照全文。
  expect(html).toContain("查看 Skill 正文");
  expect(html).toContain("按噪音、散热和价格列出差异");
  expect(html).toContain('disabled=""');
  expect(html).not.toContain('type="submit"');
});

test("real mode builds the flow once and the left rail is the only role selector", () => {
  const html = renderToStaticMarkup(<TaskPage preview={false} />);
  expect(createFlow).toHaveBeenCalledTimes(1);
  expect(html).not.toContain('aria-label="顶部角色预设"');
  // 角色选择唯一：只有左栏一个选择器，旧的中部角色下拉已删除。
  expect(html.match(/aria-label="角色预设列表"/g)).toHaveLength(1);
  expect(html).not.toContain('aria-label="角色预设"');
  expect(html).toContain('aria-label="筛选角色"');
  expect(html).toContain("不使用角色（通用模式）");
  expect(html).toContain("新建角色");
  expect(html).toContain("管理角色");
  expect(html).toContain("管理 Skills");
  expect(html).toMatch(/角色 <span[^>]*>0 个<\/span>/);
  expect(html).not.toContain('aria-label="Skill"');
  expect(html).not.toContain("不使用 Skill");
  // 没有角色和 Skill 时披露退化为只发目标。
  expect(html).toContain("生成计划只发送任务目标。资料片段在确认执行后发送。");
  expect(html).toContain('id="task-goal"');
  expect(html).toContain("生成计划");
  expect(html).toContain("历史记录");
  expect(html).toContain("新建任务");
  expect(html).toContain("已确认资料 0/4");
});

test("handoff props prefill the goal and carried sources without a folder takeover", () => {
  const html = renderToStaticMarkup(<TaskPage preview={false}
    initialGoal="盘点归档流程"
    initialSources={[{ source_id: "S1", name: "访谈纪要.pdf", text: "片段" }]} />);
  // 目标像用户输入一样就位（可编辑、可清空）；来源进入右侧已确认面板（手选资料通路）。
  expect(html).toContain("盘点归档流程");
  expect(html).toContain("访谈纪要.pdf");
});

test("an initialTaskId opens that task instead of the blank planner", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const requested: string[] = [];
  const reviewed = detail({ id: "t9", goal: "旧任务目标", skill_name: null, skill_snapshot: null, role_name: null });
  vi.stubGlobal("fetch", vi.fn(async (input) => {
    const url = String(input);
    requested.push(url);
    if (url === "/api/tasks/t9") return Response.json(reviewed);
    return { items: [] } as unknown;
  }));
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TaskPage preview={false} initialTaskId="t9" />));
    await act(async () => { await Promise.resolve(); });
    await act(async () => { await Promise.resolve(); });
    // 最近面板点击旧任务：按 id 打开任务详情（flow.open 通路），不再停在新建表单。
    expect(requested.some((url) => url === "/api/tasks/t9")).toBe(true);
    expect(host.textContent).toContain("旧任务目标");
    expect(host.textContent).toContain("执行计划");
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

test("the disclosure names the selected role and skill and degrades gracefully", () => {
  expect(planDisclosure("求职顾问", "求职技能")).toBe(BOTH);
  expect(planDisclosure("求职顾问", null)).toBe("本次将发送：目标、角色「求职顾问」的指令；资料片段在确认执行后发送。");
  expect(planDisclosure(undefined, "求职技能")).toBe("本次将发送：目标、Skill「求职技能」的正文；资料片段在确认执行后发送。");
  expect(planDisclosure(null, null)).toBe(NONE);
  const html = renderToStaticMarkup(<TaskStage
    view={idleView({ roles: exampleRolePresets, roleId: exampleRolePresets[0]!.id, roleChosen: true, skills: exampleSkills, skillId: exampleSkills[0]!.id })} preview={false} />);
  // 角色信息收进左栏与工具栏一行；规划披露仍点名角色与 Skill。
  expect(html).toContain("角色 · 求职顾问");
  expect(html).toContain("生成计划会发送任务目标、角色「求职顾问」的指令及本次勾选的 Skills。资料片段在确认执行后发送。");
  expect(html).not.toContain('aria-label="Skill"');
});

test("every task screen shows the snapshot skill name and body in review, after completion and in history", () => {
  const view = idleView({ task: detail(), phase: "ready" });
  for (const phase of ["ready", "running", "done", "idle"] as const) {
    expect(renderToStaticMarkup(<TaskStage view={{ ...view, phase }} preview={false} />)).toContain("Skill · 求职技能");
  }
  // 完成后和历史回查都得能读回原 Skill 正文，否则「可回查」只在审阅阶段成立。
  for (const phase of ["ready", "done", "idle"] as const) {
    const html = renderToStaticMarkup(<TaskStage view={{ ...view, phase }} preview={false} />);
    expect(html).toContain("查看 Skill 正文");
    expect(html).toContain("逐条比对岗位要求与简历证据");
  }
  // 没有 Skill 快照时只显示角色，披露也只提角色。
  const roleOnly = renderToStaticMarkup(
    <TaskStage view={{ ...view, task: detail({ skill_name: null, skill_snapshot: null }) }} preview={false} />,
  );
  expect(roleOnly).not.toContain("Skill ·");
  expect(roleOnly).toContain("角色 · 求职顾问");
  expect(roleOnly).toContain("本次将发送：目标、角色「求职顾问」的指令；资料片段在确认执行后发送。");
  const plain = renderToStaticMarkup(
    <TaskStage view={{ ...view, task: detail({ role_name: null, skill_name: null, skill_snapshot: null }) }} preview={false} />,
  );
  expect(plain).not.toContain("Skill ·");
  expect(plain).not.toContain("角色 ·");
  expect(plain).toContain(NONE);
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

test("history list shows goals, status labels, role and skill names as buttons and marks the active task", () => {
  const html = renderToStaticMarkup(
    <TaskHistoryList tasks={exampleTasks} activeId={exampleTasks[0]!.id} onOpen={() => {}} />,
  );
  expect(html).toContain("整理本周工作站验收记录");
  expect(html).toContain("对比两款静音机箱");
  expect(html).toContain("已完成");
  expect(html).toContain("待确认");
  expect(html).toContain("角色 · 选购顾问");
  expect(html).toContain("Skill · 候选对比清单");
  expect(html.match(/角色 ·/g)).toHaveLength(1);
  expect(html.match(/Skill ·/g)).toHaveLength(1);
  expect(html.match(/<button type="button"/g)).toHaveLength(exampleTasks.length);
  expect(html.match(/aria-current="true"/g)).toHaveLength(1);
});

test("a failed skill list keeps planning possible and offers a retry", () => {
  const html = renderToStaticMarkup(<TaskStage view={idleView({ skillsError: "连接失败" })} preview={false} />);
  expect(html).toMatch(/role="alert"[^>]*>无法读取 Skill 列表。连接失败/);
  // 不带 Skill 仍能照常填写目标并生成计划。
  expect(html).not.toContain("不使用 Skill");
  expect(html).toContain("生成计划");
});

test("example data covers the feature: a 求职顾问 preset, a skill library and a task snapshot", () => {
  expect(exampleRolePresets.map(({ name }) => name)).toEqual(["求职顾问", "选购顾问"]);
  expect(exampleReview.role_name).toBe("选购顾问");
  expect(exampleReview.skill_name).toBe("候选对比清单");
  expect(exampleReview.skill_snapshot?.body).toContain("按噪音、散热和价格列出差异");
  expect(exampleSkills.map(({ name }) => name)).toContain("基于本机资料生成验收简报");
  expect(exampleTasks.some(({ skill_name }) => skill_name === null)).toBe(true);
});


test.each([
  ["accepted locally", false],
  ["rejected after another tab starts the same task with a same-name fragment", true],
])("Agent shows the correct source binding when execution is %s", async (_case, conflict) => {
  const source = { source_id: "S1", name: "确认资料.md", text: "测试🐾\n" };
  const reviewed = detail();
  const remote = { ...reviewed, status: "running", source_names: [source.name] };
  const run = vi.fn<typeof fetch>();
  let remoteStarted = false;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === "/api/tasks/t1/run/stream") return run(path, init);
    return Response.json({
      "/api/tasks": { items: [reviewed] },
      "/api/tasks/t1": remoteStarted ? remote : reviewed,
      "/api/documents": { items: [{ id: "doc", relative_path: source.name, available: true }] },
      "/api/documents/doc/chunks": { items: [{ index: 1, text: source.text, characters: 4 }] },
    }[path] ?? { items: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  run.mockImplementation(async (_path, init) => {
    if (conflict) {
      // The other tab confirmed different text from this document. History keeps only the filename.
      remoteStarted = true;
      return Response.json({ error: { code: "task_not_awaiting_confirmation", message: "任务不在待执行状态" } }, { status: 409 });
    }
    return new Response(new ReadableStream({
      start(controller) {
        init?.signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")));
      },
    }));
  });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const click = async (label: string) => {
    const button = [...document.querySelectorAll("button")].find((item) => item.textContent?.trim().startsWith(label) || item.getAttribute("aria-label") === label);
    expect(button, label).toBeDefined();
    await act(async () => button!.click());
  };
  try {
    await act(async () => root.render(<TaskPage preview={false} />));
    await click("历史记录");
    await click(reviewed.goal);
    const execute = () => [...host.querySelectorAll("button")].find((button) => button.textContent === "确认资料并开始执行")!;
    const drawer = () => document.querySelector('[role="dialog"]');
    // 确认执行入口在主栏可见流程里，披露文案点明只发已确认片段。
    expect(execute().closest('[aria-label="确认执行"]')?.textContent).toContain("资料片段在确认执行后发送");
    const choose = async (trigger: string) => {
      await click(trigger);
      await click(source.name);
      await click("选用此片段");
      await click("确认片段");
    };
    // 预览不等于确认：只选片段不点「确认片段」时计数不变。
    await click("选择资料 · 0/4");
    await click(source.name);
    await click("选用此片段");
    await click("关闭");
    expect(host.textContent).toContain("已确认资料 0/4");
    expect(execute().disabled).toBe(true);

    await choose("选择资料 · 0/4");
    expect(host.textContent).toContain("已确认资料 1/4");
    expect(host.textContent).toContain("已确认 1 份片段，开始执行后发送。");
    expect(run).not.toHaveBeenCalled();

    // 抽屉里可移除；移除后计数与执行按钮同步。
    await click("已确认资料 1/4");
    await click(`移除资料：${source.name}`);
    expect(host.textContent).toContain("已确认资料 0/4");
    expect(execute().disabled).toBe(true);
    await click("关闭");

    await choose("选择资料 · 0/4");
    expect(execute().disabled).toBe(false);
    await click("确认资料并开始执行");
    expect(run).toHaveBeenCalledOnce();
    expect(JSON.parse(run.mock.calls[0]![1]!.body as string).sources).toEqual([source]);

    // 执行阶段抽屉只读：能看到绑定资料，但不能更改。
    await click("已确认资料 1/4");
    expect(drawer()?.textContent).toContain(source.name);
    expect(drawer()?.querySelector("button[aria-label^='移除资料']")).toBeNull();
    expect(drawer()?.textContent).not.toContain("确认片段");
    await click("关闭");
    if (conflict) {
      expect(host.textContent).toContain("任务不在待执行状态");
    } else {
      await click("停止执行");
      expect(run.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    }
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

// —— Agent 工作目录 ——

const WORKSPACE_FRAGMENT = {
  source_id: "S1", document_id: "d1", document_name: "周报.md", fingerprint: "a".repeat(32), text: "周报片段",
};

test("workspace tasks show the folder path snapshot and the descendants badge in every phase", () => {
  const view = idleView({ task: detail({ folder_id: "f1", folder_path: "全部文档/产品设计", include_descendants: true }) });
  for (const phase of ["ready", "running", "done", "idle"] as const) {
    const html = renderToStaticMarkup(<TaskStage view={{ ...view, phase }} preview={false} />);
    expect(html).toContain("全部文档/产品设计");
  }
  expect(renderToStaticMarkup(<TaskStage view={view} preview={false} />)).toContain("含子文件夹");
  // 历史列表同样回查目录快照。
  const history = renderToStaticMarkup(
    <TaskHistoryList tasks={[detail({ folder_path: "全部文档/产品设计", include_descendants: true })]} onOpen={() => {}} />,
  );
  expect(history).toContain("全部文档/产品设计");
  // 没有目录快照的历史任务不显示占位。
  expect(renderToStaticMarkup(<TaskHistoryList tasks={exampleTasks} onOpen={() => {}} />)).not.toContain("全部文档");
});

test("the idle workspace pane offers the flat folder list, suggestions and the workspace confirm button", () => {
  const workspace = renderToStaticMarkup(<TaskStage
    view={idleView({
      folders: exampleFolders, folderId: "folder-1",
      suggestions: [WORKSPACE_FRAGMENT], suggestTotal: 3, suggestTruncated: true, checked: [WORKSPACE_FRAGMENT.document_id],
    })} preview={false} />);
  expect(workspace).toContain('aria-label="工作目录"');
  expect(workspace).toContain("产品设计");
  // 一级目录限制：没有「包含子文件夹」开关，根目录（未分类）不出现在工作目录选项里。
  expect(workspace).not.toContain("包含子文件夹");
  expect(workspace).not.toContain("未分类");
  expect(workspace).toContain("推荐资料");
  expect(workspace).toContain("周报.md");
  expect(workspace).toContain("共匹配 3 份");
  expect(workspace).toContain("确认资料并生成计划");
  expect(workspace).not.toContain(">生成计划<");
  // 未选目录时保持历史路径：手选资料的「生成计划」不变，也不出现推荐区域。
  const legacy = renderToStaticMarkup(<TaskStage view={idleView({ folders: exampleFolders })} preview={false} />);
  expect(legacy).toContain("生成计划");
  expect(legacy).not.toContain("推荐资料");
  expect(legacy).not.toContain("确认资料并生成计划");
});

test("a workspace task under review lists the confirmed fragments without the manual picker", () => {
  const view = idleView({ task: detail({ folder_id: "f1", folder_path: "全部文档/产品设计" }), phase: "ready" });
  const html = renderToStaticMarkup(
    <TaskStage view={view} preview={false}
      previewSelection={{ sources: [{ source_id: "S1", name: "周报.md", text: "周报片段" }], setSources: () => {} }} />,
  );
  expect(html).toContain("周报.md");
  expect(html).toContain("确认资料并开始执行");
  expect(html).not.toContain("选择资料");
  // 无目录任务保持手选路径：主栏提供打开共享抽屉的选材按钮。
  const legacy = renderToStaticMarkup(
    <TaskStage view={idleView({ task: detail(), phase: "ready" })} preview={false}
      previewSelection={{ sources: [], setSources: () => {} }} />,
  );
  expect(legacy).toContain("选择资料 · 0/4");
});

test("a failing folder list keeps planning possible and offers a retry", () => {
  const html = renderToStaticMarkup(<TaskStage view={idleView({ foldersError: "连接失败" })} preview={false} />);
  expect(html).toMatch(/role="alert"[^>]*>无法读取文件夹。连接失败/);
  expect(html).toContain("生成计划");
});

test("file changes panel renders operation badges, diffs, pending checkboxes and submit control", () => {
  const changes: FileChange[] = [
    { id: "c1", operation: "modify_md", document_id: "d1", file_name: "周报.md", reason: "补充结论", status: "pending",
      diff: { before: "旧正文", after: "新正文" } },
    { id: "c2", operation: "create_md", document_id: null, file_name: "纪要.md", reason: "", status: "pending" },
    { id: "c3", operation: "trash", document_id: "d2", file_name: "旧档.md", reason: "清理", status: "applied" },
  ];
  const html = renderToStaticMarkup(<FileChangesPanel changes={changes} checked={["c1"]} skipped={[]}
    busy={false} applying={false} batch={{ pending: 2, applied: 1 }} onToggle={() => {}} onApply={() => {}} />);
  expect(html).toContain("周报.md");
  expect(html).toContain("纪要.md");
  expect(html).toContain("新建");
  expect(html).toContain("修改");
  expect(html).toContain("移入回收站");
  expect(html).toContain("变更前");
  expect(html).toContain("旧正文");
  expect(html).toContain("新正文");
  expect(html).toContain("确认提交变更");
  expect(html).toContain("已提交");
  // 只有待确认变更提供勾选框；已提交项标记完成。
  expect((html.match(/type="checkbox"/g) ?? []).length).toBe(2);
  expect(html).toContain("aria-label=\"选择变更：纪要.md\"");
  const skipped = renderToStaticMarkup(<FileChangesPanel changes={changes} checked={[]}
    skipped={[{ id: "c2", reason: "目标文件夹已有同名资料。" }]} busy={false} applying={false} batch={{ pending: 2, applied: 0 }}
    onToggle={() => {}} onApply={() => {}} />);
  expect(skipped).toContain("目标文件夹已有同名资料。");
  // 提交失败提示以 role=alert 渲染；提交进行中按钮禁用（防双击双发）。
  const failed = renderToStaticMarkup(<FileChangesPanel changes={changes} checked={["c1"]} skipped={[]}
    busy={false} applying={false} error="提交变更失败，请重试。" batch={{ pending: 2, applied: 0 }}
    onToggle={() => {}} onApply={() => {}} />);
  expect(failed).toMatch(/role="alert"[^>]*>提交变更失败，请重试。</);
  const applying = renderToStaticMarkup(<FileChangesPanel changes={changes} checked={["c1"]} skipped={[]}
    busy={false} applying error={undefined} batch={{ pending: 2, applied: 0 }}
    onToggle={() => {}} onApply={() => {}} />);
  expect(applying).toContain("disabled");
  expect(applying).toMatch(/<button[^>]*\sdisabled=""[^>]*>确认提交变更/);
  expect(failed).toMatch(/<button[^>]*>确认提交变更/);
});

test("the role rail offers search, default and selected states plus a skills management entry", () => {
  const role = exampleRolePresets[0];
  const html = renderToStaticMarkup(
    <AgentRoleSidebar view={idleView({ roles: exampleRolePresets, roleId: role.id, skills: exampleSkills })} onSelectRole={() => {}} />,
  );
  expect(html).toMatch(/角色 <span[^>]*>2 个<\/span>/);
  expect(html).toContain('href="#/assets/skills"');
  expect(html).toContain('aria-label="管理 Skills"');
  expect(html).toContain('aria-selected="true"');
  expect(html.match(/role="option"/g)).toHaveLength(3);
  // 角色说明在卡片处截断展示，图标与名称保留。
  expect(html).toContain("求职顾问");
  expect(html).toContain("line-clamp-2");
  const empty = renderToStaticMarkup(<AgentRoleSidebar view={idleView()} onSelectRole={() => {}} />);
  expect(empty).toContain("暂无角色预设");
});

test("the sources drawer is editable only in the manual planning phases and read-only elsewhere", () => {
  const sources = [{ source_id: "S1", name: "手选.md", text: "片段" }];
  // 新建任务（手选资料）：可编辑。
  expect(taskDrawerState(idleView(), sources)).toMatchObject({ editable: true, count: 1 });
  // 工作目录模式：片段来自勾选，抽屉只回查。
  const workspace = taskDrawerState(idleView({ folderId: "f1", confirmed: sources }), []);
  expect(workspace).toMatchObject({ editable: false, count: 1 });
  // 规划中与执行中只读；执行绑定来源仍可见。
  expect(taskDrawerState(idleView({ phase: "planning" }), sources)).toMatchObject({ editable: false });
  expect(taskDrawerState(idleView({ task: detail(), phase: "ready" }), sources)).toMatchObject({ editable: true, count: 1 });
  expect(taskDrawerState(idleView({ task: detail({ folder_id: "f1" }), phase: "ready" }), sources)).toMatchObject({ editable: false });
  const running = taskDrawerState(idleView({ task: detail({ source_names: ["周报.md"] }), phase: "running", busy: true }), []);
  expect(running).toMatchObject({ editable: false, pending: false, sourceNames: ["周报.md"], count: 1 });
  expect(taskDrawerState(idleView({ task: detail(), phase: "running", busy: true }), [])).toMatchObject({ pending: true, count: 0 });
  // 已完成后回查来源名称。
  expect(taskDrawerState(idleView({ task: detail({ status: "completed", source_names: ["周报.md"] }), phase: "done" }), []))
    .toMatchObject({ editable: false, sourceNames: ["周报.md"] });
});

test("the role and skill config offers an entry into skills management", () => {
  const role = exampleRolePresets[0];
  const html = renderToStaticMarkup(
    <TaskStage preview={false} view={idleView({ roles: exampleRolePresets, roleId: role.id, skills: exampleSkills })} />,
  );
  expect(html).toContain("角色 · 求职顾问");
  expect(html).toContain("生成计划");
  const sidebar = renderToStaticMarkup(
    <AgentRoleSidebar view={idleView({ roles: exampleRolePresets, roleId: role.id, skills: exampleSkills })} onSelectRole={() => {}} />,
  );
  expect(sidebar).toContain('href="#/assets/skills"');
  expect(sidebar).toContain("管理 Skills");
});
