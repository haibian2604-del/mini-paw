import { ClipboardCheck, FileText, GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { RolePreset } from "@/features/tasks/api";
import { SEED_SKILL_IDS, TASK_SKILL_KEY } from "@/features/skills/api";

export const TASK_GOAL_KEY = "mini-paw:task-goal";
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

type HandoffStorage = Pick<Storage, "setItem">;

// 卡片交接：目标沿用既有键，Skill 只写待选 ID，由 /task 消费并向服务端确认。
export function writeTaskHandoff(goal: string, skillId: string, storage: HandoffStorage = sessionStorage): void {
  storage.setItem(TASK_GOAL_KEY, goal);
  storage.setItem(TASK_SKILL_KEY, skillId);
}

// 卡片按标签推荐角色；用户显式选过角色时不再改动。
export function recommendedRole(roles: RolePreset[], roleTag: string, roleChosen: boolean): string | undefined {
  if (roleChosen) return undefined;
  return roles.find((role) => role.tag === roleTag)?.id;
}

export function WorkflowCards({ onUse }: { onUse?: (goal: string, roleTag: string, skillId: string) => void }) {
  return <div className="grid gap-3 sm:grid-cols-3">{workflows.map(({ title, summary, icon: Icon, goal, roleTag, skill }) =>
    <Button key={title} variant="outline" className="h-auto flex-col items-start justify-start gap-2 rounded-2xl bg-white p-4 text-left whitespace-normal"
      onClick={() => {
        if (onUse) onUse(goal, roleTag, skill);
        else { writeTaskHandoff(goal, skill); location.hash = "/task"; }
      }}>
      <Icon className="text-primary" />
      <span className="font-semibold">{title}</span>
      <span className="text-xs font-normal text-muted-foreground">{summary}</span>
      <span className="work-tag">{roleTag}</span>
    </Button>)}</div>;
}
