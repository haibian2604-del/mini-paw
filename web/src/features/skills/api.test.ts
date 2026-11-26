import { expect, test } from "vitest";
import { exportUrl, MAX_SKILL_BYTES, readSkillFile, SKILL_FILE_NOT_UTF8, SKILL_FILE_TOO_LARGE, sortSkills, TASK_SKILL_KEY, takePendingSkill } from "./api";
import type { Skill } from "./api";

const enc = new TextEncoder();

function importFile(text: string) {
  const bytes = enc.encode(text);
  return { size: bytes.byteLength, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
}

test("readSkillFile decodes UTF-8 text, with or without a BOM", async () => {
  expect(await readSkillFile(importFile("---\nname: 验收\n---\n正文"))).toBe("---\nname: 验收\n---\n正文");
  expect(await readSkillFile(importFile("\ufeff---\nname: 验收\n---\n正文"))).toBe("---\nname: 验收\n---\n正文");
});

test("readSkillFile rejects oversized files before reading them and non-UTF-8 bytes", async () => {
  let read = false;
  const reading = { size: MAX_SKILL_BYTES + 1, arrayBuffer: async () => { read = true; return new ArrayBuffer(0); } };
  await expect(readSkillFile(reading)).rejects.toThrow(SKILL_FILE_TOO_LARGE);
  expect(read).toBe(false);
  const broken = { size: 1, arrayBuffer: async () => new Uint8Array([0xff]).buffer };
  await expect(readSkillFile(broken)).rejects.toThrow(SKILL_FILE_NOT_UTF8);
});

test("exportUrl points at the markdown download and encodes the id", () => {
  expect(exportUrl("abc-123")).toBe("/api/skills/abc-123/export");
  expect(exportUrl("a b/c")).toBe("/api/skills/a%20b%2Fc/export");
});

test("sortSkills mirrors the API order: newest updated first, id as the tie-breaker", () => {
  const at = (id: string, updated_at: string): Skill => ({ id, name: id, description: id, body: id, created_at: updated_at, updated_at });
  const sorted = sortSkills([at("a", "2026-01-01T00:00:00"), at("c", "2026-01-02T00:00:00"), at("b", "2026-01-01T00:00:00")]);
  expect(sorted.map(({ id }) => id)).toEqual(["c", "b", "a"]);
});

test("the pending skill handoff is consumed, so a reload does not reselect it", () => {
  const storage = new Map<string, string>();
  const fake = { getItem: (key: string) => storage.get(key) ?? null, removeItem: (key: string) => { storage.delete(key); } };
  expect(takePendingSkill(fake)).toBeNull();
  storage.set(TASK_SKILL_KEY, "skill-1");
  expect(takePendingSkill(fake)).toBe("skill-1");
  expect(storage.has(TASK_SKILL_KEY)).toBe(false);
  expect(takePendingSkill(fake)).toBeNull();
});
