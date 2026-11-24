import { expect, test, vi } from "vitest";
import { CHAT_DRAFT_KEY } from "@/features/chat/api";
import { bringToChat, CHAT_HANDOFF_KEY, filterPrompts, normalizeTags, type Prompt } from "./api";

function prompt(overrides: Partial<Prompt> = {}): Prompt {
  return {
    id: "p1", name: "周报整理", content: "把本周记录整理成周报。", tags: ["写作"],
    created_at: "2026-01-01T00:00:00", updated_at: "2026-01-01T00:00:00",
    ...overrides,
  };
}

test("normalizeTags strips, drops empties, dedupes in order and caps at 10", () => {
  expect(normalizeTags([" 写作 ", "  ", "周报", "写作", ""])).toEqual(["写作", "周报"]);
  const many = Array.from({ length: 11 }, (_, index) => `标签${index + 1}`);
  expect(normalizeTags(many)).toEqual(many.slice(0, 10));
});

test("filterPrompts matches name or tag case-insensitively; empty q returns all", () => {
  const list = [
    prompt(),
    prompt({ id: "p2", content: "检查数据库正文", name: "数据库复查", tags: ["sql", "数据库"] }),
    prompt({ id: "p3", content: "记录复盘", name: "面试复盘", tags: ["求职"] }),
  ];
  expect(filterPrompts(list, "  ")).toEqual(list);
  expect(filterPrompts(list, "周报")).toEqual([list[0]]);
  expect(filterPrompts(list, "检查数据库正文")).toEqual([list[1]]);
  expect(filterPrompts(list, "SQL")).toEqual([list[1]]);
  expect(filterPrompts(list, "求职")).toEqual([list[2]]);
  expect(filterPrompts(list, "不存在的关键词")).toEqual([]);
});

test("bringToChat writes the chat draft and handoff flag, then navigates to /chat", () => {
  const store = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  });
  vi.stubGlobal("location", { hash: "" });
  try {
    bringToChat("模板正文");
    expect(store.get(CHAT_DRAFT_KEY)).toBe("模板正文");
    expect(store.get(CHAT_HANDOFF_KEY)).toBe("1");
    expect(location.hash).toBe("/chat");
  } finally {
    vi.unstubAllGlobals();
  }
});
