import type { ConfirmedSource } from "@/features/documents/SourcePicker";

// 一次性交接（App 层唯一机制）：首页 composer 提交、「最近工作」记录点击或「新建对话」
// 写入后立即跳转；目标子视图挂载时应消费并清空（消费接线在 Task 3）。
// Task 2 期间：sources 走 Chat 现有 initialSources 通道，goal 走现有 CHAT_DRAFT_KEY 草稿；
// handoff 本身在离开目标页（未被消费）时由 App 丢弃，避免串到下一次进入。
export type Handoff =
  | { kind: "composer"; mode: "chat" | "agent"; goal: string; sources: ConfirmedSource[] }
  | { kind: "chat"; sessionId: string }
  | { kind: "task"; taskId: string }
  // 「最近工作 · 资料」点击：落到 /documents 并定位预览（Task 4 消费 doc 字段）。
  | { kind: "document"; name: string };

// 交接的目标路由；App 在离开目标页且未被消费时清空 handoff。
export function handoffTarget(handoff: Handoff): string {
  switch (handoff.kind) {
    case "composer": return handoff.mode === "chat" ? "/chat" : "/task";
    case "chat": return "/chat";
    case "task": return "/task";
    case "document": return "/documents";
  }
}
