import { expect, test } from "vitest";
import { bootTaskDraft, clearTaskDraft, readTaskDraft, TASK_DRAFT_KEY, writeTaskDraft } from "./draft";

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

test("每次改动都写入草稿，重新进入页面时目标与角色都还原", () => {
  const { values, storage } = memory();
  // 空草稿不占位：目标与角色都是空的时候直接删键。
  writeTaskDraft({ goal: "", roleId: "" }, storage);
  expect(values.has(TASK_DRAFT_KEY)).toBe(false);
  writeTaskDraft({ goal: "整理验收记录", roleId: "" }, storage);
  writeTaskDraft({ goal: "整理验收记录", roleId: "r1" }, storage);
  // #/task 卸载后重新挂载：两个值都要回来。
  expect(bootTaskDraft(null, storage)).toEqual({ goal: "整理验收记录", roleId: "r1" });
});

test("卡片目标优先于草稿并写回草稿，角色沿用草稿", () => {
  const { values, storage } = memory();
  writeTaskDraft({ goal: "旧目标", roleId: "r1" }, storage);
  // 卡片只会换目标与 Skill；草稿里的角色不能被丢掉。
  expect(bootTaskDraft("卡片目标", storage)).toEqual({ goal: "卡片目标", roleId: "r1" });
  expect(readTaskDraft(storage)).toEqual({ goal: "卡片目标", roleId: "r1" });
  expect(JSON.parse(values.get(TASK_DRAFT_KEY)!)).toEqual({ goal: "卡片目标", roleId: "r1" });
});

test("缺失或损坏的草稿退化为空，不抛错", () => {
  const { values, storage } = memory();
  expect(bootTaskDraft(null, storage)).toBeNull();
  values.set(TASK_DRAFT_KEY, "{not json");
  expect(readTaskDraft(storage)).toBeNull();
  values.set(TASK_DRAFT_KEY, JSON.stringify({ goal: 42 }));
  expect(readTaskDraft(storage)).toBeNull();
  // 没有 storage（预览/无痕环境）也不能炸。
  expect(bootTaskDraft(null, undefined)).toBeNull();
});

test("清空草稿后下次进入从空表单开始", () => {
  const { storage } = memory();
  writeTaskDraft({ goal: "整理验收记录", roleId: "r1" }, storage);
  clearTaskDraft(storage);
  expect(bootTaskDraft(null, storage)).toBeNull();
});
