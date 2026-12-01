// 本模块与组件同文件：`assistantTabs.ts` 与 `AssistantTabs.tsx` 在大小写不敏感的文件系统上
// 会被 Vite 解析成同一个文件（`./AssistantTabs` 命中 `assistantTabs.ts`），因此不拆分。
import type { ReactNode } from "react";

export const ASSISTANT_TABS = [{ path: "/chat", label: "AI 对话" }, { path: "/task", label: "Agent 任务流" }] as const;

export function assistantBase(path: string): "/chat" | "/task" | null {
  return ASSISTANT_TABS.find(({ path: tab }) => tab === path)?.path ?? null;
}

export function isAssistantPath(path: string): boolean {
  return assistantBase(path) !== null;
}

export function AssistantHeader({ title, preview, children }: {
  title: string;
  preview: boolean;
  children: ReactNode;
}) {
  return (
    <header className="assistant-header">
      <div className="assistant-heading">
        <span className="whitespace-nowrap text-xs text-muted-foreground">AI 助手 <span aria-hidden="true">/</span></span>
        <h2 className="pane-title min-w-0 wrap-anywhere">{title}</h2>
      </div>
      <AssistantModeTabs />
      {preview && <span className="work-tag">页面预览 · 示例数据</span>}
      {children}
    </header>
  );
}

// 页内模式切换：AI 助手入口默认打开 Chat，这里在同一页头切换 Agent。
export function AssistantModeTabs() {
  const current = typeof window === "undefined"
    ? "/chat"
    : (window.location.hash.slice(1).split("?")[0] || "/");
  return (
    <nav className="assistant-mode-tabs" aria-label="助手模式">
      {ASSISTANT_TABS.map(({ path, label }) => (
        <a key={path} href={`#${path}`} aria-current={current === path ? "page" : undefined}>{label}</a>
      ))}
    </nav>
  );
}
