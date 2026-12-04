import type { ReactNode } from "react";
import { AssistantModeTabs } from "@/features/workspace/assistantTabs";

// 助手两个视图共享的顶部栏：左侧面包屑（AI 助手 / 当前名称）、
// 中间「AI 对话 | Agent 任务流」胶囊、右侧动作区（新建 / 历史记录 / 已确认资料）。
export function AssistantTopBar({ crumb, preview, children }: {
  crumb: string;
  preview?: boolean;
  children?: ReactNode;
}) {
  return (
    <header className="assistant-topbar">
      <div className="assistant-crumb">
        <span className="whitespace-nowrap text-xs text-muted-foreground">AI 助手 <span aria-hidden="true">/</span></span>
        <span className="assistant-crumb-title min-w-0" title={crumb}>{crumb}</span>
        {preview && <span className="work-tag">页面预览 · 示例数据</span>}
      </div>
      <AssistantModeTabs />
      <div className="assistant-topbar-actions">{children}</div>
    </header>
  );
}
