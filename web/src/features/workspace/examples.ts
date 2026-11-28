import type { ChatSession } from "@/features/chat/api";
import type { DailyArchiveEntry, DailyReport } from "@/features/daily/api";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import type { Prompt } from "@/features/prompts/api";
import type { Skill } from "@/features/skills/api";
import type { RolePreset, TaskDetail } from "@/features/tasks/api";
import type { TrendingFeed } from "@/features/trending/api";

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

export const exampleDailyReport: DailyReport = {
  date: "2026-11-24",
  generatedAt: "2026-11-24T09:00:00+08:00",
  lead: {
    title: "多智能体协作从演示走向生产：编排框架成为新的竞争焦点",
    leadParagraph: "过去一周，多家厂商与开源社区相继发布智能体编排框架，围绕任务拆分、工具调用与结果校验的标准化展开竞争。",
  },
  sections: [
    {
      label: "模型与基准",
      items: [
        {
          id: "d1", title: "推理模型评测新基准发布，长程任务表现差距拉大",
          summary: "新基准覆盖多步工具调用场景，头部模型完成率领先开源模型约 20 个百分点。",
          source: { id: "s1", name: "AIHOT 研究组" },
          links: { aihot: "https://aihot.news/", original: "https://aihot.news/" },
        },
        {
          id: "d2", title: "多语言理解榜单刷新，中文场景首次登顶",
          summary: "新版榜单引入中文长文档问答子集，登顶模型在检索增强场景同样保持领先。",
          source: { id: "s2", name: "机器之心" },
          links: { aihot: "https://aihot.news/", original: null },
        },
      ],
    },
    {
      label: "开源项目",
      items: [
        {
          id: "d3", title: "轻量智能体编排框架获千星，专注本机运行",
          summary: "项目主打零依赖与本机优先，提供声明式任务图与内置重试策略。",
          source: { id: "s3", name: "GitHub Trending" },
          links: { aihot: "https://aihot.news/", original: null },
        },
        {
          id: "d4", title: "本地向量数据库发布 2.0，写入吞吐翻倍",
          summary: "2.0 版本重写存储引擎，支持与主流推理框架的零拷贝集成。",
          source: { id: "s4", name: "开源中国" },
          links: { aihot: null, original: null },
        },
      ],
    },
  ],
  flashes: [
    { title: "某头部云厂商宣布推理价格下调 30%", source: { name: "财新科技" }, links: { aihot: "https://aihot.news/", original: null }, publishedAt: "2026-11-23T00:12:00.000Z" },
    { title: "欧盟 AI 法案配套细则进入最后磋商", source: { name: "路透社" }, links: { aihot: "https://aihot.news/", original: null }, publishedAt: "2026-11-22T23:56:00.000Z" },
    { title: "国内首个医疗大模型评测平台上线", source: { name: "健康界" }, links: { aihot: "https://aihot.news/", original: null }, publishedAt: "2026-11-22T23:40:00.000Z" },
  ],
  highlights: [
    {
      title: "智能体工作流进入企业采购清单",
      summary: "多家企业将编排框架纳入年度采购，工具调用稳定性成为核心指标。",
      source: { name: "AIHOT 研究组" },
      links: { aihot: "https://aihot.news/", original: null },
    },
    { title: "边缘设备推理能力持续增强" },
  ],
  links: { aihot: "https://aihot.news/" },
  attribution: { name: "AIHOT 日报", url: "https://aihot.news/" },
};

/** 预览固定展示日榜（周期按钮在预览中禁用）。 */
export const exampleTrendingFeed: TrendingFeed = { since: "daily", fetched_at: "2026-11-25T01:30:00+00:00", stale: false, items: [
    { full_name: "openvector/agent-graph", url: "https://github.com/openvector/agent-graph", description: "轻量多智能体编排框架：声明式任务图、内置重试，专注本机运行。", language: "Python", stars: 12840, stars_gained: 1243 },
    { full_name: "mira-labs/quat-llm", url: "https://github.com/mira-labs/quat-llm", description: "把 7B 模型量化到 4 位并在消费级显卡上推理的命令行工具。", language: "Rust", stars: 8621, stars_gained: 986 },
    { full_name: "tidewave/tidewave", url: "https://github.com/tidewave/tidewave", description: "终端里的 HTTP 客户端，支持保存请求集合与对比响应差异。", language: "Go", stars: 4310, stars_gained: 612 },
    { full_name: "paperkit/ocr-lite", url: "https://github.com/paperkit/ocr-lite", description: "离线 OCR 引擎，针对中文票据做了微调。", language: "C++", stars: 15932, stars_gained: 540 },
    { full_name: "solstice-ui/solstice", url: "https://github.com/solstice-ui/solstice", description: "不依赖运行时的 React 无样式组件集合。", language: "TypeScript", stars: 2774, stars_gained: 388 },
  ] };

export const exampleDailyArchive: DailyArchiveEntry[] = [
  { date: "2026-11-21", leadTitle: "端侧模型周：手机厂商集体押注本地推理", leadParagraph: null, links: { aihot: "https://aihot.news/" } },
  { date: "2026-11-20", leadTitle: "视频生成模型进入秒级时代", leadParagraph: null, links: { aihot: "https://aihot.news/" } },
  { date: "2026-11-19", leadTitle: null, leadParagraph: null, links: { aihot: "https://aihot.news/" } },
];
