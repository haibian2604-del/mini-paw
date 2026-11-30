import {
  Activity, BookOpen, Bookmark, BriefcaseBusiness, FileText, Files, GitBranch, LayoutDashboard,
  ListChecks, MessageSquare, Newspaper, NotebookPen, Settings, Star, SquareTerminal, UserRound, Workflow,
  type LucideIcon,
} from "lucide-react";

type NavGroup = { name: string; icon: LucideIcon; pages: {
  path: string; name: string; icon: LucideIcon; ready?: boolean; phase?: string; description?: string;
}[] };

export const navigation: NavGroup[] = [
  { name: "工作区", icon: LayoutDashboard, pages: [
    { path: "/", icon: LayoutDashboard, name: "工作台", ready: true },
    { path: "/chat", icon: MessageSquare, ready: true, description: "与助手对话，或交给它按目标执行任务。", name: "AI 助手" },
    { path: "/task", icon: ListChecks, name: "Agent", ready: true, description: "输入目标，审阅步骤后执行并查看进展。" },
    { path: "/briefs", icon: FileText, name: "简报与总结", ready: true },
    { path: "/daily", icon: Newspaper, name: "AI 日报", ready: true, description: "阅读 AIHOT 每日 AI 日报与近期往期。" },
    { path: "/documents", icon: Files, name: "文档资料", ready: true },
    { path: "/notes", icon: NotebookPen, ready: true, description: "随手记录文字，搜索、阅读与编辑。", name: "随记" },
    { path: "/articles", icon: BookOpen, name: "知识专栏", ready: true, description: "管理和阅读知识文章。" },
  ] },
  { name: "资产库", icon: SquareTerminal, pages: [
    { path: "/assets/prompts", icon: SquareTerminal, description: "保存常用指令，按名称和标签查找并复用。", name: "Prompt 模板", ready: true },
    { path: "/assets/skills", icon: Workflow, ready: true, description: "选用工作流，审阅计划并确认任务资料。", name: "Skills / 工作流" },
    { path: "/assets/collections", ready: true, icon: Bookmark, description: "整理常用代码片段与参考链接。", name: "收藏" },
  ] },
  { name: "连接与动态", icon: GitBranch, pages: [
    { path: "/connections/activity", ready: true, icon: Activity, description: "汇总平台变更、消息和到期提醒。", name: "变更与消息流" },
    { path: "/connections/trending", ready: true, icon: Star, description: "查看公开仓库的日榜、周榜和月榜。", name: "GitHub 热榜" },
    { path: "/connections/github", ready: true, icon: GitBranch, description: "查看仓库、通知、Issue、PR 和 Stars。", name: "GitHub" },
  ] },
  { name: "求职管理", icon: BriefcaseBusiness, pages: [
    { path: "/jobs", ready: true, icon: BriefcaseBusiness, description: "记录岗位、投递进度与后续面试和跟进。", name: "求职管理", phase: "v0.2" },
    { path: "/jobs/resumes", ready: true, icon: UserRound, description: "保存简历版本，回查投递时使用的快照。", name: "简历版本", phase: "v0.2" },
  ] },
  { name: "配置", icon: Settings, pages: [{ path: "/settings", ready: true, icon: Settings, description: "配置云模型，查看本地工作区与数据权限。", name: "设置" }] },
];

export function resolveWorkspaceRoute(path: string) {
  return path === "/connections/platforms" ? "/settings?section=integrations" : path;
}

export function getPage(path: string) {
  path = resolveWorkspaceRoute(path).split("?")[0];
  const parent = path.startsWith("/articles/") ? "/articles" : path.startsWith("/briefs/") ? "/briefs" : path.startsWith("/jobs/") && path !== "/jobs/resumes" ? "/jobs" : path;
  for (const group of navigation) {
    const page = group.pages.find((item) => item.path === parent);
    if (page) return { ...page, group: group.name };
  }
  return null;
}
