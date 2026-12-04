import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { RoleAvatar, builtinRoleAvatar } from "./roleIcons";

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
