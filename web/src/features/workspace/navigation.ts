import {
  Files, LayoutDashboard, MessageSquare, NotebookPen, Settings,
  type LucideIcon,
} from "lucide-react";

type NavGroup = { name: string; icon: LucideIcon; pages: {
  path: string; name: string; icon: LucideIcon; ready?: boolean; phase?: string; description?: string;
}[] };

// 主导航收敛为五个入口；每个入口占一个分组（侧边栏按分组渲染图标，顶栏按分组渲染页面页签）。
export const navigation: NavGroup[] = [
  { name: "工作台", icon: LayoutDashboard, pages: [
    { path: "/", icon: LayoutDashboard, name: "工作台", ready: true },
  ] },
  { name: "AI 助手", icon: MessageSquare, pages: [
    { path: "/chat", icon: MessageSquare, name: "AI 助手", ready: true, description: "与助手对话，或切换 Agent 按目标执行任务。" },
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

// 从主导航移出的入口路由仍然可用；旧地址归入新的主入口，
// Prompt 与 Skills 的旧管理链接继续打开各自页面，入口在 Chat / Agent 页内。
// 已下线的旧链接同样归属工作台入口，但由 App 渲染「功能已下线」提示页（见 offlineNoticeRoute）。
const entryForPath: Record<string, string> = {
  "/task": "/chat",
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
