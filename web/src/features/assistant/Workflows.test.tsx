import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { TASK_GOAL_KEY, WorkflowCards, recommendedRole, workflows, writeTaskHandoff } from "./Workflows";
import { SEED_SKILL_IDS } from "@/features/skills/api";
import { exampleRolePresets } from "@/features/workspace/examples";

function memory() {
  const values = new Map<string, string>();
  return {
    values,
    storage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    },
  };
}

test("the three cards point at their seeded skills and keep their role tags", () => {
  expect(workflows.map(({ skill }) => skill)).toEqual([SEED_SKILL_IDS.acceptance, SEED_SKILL_IDS.architecture, SEED_SKILL_IDS.resume]);
  expect(workflows.map(({ roleTag }) => roleTag)).toEqual(["文档验收", "架构分析", "求职辅导"]);
  const html = renderToStaticMarkup(<WorkflowCards />);
  for (const { title, roleTag, goal } of workflows) {
    expect(html).toContain(title);
    expect(html).toContain(roleTag);
    expect(goal.length).toBeGreaterThan(0);
  }
  expect(html.match(/<button/g)).toHaveLength(3);
});

test("using a card stages both the goal and the seeded skill id", () => {
  const { values, storage } = memory();
  writeTaskHandoff("整理验收记录", SEED_SKILL_IDS.acceptance, storage);
  expect(values.get(TASK_GOAL_KEY)).toBe("整理验收记录");
  expect(values.get("mini-paw:task-skill")).toBe(SEED_SKILL_IDS.acceptance);
});

test("the card role recommendation yields to a role the user chose explicitly", () => {
  const tagged = [{ ...exampleRolePresets[0]!, id: "r1", tag: "文档验收" }];
  expect(recommendedRole(tagged, "文档验收", false)).toBe("r1");
  expect(recommendedRole(tagged, "文档验收", true)).toBeUndefined();
  expect(recommendedRole(tagged, "未匹配", false)).toBeUndefined();
});
