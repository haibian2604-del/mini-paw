// 本模块与组件同文件：`assistantTabs.ts` 与 `AssistantTabs.tsx` 在大小写不敏感的文件系统上
// 会被 Vite 解析成同一个文件（`./AssistantTabs` 命中 `assistantTabs.ts`），因此不拆分。
import type { ReactNode } from "react";

export const ASSISTANT_TABS = [{ path: "/chat", label: "Chat" }, { path: "/task", label: "Agent" }] as const;

export function assistantBase(path: string): "/chat" | "/task" | null {
  return ASSISTANT_TABS.find(({ path: tab }) => tab === path)?.path ?? null;
}

export function isAssistantPath(path: string): boolean {
  return assistantBase(path) !== null;
}

// 子视图头部（subhead）：返回首页链接 + 页内标题，右侧留给新建/历史等动作；
// 不再出现「AI 助手」字样，页面标题由 App 的 work-intro 承担（子视图下视觉隐藏）。
// `.subhead` 目前没有独立样式，是给 Task 4/6 统一页头语言预留的样式钩子（与 .assistant-header 同用）。
export function AssistantHeader({ title, preview, children }: {
  title: string;
  preview: boolean;
  children: ReactNode;
}) {
  return (
    <header className="assistant-header subhead">
      <div className="assistant-heading">
        <a className="back-home" href="#/">← 返回工作台首页</a>
        <h2 className="pane-title min-w-0 wrap-anywhere">{title}</h2>
      </div>
      <AssistantModeTabs />
      {preview && <span className="work-tag">页面预览 · 示例数据</span>}
      {children}
    </header>
  );
}

// 子视图模式切换：沿用现有路由切换机制（/chat ↔ /task 两个子视图，各自状态保留在页面），
// 按 Demo 用 aria-pressed 标出当前模式。
export function AssistantModeTabs() {
  const current = typeof window === "undefined"
    ? "/chat"
    : (window.location.hash.slice(1).split("?")[0] || "/");
  return (
    <nav className="assistant-mode-tabs switcher-pill" aria-label="助手模式">
      {ASSISTANT_TABS.map(({ path, label }) => (
        <button key={path} type="button" aria-pressed={current === path}
          onClick={() => { window.location.hash = path; }}>{label}</button>
      ))}
    </nav>
  );
}
