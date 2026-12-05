import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { RoleAvatar, RoleIcon, builtinRoleAvatar, pickerIconKey, pickerStoredKey } from "./roleIcons";

// 内置角色稳定 ID 来自 server/storage/migrations（014/027）。
const BUILTIN_IDS = {
  documentReview: "00000000-0000-4000-8000-000000000001",
  architecture: "00000000-0000-4000-8000-000000000002",
  careerCoach: "00000000-0000-4000-8000-000000000003",
  columnEditor: "00000000-0000-4000-8000-000000000004",
};

test("built-in roles with their seed icon (or none) resolve to the generated avatar", () => {
  expect(builtinRoleAvatar({ id: BUILTIN_IDS.documentReview, icon: "checklist" })).toBe("/avatars/role-001.webp");
  expect(builtinRoleAvatar({ id: BUILTIN_IDS.architecture, icon: "architecture" })).toBe("/avatars/role-002.webp");
  expect(builtinRoleAvatar({ id: BUILTIN_IDS.careerCoach, icon: "career" })).toBe("/avatars/role-003.webp");
  expect(builtinRoleAvatar({ id: BUILTIN_IDS.columnEditor, icon: "writing" })).toBe("/avatars/role-004.webp");
  expect(builtinRoleAvatar({ id: BUILTIN_IDS.columnEditor })).toBe("/avatars/role-004.webp");
});

test("a customized icon on a built-in role wins over the generated avatar", () => {
  expect(builtinRoleAvatar({ id: BUILTIN_IDS.careerCoach, icon: "code" })).toBeUndefined();
});

test("generic and custom roles never get a generated avatar", () => {
  expect(builtinRoleAvatar({ id: "role-user-made", icon: "checklist" })).toBeUndefined();
  expect(builtinRoleAvatar({ id: "", icon: "sparkles" })).toBeUndefined();
});

test("dedicated cartoon icon keys render their WebP everywhere", () => {
  // 自定义角色选卡通 key 后，侧栏 / 管理列表 / 任务已选状态统一显示对应头像。
  expect(renderToStaticMarkup(<RoleAvatar role={{ id: "role-user-made", icon: "avatar-career" }} />))
    .toContain('src="/avatars/role-003.webp"');
  // 内置角色显式选卡通 key 同样命中；其自身槽位的 key 与默认头像一致。
  expect(renderToStaticMarkup(<RoleAvatar role={{ id: BUILTIN_IDS.documentReview, icon: "avatar-checklist" }} />))
    .toContain('src="/avatars/role-001.webp"');
  expect(renderToStaticMarkup(<RoleAvatar role={{ id: BUILTIN_IDS.documentReview, icon: "avatar-career" }} />))
    .toContain('src="/avatars/role-003.webp"');
});

test("pickerIconKey auto-maps the built-in seed icon to its default cartoon and restores explicit line-art", () => {
  // 历史种子值与空值都显示真实默认头像（自动映射为卡通选项）。
  expect(pickerIconKey("checklist", BUILTIN_IDS.documentReview)).toBe("avatar-checklist");
  expect(pickerIconKey("", BUILTIN_IDS.documentReview)).toBe("avatar-checklist");
  // 显式换回线稿的落库值还原为线稿选项，避免重开又跳回卡通。
  expect(pickerIconKey("svg-checklist", BUILTIN_IDS.documentReview)).toBe("checklist");
  // 自定义角色与已改图标的内置角色不受自动映射影响。
  expect(pickerIconKey("", "role-user-made")).toBe("sparkles");
  expect(pickerIconKey("code", BUILTIN_IDS.careerCoach)).toBe("code");
  // 保存卡通 key 再打开仍勾选同一卡通选项（保存后重开 / 刷新一致）。
  expect(pickerIconKey("avatar-writing", "role-user-made")).toBe("avatar-writing");
});

test("pickerStoredKey only prefixes the built-in role's own seed line-art", () => {
  expect(pickerStoredKey("checklist", BUILTIN_IDS.documentReview)).toBe("svg-checklist");
  expect(pickerStoredKey("avatar-checklist", BUILTIN_IDS.documentReview)).toBe("avatar-checklist");
  expect(pickerStoredKey("code", BUILTIN_IDS.documentReview)).toBe("code");
  expect(pickerStoredKey("checklist", "role-user-made")).toBe("checklist");
});

test("RoleIcon resolves svg-prefixed values back to their line-art icon", () => {
  expect(renderToStaticMarkup(<RoleIcon icon="svg-checklist" />))
    .toBe(renderToStaticMarkup(<RoleIcon icon="checklist" />));
});

test("RoleAvatar renders a decorative image for untouched built-ins and the icon otherwise", () => {
  const avatar = renderToStaticMarkup(<RoleAvatar role={{ id: BUILTIN_IDS.documentReview, icon: "checklist" }} />);
  expect(avatar).toContain('src="/avatars/role-001.webp"');
  expect(avatar).toContain('alt=""');
  const customized = renderToStaticMarkup(<RoleAvatar role={{ id: BUILTIN_IDS.documentReview, icon: "data" }} />);
  expect(customized).not.toContain("<img");
  expect(customized).toContain("<svg");
  const generic = renderToStaticMarkup(<RoleAvatar role={{ id: "role-user-made" }} />);
  expect(generic).not.toContain("<img");
  expect(generic).toContain("<svg");
});
