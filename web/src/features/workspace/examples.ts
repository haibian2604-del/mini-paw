import type { ChatSession } from "@/features/chat/api";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import type { Prompt } from "@/features/prompts/api";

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

export const exampleChatSessions: ChatSession[] = [
  {
    id: "chat-sample-1",
    title: "工作站选型讨论",
    created_at: "2026-11-22T10:00:00",
    updated_at: "2026-11-22T10:06:00",
    turns: [
      {
        id: "chat-turn-1", session_id: "chat-sample-1", request_id: "chat-request-1",
        user_text: "帮我整理工作站选型的核心需求。",
        assistant_text: "## 核心需求\n\n- 本机资料留在原目录，仅发送确认过的片段\n- 生成结果带来源，可回查 [S2]\n\n请先核对要用于本轮的材料。",
        status: "completed", error_code: null, model_id: "example-model",
        source_names: ["工作站需求笔记.md"],
        created_at: "2026-11-22T10:01:00", finished_at: "2026-11-22T10:02:00",
      },
      {
        id: "chat-turn-2", session_id: "chat-sample-1", request_id: "chat-request-2",
        user_text: "再对比一下静音机箱的选项。",
        assistant_text: null, status: "cancelled", error_code: null, model_id: "example-model",
        source_names: [],
        created_at: "2026-11-22T10:04:00", finished_at: "2026-11-22T10:05:00",
      },
    ],
  },
  { id: "chat-sample-2", title: "面试复盘", created_at: "2026-11-22T11:00:00", updated_at: "2026-11-22T11:12:00" },
];

export const examplePrompts: Prompt[] = [
  {
    id: "prompt-sample-1", name: "周报整理", tags: ["写作", "周报"],
    content: "把本周的记录整理成一份简明周报：先列进展，再写遇到的问题，最后给出下周计划，语气平实，不超过 500 字。",
    created_at: "2026-11-22T09:00:00", updated_at: "2026-11-22T09:00:00",
  },
  {
    id: "prompt-sample-2", name: "SQL 解释", tags: ["sql", "数据库"],
    content: "逐行解释这段 SQL 的作用，指出可能的全表扫描与索引缺失，并给出改写建议。",
    created_at: "2026-11-22T09:05:00", updated_at: "2026-11-22T09:05:00",
  },
  {
    id: "prompt-sample-3", name: "面试复盘", tags: ["求职"],
    content: "根据本次面试的问题与我的回答，指出可以改进的三点。",
    created_at: "2026-11-22T09:10:00", updated_at: "2026-11-22T09:10:00",
  },
];

export function briefMarkdown(brief: Brief) {
  const index = brief.sources.map(({ source_id, name }) => `- [${source_id}] ${name}`).join("\n");
  return `${brief.markdown}\n\n## 来源\n\n${index}\n`;
}
