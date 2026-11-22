import type { ConfirmedSource } from "@/features/documents/SourcePicker";

export const exampleDocuments = [
  { name: "产品设计访谈.pdf", format: "pdf", text: "首版以本机资料和可追溯简报为主。用户希望先核对片段，再发送给模型。" },
  { name: "工作站需求笔记.md", format: "md", text: "## 验收关注点\n文件留在原目录，生成的简报带来源，可从浏览器下载 Markdown。" },
  { name: "本周学习记录.md", format: "md", text: "本周复习了可访问的表单和键盘操作。" },
] as const;

export type Brief = {
  status?: "running" | "completed" | "failed" | "cancelled";
  errorCode?: string | null;
  example?: boolean;
  id: string;
  title: string;
  date: string;
  sources: Pick<ConfirmedSource, "source_id" | "name">[];
  markdown: string;
};

export const exampleBrief: Brief = {
  id: "sample",
  example: true,
  title: "个人工作站需求整理",
  date: "2026-11-22T12:00:00",
  sources: exampleDocuments.slice(0, 2).map(({ name }, index) => ({ name, source_id: `S${index + 1}` })),
  markdown: "## 首版工作流\n\n从本机文件夹选择 PDF 或 Markdown，核对本轮片段，再生成带来源的简报。[S1]\n\n## 验收关注点\n\n浏览器可下载 Markdown，历史详情保留正文和来源。[S2]",
};
exampleBrief.markdown = briefMarkdown(exampleBrief);

export function briefMarkdown(brief: Brief) {
  const index = brief.sources.map(({ source_id, name }) => `- [${source_id}] ${name}`).join("\n");
  return `${brief.markdown}\n\n## 来源\n\n${index}\n`;
}
