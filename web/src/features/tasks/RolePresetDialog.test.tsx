import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { exampleRolePresets } from "@/features/workspace/examples";
import { RolePresetDialog, RolePresetPanel, type RoleActions } from "./RolePresetDialog";
import type { TaskView } from "./taskFlow";

const view = (overrides: Partial<TaskView> = {}): TaskView => ({
  tasks: [], phase: "idle", planText: "", stepOutputs: {}, busy: false, stale: false,
  roles: exampleRolePresets, roleId: "", roleChosen: false, roleSaving: false, skills: [], skillId: "",
  folders: [], folderId: "", suggestions: [], suggestTotal: 0,
  suggestTruncated: false, suggestLoading: false, checked: [], confirmed: [],
  changes: [], changesBatch: { pending: 0, applied: 0 }, changeChecked: [], changeSkipped: [], changeApplying: false, ...overrides,
});
const actions = (): RoleActions => ({
  retry: vi.fn(), create: vi.fn(), edit: vi.fn(), change: vi.fn(), cancel: vi.fn(),
  save: vi.fn(async () => {}), remove: vi.fn(async () => {}),
});
const text = (html: string) => html.replace(/<svg.*?<\/svg>/gs, "");
// 没有 disabled 的按钮才是可点的。
const enabledButtons = (html: string) => [...text(html).matchAll(/<button(?![^>]*\bdisabled=")[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);
const fields = (html: string) => html.match(/<(?:input|textarea)\b[^>]*>/g) ?? [];

test("with actions the list offers create, edit and delete with named buttons", () => {
  const html = renderToStaticMarkup(<RolePresetPanel view={view()} actions={actions()} />);
  expect(html).toContain('aria-label="编辑角色：求职顾问"');
  expect(html).toContain('aria-label="删除角色：求职顾问"');
  expect(enabledButtons(html)).toEqual(["编辑", "删除", "编辑", "删除", "新建角色"]);
});

test("the form labels both fields, caps their length and warns about secrets", () => {
  const html = renderToStaticMarkup(
    <RolePresetPanel view={view({ roleForm: { id: "role-sample-1", name: "求职顾问", instructions: "比对" } })} actions={actions()} />,
  );
  expect(html).toContain("编辑角色");
  expect(html).toMatch(/名称<input[^>]*\bmaxLength="60"/);
  expect(html).toMatch(/角色指令（System Prompt）<textarea[^>]*\bmaxLength="4000"/);
  expect(html).toContain("请勿在指令中填写密钥或敏感信息，模型可能在输出中复述指令。");
  // 校验只由控制器做：浏览器原生气泡与原生 required 都不要，用户只看到一条提示；
  // 读屏器仍要知道两项必填。
  expect(html).toMatch(/<form[^>]*\bnoValidate=""/);
  expect(html).not.toMatch(/(?<!-)required="/);
  expect(fields(html).filter((field) => field.includes('aria-required="true"'))).toHaveLength(2);
  expect(html).toContain("设为新建任务的默认角色");
  expect(enabledButtons(html)).toEqual(["保存", "取消"]);
});

test("saving locks the form; the load failure with its retry and the API error are announced", () => {
  const html = renderToStaticMarkup(
    <RolePresetPanel view={view({ roleSaving: true, roleError: "角色名称已存在。", rolesError: "连接失败" })} actions={actions()} />,
  );
  expect(html.match(/role="alert"/g)).toHaveLength(2);
  expect(html).toContain("连接失败");
  expect(html).toContain("重试");
  // 重试只是重读列表，保存期间仍可用；其余会改动数据的按钮全部锁住。
  expect(enabledButtons(html)).toEqual(["重试"]);
});

test("the management entry is a named dialog trigger", () => {
  const html = renderToStaticMarkup(<RolePresetDialog view={view()} actions={actions()} />);
  expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>.*管理角色<\/button>/);
});

test("the management list shows the generated avatar for built-in roles and keeps custom icons", () => {
  const roles = [
    { ...exampleRolePresets[0]!, id: "00000000-0000-4000-8000-000000000001", icon: "checklist" },
    { ...exampleRolePresets[1]!, id: "00000000-0000-4000-8000-000000000003", icon: "code" },
  ];
  const html = renderToStaticMarkup(<RolePresetPanel view={view({ roles })} actions={actions()} />);
  expect(html).toContain('src="/avatars/role-001.webp"');
  expect(html).not.toContain("role-003.webp");
});

test("the icon picker offers four named cartoon avatars before the line-art icons", () => {
  const html = renderToStaticMarkup(
    <RolePresetPanel view={view({ roleForm: { id: "role-sample-1", name: "求职顾问", instructions: "比对" } })} actions={actions()} />,
  );
  expect(html).toContain("前四项为卡通头像，也可选下方原线稿图标。");
  expect(html).toContain('aria-label="卡通验收"');
  expect(html).toContain('aria-label="卡通求职"');
  expect(html).toContain('src="/avatars/role-001.webp"');
  expect(html).toContain('src="/avatars/role-004.webp"');
  // 原线稿图标仍可选，且卡通选项排在最前。
  expect(html.indexOf('value="avatar-checklist"')).toBeLessThan(html.indexOf('value="sparkles"'));
  expect(html).toContain('value="checklist"');
  // 原生 radio 组保留键盘选择能力。
  expect(html).toContain('type="radio"');
});

test("editing a built-in role auto-maps its seed icon to the default cartoon with a selected state", () => {
  const html = renderToStaticMarkup(
    <RolePresetPanel
      view={view({ roleForm: { id: "00000000-0000-4000-8000-000000000001", name: "文档验收助手", instructions: "x", icon: "checklist" } })}
      actions={actions()}
    />,
  );
  // 真实默认头像显示为选中项；历史种子值对应的线稿不再勾选。
  expect(html.match(/<input[^>]*value="avatar-checklist"[^>]*>/)?.[0]).toMatch(/checked=""/);
  expect(html.match(/<input[^>]*value="checklist"[^>]*>/)?.[0]).not.toMatch(/checked=""/);
});

test("editing a role saved with a cartoon key keeps that cartoon selected", () => {
  const html = renderToStaticMarkup(
    <RolePresetPanel
      view={view({ roleForm: { id: "role-sample-1", name: "求职顾问", instructions: "比对", icon: "avatar-career" } })}
      actions={actions()}
    />,
  );
  expect(html.match(/<input[^>]*value="avatar-career"[^>]*>/)?.[0]).toMatch(/checked=""/);
});
