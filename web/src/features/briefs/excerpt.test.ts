import { expect, test } from "vitest";
import { briefExcerpt, markdownToPlainText } from "./excerpt";

test("summary wins over the markdown fallback", () => {
  const brief = { summary: "一句话摘要。", markdown: "## 正文标题\n\n正文内容。" };
  expect(briefExcerpt(brief)).toBe("一句话摘要。");
});

test("markdown fallback strips headings, emphasis, lists and links", () => {
  const markdown = [
    "## 首版工作流",
    "",
    "从 **本机文件夹** 选择 [PDF](https://example.com/a.pdf)，再生成简报。[S1]",
    "",
    "- 核对片段",
    "- 生成带来源的简报",
    "",
    "1. 第一步",
    "2. 第二步",
    "",
    "> 引用一句原话",
    "",
    "---",
  ].join("\n");
  expect(markdownToPlainText(markdown)).toBe(
    "首版工作流 从 本机文件夹 选择 PDF，再生成简报。 核对片段 生成带来源的简报 第一步 第二步 引用一句原话",
  );
});

test("ordinary hyphens in prose survive the cleaning", () => {
  expect(markdownToPlainText("联系方式见 e-mail 备忘，区间 2024-01 到 2024-06。")).toBe(
    "联系方式见 e-mail 备忘，区间 2024-01 到 2024-06。",
  );
  // 行首的负数 / 普通连字符（后面不是空白）不会被当成列表符号删掉。
  expect(markdownToPlainText("-5 度以下保存")).toBe("-5 度以下保存");
});

test("citation markers, inline code and images reduce to readable text", () => {
  expect(markdownToPlainText("结论 [S2] 与 `字段名` 以及 ![架构图](https://example.com/img.png)。")).toBe(
    "结论 与 字段名 以及 架构图。",
  );
});
