import {
  Files, LayoutDashboard, ListTodo, MessageSquare, NotebookPen, Settings,
  type LucideIcon,
} from "lucide-react";

type NavGroup = { name: string; icon: LucideIcon; pages: {
  path: string; name: string; icon: LucideIcon; ready?: boolean; phase?: string; description?: string;
}[] };

// 主导航收敛为四个入口；工作台组包含首页与 Chat / Agent 两个子视图
// （侧边栏按分组渲染图标，顶栏按分组渲染页面页签）。
export const navigation: NavGroup[] = [
  { name: "工作台", icon: LayoutDashboard, pages: [
    { path: "/", icon: LayoutDashboard, name: "工作台", ready: true },
    { path: "/chat", icon: MessageSquare, name: "Chat", ready: true, description: "结合会话上下文、确认的资料与工作流讨论问题。" },
    { path: "/task", icon: ListTodo, name: "Agent", ready: true, description: "输入目标，审阅助手给出的步骤，确认材料后开始执行。" },
  ] },
  { name: "文档资料", icon: Files, pages: [
    { path: "/documents", icon: Files, name: "文档资料", ready: true },
  ] },
  { name: "随记", icon: NotebookPen, pages: [
    { path: "/notes", icon: NotebookPen, name: "随记", ready: true, description: "随手记录文字，搜索、阅读与编辑。" },
  ] },
  { name: "设置", icon: Settings, pages: [
    { path: "/settings", icon: Settings, name: "设置", ready: true, description: "配置云模型，查看本地工作区与数据权限。" },
  ] },
];

export function resolveWorkspaceRoute(path: string) {
  return path;
}

// 从主导航移出的入口路由仍然可用；旧地址归入新的主入口。
// /task 已是工作台组的真实页面，无需再映射到 /chat；
// Prompt 与 Skills 的旧管理链接继续打开各自页面，入口在 Chat / Agent 子视图内。
// 已下线的旧链接同样归属工作台入口，但由 App 渲染「功能已下线」提示页（见 offlineNoticeRoute）。
const entryForPath: Record<string, string> = {
  "/assets/prompts": "/chat",
  "/assets/skills": "/chat",
  "/assets/collections": "/",
  "/briefs": "/documents",
  "/daily": "/",
  "/articles": "/",
  "/connections/platforms": "/",
  "/connections/activity": "/",
  "/connections/trending": "/",
  "/connections/github": "/",
  "/jobs": "/",
  "/jobs/resumes": "/",
};

export function getPage(path: string) {
  path = resolveWorkspaceRoute(path).split("?")[0];
  const parent = entryForPath[path]
    ?? (path.startsWith("/briefs/") ? "/documents"
      : path.startsWith("/articles/") ? "/"
        : path.startsWith("/connections/") ? "/"
          : path.startsWith("/jobs/") ? "/" : path);
  for (const group of navigation) {
    const page = group.pages.find((item) => item.path === parent);
    if (page) return { ...page, group: group.name };
  }
  return null;
}

// 本期下线（保留数据）的模块路由：统一渲染「功能已下线」提示页，不渲染旧页面、不发旧请求。
// 记录仍保留在本机，可通过备份访问；新下线模块在此列表追加即可。
const offlineRouteBases = ["/articles", "/assets/collections", "/daily", "/connections", "/jobs"];

export function offlineNoticeRoute(route: string) {
  return offlineRouteBases.some((base) => route === base || route.startsWith(`${base}/`));
}
