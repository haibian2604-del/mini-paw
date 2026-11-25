import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { exampleRolePresets } from "@/features/workspace/examples";
import { RolePresetDialog, RolePresetPanel, type RoleActions } from "./RolePresetDialog";
import type { TaskView } from "./taskFlow";

const view = (overrides: Partial<TaskView> = {}): TaskView => ({
  tasks: [], phase: "idle", planText: "", stepOutputs: {}, busy: false, stale: false,
  roles: exampleRolePresets, roleId: "", roleSaving: false, ...overrides,
});
const actions = (): RoleActions => ({
  retry: vi.fn(), create: vi.fn(), edit: vi.fn(), change: vi.fn(), cancel: vi.fn(),
  save: vi.fn(async () => {}), remove: vi.fn(async () => {}),
});
const text = (html: string) => html.replace(/<svg.*?<\/svg>/gs, "");
// 没有 disabled 的按钮才是可点的：预览/只读模式下必须一个都没有。
const enabledButtons = (html: string) => [...text(html).matchAll(/<button(?![^>]*\bdisabled=")[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]);
const fields = (html: string) => html.match(/<(?:input|textarea)\b[^>]*>/g) ?? [];

test("without actions the list is read-only: example roles are shown and nothing can be changed", () => {
  const html = renderToStaticMarkup(<RolePresetPanel view={view()} />);
  expect(html).toContain("求职顾问");
  expect(html).toContain("选购顾问");
  expect(fields(html)).toEqual([]);
  expect(enabledButtons(html)).toEqual([]);
  expect(html.match(/<button/g)).toHaveLength(5); // 编辑 ×2、删除 ×2、新建角色，全部禁用
});

test("without actions the open form keeps its inputs disabled", () => {
  const html = renderToStaticMarkup(<RolePresetPanel view={view({ roleForm: { name: "求职顾问", instructions: "比对" } })} />);
  expect(fields(html)).toHaveLength(2);
  expect(fields(html).every((tag) => /\bdisabled="/.test(tag))).toBe(true);
  expect(enabledButtons(html)).toEqual([]);
});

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
  expect(html).toMatch(/指令<textarea[^>]*\bmaxLength="4000"/);
  expect(html).toContain("请勿在指令中填写密钥或敏感信息，模型可能在输出中复述指令。");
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
