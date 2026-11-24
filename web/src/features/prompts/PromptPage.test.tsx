import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { PromptList, PromptPage } from "./PromptPage";
import type { Prompt } from "./api";

function prompt(overrides: Partial<Prompt> = {}): Prompt {
  return {
    id: "p1", name: "周报整理", content: "把本周记录整理成周报。", tags: ["写作"],
    created_at: "2026-01-01T00:00:00", updated_at: "2026-01-01T00:00:00",
    ...overrides,
  };
}

test("preview renders example prompts with disabled actions and never fetches", () => {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  try {
    const html = renderToStaticMarkup(<PromptPage preview />);
    expect(html).toContain("周报整理");
    expect(html).toContain("新建模板");
    expect(html).toContain("发送到 AI 助手");
    expect(html).toContain("编辑");
    expect(html).toContain("删除");
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('disabled=""');
    expect(fetchSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
  }
});

test("prompt list shows name, tags and truncates long content", () => {
  const content = "把本周的记录整理成一份简明周报，先列进展，再写遇到的问题，最后给出下周计划。".repeat(3);
  const html = renderToStaticMarkup(
    <PromptList prompts={[prompt({ content, tags: ["写作", "周报"] })]} preview={false}
      onBring={() => {}} onEdit={() => {}} onDelete={() => {}} />,
  );
  expect(html).toContain("周报整理");
  expect(html).toContain("写作");
  expect(html).toContain(`${content.slice(0, 60)}…`);
  expect(html).not.toContain(content);
  expect(html).not.toContain('disabled=""');
});
