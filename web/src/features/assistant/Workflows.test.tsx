import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { WorkflowCards, recommendedRole, workflows } from "./Workflows";

test("shows the matching role workflow first", () => {
  const html = renderToStaticMarkup(<WorkflowCards preferredTag="架构分析" onUse={() => {}} />);
  expect(html.indexOf("GitHub 仓库架构深度调研")).toBeLessThan(html.indexOf("基于本机资料生成验收简报"));
});
import { SEED_SKILL_IDS } from "@/features/skills/api";
import { exampleRolePresets } from "@/features/workspace/examples";

test("the three cards point at their seeded skills and keep their role tags", () => {
  expect(workflows.map(({ skill }) => skill)).toEqual([SEED_SKILL_IDS.acceptance, SEED_SKILL_IDS.architecture, SEED_SKILL_IDS.resume]);
  expect(workflows.map(({ roleTag }) => roleTag)).toEqual(["文档验收", "架构分析", "求职辅导"]);
  const html = renderToStaticMarkup(<WorkflowCards onUse={() => {}} />);
  for (const { title, roleTag, goal } of workflows) {
    expect(html).toContain(title);
    expect(html).toContain(roleTag);
    expect(goal.length).toBeGreaterThan(0);
  }
  expect(html.match(/<button/g)).toHaveLength(3);
});

test("the card role recommendation yields to a role the user chose explicitly", () => {
  const tagged = [{ ...exampleRolePresets[0]!, id: "r1", tag: "文档验收" }];
  expect(recommendedRole(tagged, "文档验收", false)).toBe("r1");
  expect(recommendedRole(tagged, "文档验收", true)).toBeUndefined();
  expect(recommendedRole(tagged, "未匹配", false)).toBeUndefined();
});
