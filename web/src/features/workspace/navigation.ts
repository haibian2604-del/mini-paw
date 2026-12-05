import { ListTodo, MessageSquare, Settings, type LucideIcon } from "lucide-react";
import { RailAssistant, RailLibrary, RailNote, RailWorkspace } from "./railIcons";

type NavGroup = { name: string; icon: LucideIcon; pages: {
  path: string; name: string; icon: LucideIcon; ready?: boolean; phase?: string; description?: string;
}[] };

// 工作台（/dashboard）作为独立入口恢复；默认入口仍是助手（/ 由 resolveWorkspaceRoute 归到 /chat）。
export const navigation: NavGroup[] = [
  { name: "工作台", icon: RailWorkspace, pages: [
    { path: "/dashboard", icon: RailWorkspace, name: "工作台", ready: true },
  ] },
  { name: "AI 助手", icon: RailAssistant, pages: [
    { path: "/chat", icon: MessageSquare, name: "Chat", ready: true, description: "结合会话上下文、确认的资料与工作流讨论问题。" },
    { path: "/task", icon: ListTodo, name: "Agent", ready: true, description: "输入目标，审阅助手给出的步骤，确认材料后开始执行。" },
  ] },
  { name: "文档资料", icon: RailLibrary, pages: [
    { path: "/documents", icon: RailLibrary, name: "文档资料", ready: true },
  ] },
  { name: "随记", icon: RailNote, pages: [
    { path: "/notes", icon: RailNote, name: "随记", ready: true, description: "随手记录文字，搜索、阅读与编辑。" },
  ] },
  { name: "设置", icon: Settings, pages: [
    { path: "/settings", icon: Settings, name: "设置", ready: true, description: "配置云模型，查看本地工作区与数据权限。" },
  ] },
];

export function resolveWorkspaceRoute(path: string) {
  const queryIndex = path.indexOf("?");
  const pathname = queryIndex === -1 ? path : path.slice(0, queryIndex);
  return pathname === "/" ? `/chat${path.slice(1)}` : path;
}

// 资料页两态（全部资料 / 简报历史）的唯一来源是 URL 查询：
// 顶栏胶囊、App 传给 DocumentsPage 的页签都从这一个函数读，不再各自维护状态。
export function libraryTabForPath(path: string): "docs" | "briefs" {
  const query = new URLSearchParams(resolveWorkspaceRoute(path).split("?")[1] ?? "");
  return query.get("tab") === "briefs" || query.get("view") === "briefs" ? "briefs" : "docs";
}

// 深链简报详情（/briefs/:id，不含 /briefs/new）：顶栏的资料类型胶囊要隐藏。
export function isBriefDetailRoute(path: string) {
  const pathname = resolveWorkspaceRoute(path).split("?")[0];
  return pathname.startsWith("/briefs/") && pathname !== "/briefs/new";
}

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
  const entry = resolveWorkspaceRoute(parent);
  for (const group of navigation) {
    const page = group.pages.find((item) => item.path === entry);
    if (page) return { ...page, group: group.name };
  }
  return null;
}

const offlineRouteBases = ["/articles", "/assets/collections", "/daily", "/connections", "/jobs"];

export function offlineNoticeRoute(route: string) {
  return offlineRouteBases.some((base) => route === base || route.startsWith(`${base}/`));
}
