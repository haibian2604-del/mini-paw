type NavGroup = { name: string; parent?: string; pages: {
  path: string; name: string; open?: boolean; phase?: string;
}[] };

export const navigation: NavGroup[] = [
  { name: "工作区", pages: [
    { path: "/", name: "工作台", open: true },
    { path: "/chat", name: "AI 对话" },
    { path: "/briefs", name: "简报与总结", open: true },
    { path: "/documents", name: "文档资料", open: true },
  ] },
  { name: "资产库", pages: [
    { path: "/assets/prompts", name: "Prompt 模板" },
    { path: "/assets/skills", name: "Skills / 工作流" },
    { path: "/assets/collections", name: "代码片段 / 书签收藏" },
  ] },
  { name: "连接与动态", pages: [
    { path: "/connections/activity", name: "变更与消息流" },
    { path: "/connections/platforms", name: "平台与集成" },
  ] },
  { name: "实验室 / 专项", parent: "求职助手 · v0.2", pages: [
    { path: "/jobs", name: "求职管理", phase: "v0.2" },
    { path: "/jobs/resumes", name: "简历版本", phase: "v0.2" },
  ] },
  { name: "配置", pages: [{ path: "/settings", name: "设置" }] },
];

export function getPage(path: string, preview: boolean) {
  const parent = path.startsWith("/briefs/") ? "/briefs" : path;
  for (const group of navigation) {
    const page = group.pages.find((item) => item.path === parent && (preview || item.open));
    if (page) return { ...page, group: group.name };
  }
  return null;
}
