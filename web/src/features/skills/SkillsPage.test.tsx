import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { exampleSkills, exampleTasks } from "@/features/workspace/examples";
import { SkillDialog, SkillEditor } from "./SkillDialog";
import { SkillDeleteActions, SkillsPage, SkillsView, type SkillActions } from "./SkillsPage";
import { createSkillsFlow, type SkillForm, type SkillView } from "./skillFlow";

// 预览零请求只能靠「控制器是否被构建」证明：SSR 不跑 effect，fetch spy 永远不会被触发。
vi.mock("./skillFlow", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./skillFlow")>();
  return { ...actual, createSkillsFlow: vi.fn(actual.createSkillsFlow) };
});

const createFlow = vi.mocked(createSkillsFlow);
beforeEach(() => { createFlow.mockClear(); });

const IMPORT_NOTICE = "本次导入仅包含此文件正文，引用的脚本、附件和其他文件需要补充为当前任务资料";
const SECRET_NOTICE = "请勿在 Skill 正文中填写密钥或敏感信息";

const view = (overrides: Partial<SkillView> = {}): SkillView => ({
  skills: exampleSkills, loading: false, selectedId: exampleSkills[0]!.id, detail: exampleSkills[0], warnings: [], ...overrides,
});
const actions = (): SkillActions => ({
  select: vi.fn(), create: vi.fn(), edit: vi.fn(), import: vi.fn(), change: vi.fn(),
  save: vi.fn(), cancel: vi.fn(), remove: vi.fn(async () => {}), retry: vi.fn(), sendToAgent: vi.fn(),
});
const text = (html: string) => html.replace(/<svg.*?<\/svg>/gs, "");
const enabledButtons = (html: string) => [...text(html).matchAll(/<button(?![^>]*\bdisabled=")[^>]*>(.*?)<\/button>/gs)].map((match) => match[1]);
const fields = (html: string) => html.match(/<(?:input|textarea)\b[^>]*>/g) ?? [];

test("preview renders the example skills, the file picker and disabled actions without building the flow", () => {
  const html = renderToStaticMarkup(<SkillsPage preview />);
  expect(createFlow).not.toHaveBeenCalled();
  for (const { name, description } of exampleSkills) {
    expect(html).toContain(name);
    expect(html).toContain(description);
  }
  expect(html).toContain("新建 Skill");
  expect(html).toContain("导入 SKILL.md");
  expect(html).toMatch(/<input[^>]*type="file"[^>]*accept="\.md,text\/markdown"/);
  expect(html).toContain("在 Agent 中使用");
  expect(html).toContain("导出 SKILL.md");
  expect(html).toContain('disabled=""');
  // 正文用现有安全 Markdown 渲染器，而不是原样文本。
  expect(html).toContain("逐项核对");
  expect(html).toMatch(/<h2[^>]*>逐项核对<\/h2>/);
});

test("real mode builds the flow once and offers create, import and the selected skill", () => {
  const html = renderToStaticMarkup(<SkillsPage preview={false} />);
  expect(createFlow).toHaveBeenCalledTimes(1);
  expect(html).toContain("新建 Skill");
  expect(html).toContain("导入 SKILL.md");
  expect(html).toContain("正在读取 Skill…");
});

test("the list marks the current skill and shows only name and description", () => {
  const html = renderToStaticMarkup(<SkillsView view={view()} actions={actions()} preview={false} />);
  expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  expect(html).toContain(`aria-current="true"`);
  expect(html).toContain(exampleSkills[0]!.description);
});

test("the detail renders the markdown body and links the export download to the API", () => {
  const html = renderToStaticMarkup(<SkillsView view={view()} actions={actions()} preview={false} />);
  const detail = exampleSkills[0]!;
  expect(html).toContain(detail.name);
  expect(html).toContain(detail.description);
  expect(html).toMatch(new RegExp(`<a[^>]*href="/api/skills/${detail.id}/export"[^>]*download="SKILL.md"`));
  expect(html).toContain(`aria-label="删除 Skill：${detail.name}"`);
  expect(html).toContain(`aria-label="编辑 Skill：${detail.name}"`);
});

test("loading, empty and failure states each have their own message, and the failure retries", () => {
  const loading = renderToStaticMarkup(<SkillsView view={view({ loading: true, skills: [], detail: undefined, selectedId: "" })} actions={actions()} preview={false} />);
  expect(loading).toContain("正在读取 Skill…");
  const empty = renderToStaticMarkup(<SkillsView view={view({ skills: [], detail: undefined, selectedId: "" })} actions={actions()} preview={false} />);
  expect(empty).toContain("还没有 Skill，先新建或导入一个 SKILL.md。");
  const failed = renderToStaticMarkup(<SkillsView view={view({ listError: "连接失败" })} actions={actions()} preview={false} />);
  expect(failed).toMatch(/role="alert"[^>]*>无法读取 Skill 列表。连接失败/);
  expect(enabledButtons(failed)).toContain("重试");
});

test("the editor labels the three required fields, caps their length and warns about secrets", () => {
  const form: SkillForm = { source: "create", name: "", description: "", body: "" };
  const html = renderToStaticMarkup(<SkillEditor view={view({ form })} actions={actions()} />);
  expect(html).toContain("新建 Skill");
  expect(html).toMatch(/名称<input[^>]*\bmaxLength="60"/);
  expect(html).toMatch(/用途说明<input[^>]*\bmaxLength="500"/);
  expect(html).toMatch(/正文<textarea[^>]*\bmaxLength="12000"/);
  expect(html).toMatch(/<form[^>]*\bnoValidate=""/);
  expect(fields(html).filter((field) => field.includes('aria-required="true"'))).toHaveLength(3);
  expect(html).not.toMatch(/(?<!-)required=""/);
  expect(html).toContain(SECRET_NOTICE);
  expect(enabledButtons(html)).toEqual(["保存", "取消"]);
});

test("an imported preview shows the mandated notice, the warnings and the conflict choices", () => {
  const form: SkillForm = { source: "import", name: "简历与 JD 对照", description: "对照岗位要求", body: "## 方法" };
  const html = renderToStaticMarkup(<SkillEditor
    view={view({ form, warnings: ["已忽略头部中不支持的键「license」。"], conflict: { id: "a", name: "简历与 JD 对照" } })}
    actions={actions()} />);
  expect(html).toContain("导入 SKILL.md");
  expect(html).toContain(IMPORT_NOTICE);
  expect(html).toContain("已忽略头部中不支持的键「license」。");
  expect(html).toContain("已存在同名 Skill「简历与 JD 对照」。");
  expect(enabledButtons(html)).toEqual(["覆盖同名 Skill", "保存", "取消"]);
});

test("validation and save progress are announced and a failed save keeps the values", () => {
  const form: SkillForm = { id: "a", source: "edit", name: "求职顾问", description: "用途", body: "正文" };
  // 校验阶段还没有表单：进度提示放在页面上。
  const validating = renderToStaticMarkup(<SkillsView view={view({ pending: "validating" })} actions={actions()} preview={false} />);
  expect(validating).toContain("正在校验文件…");
  const failed = renderToStaticMarkup(<SkillEditor view={view({ form, formError: "Skill 名称已存在。" })} actions={actions()} />);
  expect(failed).toContain("编辑 Skill");
  expect(failed).toContain("求职顾问");
  expect(failed).toMatch(/role="alert"[^>]*>Skill 名称已存在。/);
  const saving = renderToStaticMarkup(<SkillEditor view={view({ form, pending: "saving" })} actions={actions()} />);
  expect(saving).toContain("保存中…");
  expect(enabledButtons(saving)).toEqual([]);
});

test("a failed list load never shows the empty-state invitation", () => {
  const failed = renderToStaticMarkup(<SkillsView
    view={view({ listError: "连接失败", skills: [], detail: undefined, selectedId: "" })} actions={actions()} preview={false} />);
  expect(failed).toMatch(/role="alert"[^>]*>无法读取 Skill 列表。连接失败/);
  expect(failed).not.toContain("还没有 Skill，先新建或导入一个 SKILL.md。");
});

test("the delete confirmation stays open and locked while the request is in flight", () => {
  const busy = renderToStaticMarkup(
    <SkillDeleteActions view={view({ pending: "deleting" })} cancel={vi.fn()} remove={vi.fn()} />,
  );
  expect(busy).toContain("正在删除…");
  expect(enabledButtons(busy)).toEqual([]);
  const idle = renderToStaticMarkup(
    <SkillDeleteActions view={view()} cancel={vi.fn()} remove={vi.fn()} />,
  );
  expect(enabledButtons(idle)).toEqual(["取消", "删除"]);
});

test("覆盖 disappears once the name no longer matches the conflicting skill", () => {
  const form: SkillForm = { source: "import", name: "简历与 JD 对照", description: "用途", body: "正文" };
  const conflict = { id: "a", name: "简历与 JD 对照" };
  const armed = renderToStaticMarkup(<SkillEditor view={view({ form, conflict })} actions={actions()} />);
  expect(enabledButtons(armed)).toContain("覆盖同名 Skill");
  const renamed = renderToStaticMarkup(
    <SkillEditor view={view({ form: { ...form, name: "简历与 JD 对照（导入）" }, conflict })} actions={actions()} />,
  );
  expect(enabledButtons(renamed)).not.toContain("覆盖同名 Skill");
  expect(renamed).not.toContain("已存在同名 Skill「简历与 JD 对照」。");
  // 改名后另存仍然可用。
  expect(enabledButtons(renamed)).toEqual(["保存", "取消"]);
  // 只是首尾空白不算改名。
  const padded = renderToStaticMarkup(
    <SkillEditor view={view({ form: { ...form, name: " 简历与 JD 对照 " }, conflict })} actions={actions()} />,
  );
  expect(enabledButtons(padded)).toContain("覆盖同名 Skill");
});

test("the dialog wrapper renders nothing until a form is open", () => {
  expect(renderToStaticMarkup(<SkillDialog view={view()} actions={actions()} />)).toBe("");
});

test("example data covers the feature: a skill library and a task carrying its snapshot", () => {
  expect(exampleSkills.length).toBeGreaterThanOrEqual(3);
  const snapshotted = exampleTasks.find(({ skill_snapshot }) => skill_snapshot);
  expect(snapshotted?.skill_name).toBe(snapshotted?.skill_snapshot?.name);
  expect(exampleTasks.some(({ skill_name }) => skill_name === null)).toBe(true);
});
