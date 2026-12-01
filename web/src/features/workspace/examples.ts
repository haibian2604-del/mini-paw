import type { ChatSession } from "@/features/chat/api";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import type { Prompt } from "@/features/prompts/api";
import type { Skill } from "@/features/skills/api";
import type { RolePreset, TaskDetail } from "@/features/tasks/api";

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
  finishedAt?: string | null;
  sources: (Pick<ConfirmedSource, "source_id" | "name"> & { format?: string; excerpt?: string })[];
  summary?: string;
  markdown: string;
};

export const exampleBrief: Brief = {
  id: "sample",
  example: true,
  title: "个人工作站需求整理",
  date: "2026-11-22T12:00:00",
  sources: exampleDocuments.slice(0, 2).map(({ name, format, text }, index) => ({ name, format, excerpt: text, source_id: `S${index + 1}` })),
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

export const exampleTasks: TaskDetail[] = [
  {
    id: "task-sample-1", request_id: "task-request-1", goal: "整理本周工作站验收记录，产出一份可分享的总结。",
    status: "completed", error_code: null, model_id: "example-model", model_profile_id: null, source_names: ["工作站需求笔记.md"],
    role_name: null, skill_name: null, skill_snapshot: null,
    result: "## 验收总结\n\n- 资料留在原目录，只发送确认过的片段 [S1]\n- 简报带来源，可从浏览器下载\n\n下周补上停止与恢复的验收。",
    created_at: "2026-11-24T09:00:00", started_at: "2026-11-24T09:02:00", finished_at: "2026-11-24T09:05:00",
    steps: [
      {
        id: "task-step-1", step_index: 1, title: "提炼验收要点", description: "从确认的资料片段中提炼三条验收关注点。",
        status: "completed", output: "- 片段须先确认再发送\n- 简报带来源\n- 历史可回查",
      },
      {
        id: "task-step-2", step_index: 2, title: "撰写总结", description: "整合要点，写成面向读者的总结。",
        status: "completed", output: "## 验收总结\n\n- 资料留在原目录，只发送确认过的片段 [S1]\n- 简报带来源，可从浏览器下载\n\n下周补上停止与恢复的验收。",
      },
    ],
  },
  {
    id: "task-sample-2", request_id: "task-request-2", goal: "对比两款静音机箱并给出选购建议。",
    status: "awaiting_confirmation", error_code: null, model_id: "example-model", model_profile_id: null, source_names: [], result: null,
    role_name: "选购顾问",
    skill_name: "候选对比清单",
    skill_snapshot: {
      name: "候选对比清单", description: "按参数逐项对比候选产品，说明取舍。",
      body: "## 对照方法\n\n1. 按噪音、散热和价格列出差异。\n2. 结合使用场景给出建议，并说明取舍。",
    },
    created_at: "2026-11-24T10:00:00", started_at: null, finished_at: null,
    steps: [
      { id: "task-step-3", step_index: 1, title: "整理参数对比", description: "按噪音、散热和价格列出两款机箱的差异。", status: "pending", output: null },
      { id: "task-step-4", step_index: 2, title: "给出选购建议", description: "结合使用场景说明各自适合的人群。", status: "pending", output: null },
    ],
  },
];

export const exampleSkills: Skill[] = [
  {
    id: "skill-sample-1", name: "基于本机资料生成验收简报", description: "核对验收项，整理证据、缺口和行动清单。",
    body: "# 基于本机资料生成验收简报\n\n## 逐项核对\n\n1. 为每条验收标准编号，并提炼判定条件。\n2. 在用户确认的资料中查找证据，记下出处。\n3. 结论写通过、待验证或阻塞。",
    created_at: "2026-11-23T08:30:00", updated_at: "2026-11-23T08:30:00",
  },
  {
    id: "skill-sample-2", name: "GitHub 仓库架构深度调研", description: "从 README 与架构文档梳理模块和取舍。",
    body: "# GitHub 仓库架构深度调研\n\n## 方法\n\n1. 从 README 找入口与快速上手路径。\n2. 列出核心模块、数据流与依赖边界。\n3. 记录设计取舍与可借鉴做法。",
    created_at: "2026-11-23T08:35:00", updated_at: "2026-11-23T08:35:00",
  },
  {
    id: "skill-sample-3", name: "岗位 JD 与简历定制优化", description: "对照岗位要求，提炼亮点并定位缺口。",
    body: "# 岗位 JD 与简历定制优化\n\n## 方法\n\n1. 拆解岗位 JD 的关键要求。\n2. 在简历中找对应证据。\n3. 给出可核实的修改建议。",
    created_at: "2026-11-23T08:40:00", updated_at: "2026-11-23T08:40:00",
  },
  {
    id: "skill-sample-4", name: "候选对比清单", description: "按参数逐项对比候选产品，说明取舍。",
    body: "# 候选对比清单\n\n## 对照方法\n\n1. 按噪音、散热和价格列出差异。\n2. 结合使用场景给出建议，并说明取舍。",
    created_at: "2026-11-23T08:45:00", updated_at: "2026-11-23T08:45:00",
  },
];

export const exampleRolePresets: RolePreset[] = [
  {
    id: "role-sample-1", name: "求职顾问",
    instructions: "逐条比对岗位要求与简历证据，指出匹配亮点、能力缺口和可核实的修改建议。",
    created_at: "2026-11-23T09:00:00", updated_at: "2026-11-23T09:00:00",
  },
  {
    id: "role-sample-2", name: "选购顾问",
    instructions: "对比候选产品的关键参数，结合使用场景说明取舍，给出适合不同人群的建议。",
    created_at: "2026-11-23T09:05:00", updated_at: "2026-11-23T09:05:00",
  },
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
