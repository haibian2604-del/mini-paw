import { ClipboardCheck, FileText, GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RolePreset } from "@/features/tasks/api";
import { SEED_SKILL_IDS } from "@/features/skills/api";

// 三张卡片对应迁移写入的三个初始化 Skill；ID 与 server/skills/__init__.py 一致。
export const workflows = [
  { title: "基于本机资料生成验收简报", summary: "核对验收项，整理证据、缺口和行动清单。", icon: ClipboardCheck, roleTag: "文档验收",
    skill: SEED_SKILL_IDS.acceptance,
    goal: "基于我随后确认的本机资料，核对各项验收标准与证据，区分已通过、待验证和阻塞项，输出简报与后续行动清单。" },
  { title: "GitHub 仓库架构深度调研", summary: "从 README 与架构文档梳理模块和取舍。", icon: GitBranch, roleTag: "架构分析",
    skill: SEED_SKILL_IDS.architecture,
    goal: "基于我随后确认的仓库 README 与架构资料，梳理核心模块、入口、数据流与设计取舍，列出可借鉴做法及待验证问题。" },
  { title: "岗位 JD 与简历定制优化", summary: "对照岗位要求，提炼亮点并定位缺口。", icon: FileText, roleTag: "求职辅导",
    skill: SEED_SKILL_IDS.resume,
    goal: "基于我随后确认的岗位 JD 与简历，逐条比对关键要求和简历证据，给出匹配亮点、能力缺口和可核实的简历修改建议。" },
];

// 卡片按标签推荐角色；用户显式选过角色时不再改动。
export function recommendedRole(roles: RolePreset[], roleTag: string, roleChosen: boolean): string | undefined {
  if (roleChosen) return undefined;
  return roles.find((role) => role.tag === roleTag)?.id;
}

// 卡片只在任务页渲染：点击直接把目标、角色标签和初始化 Skill 交给页面表单。
export function WorkflowCards({ onUse, preferredTag }: { onUse: (goal: string, roleTag: string, skillId: string) => void; preferredTag?: string }) {
  const ordered = [...workflows].sort((a, b) => Number(b.roleTag === preferredTag) - Number(a.roleTag === preferredTag));
  return <div className="grid gap-3 sm:grid-cols-3">{ordered.map(({ title, summary, icon: Icon, goal, roleTag, skill }) =>
    <Button key={title} variant="outline" className="h-auto flex-col items-start justify-start gap-2 rounded-2xl bg-white p-4 text-left whitespace-normal"
      onClick={() => onUse(goal, roleTag, skill)}>
      <Icon className="text-primary" />
      <span className="font-medium leading-snug">{title}</span>
      <span className="text-xs font-normal leading-relaxed text-muted-foreground">{summary}</span>
      <span className="mt-auto text-xs font-normal text-muted-foreground">{roleTag}</span>
    </Button>)}</div>;
}
