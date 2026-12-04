// 本模块与组件同文件：`assistantTabs.ts` 与 `AssistantTabs.tsx` 在大小写不敏感的文件系统上
// 会被 Vite 解析成同一个文件（`./AssistantTabs` 命中 `assistantTabs.ts`），因此不拆分。

export const ASSISTANT_TABS = [{ path: "/chat", label: "Chat" }, { path: "/task", label: "Agent" }] as const;

export function assistantBase(path: string): "/chat" | "/task" | null {
  return ASSISTANT_TABS.find(({ path: tab }) => tab === path.split("?")[0])?.path ?? null;
}

export function isAssistantPath(path: string): boolean {
  return assistantBase(path) !== null;
}

// 子视图模式切换：沿用现有路由切换机制（/chat ↔ /task 两个子视图，各自状态保留在页面），
// 由 AssistantTopBar 渲染在顶栏中间，按 Demo 用 aria-pressed 标出当前模式。
export function AssistantModeTabs() {
  const current = typeof window === "undefined"
    ? "/chat"
    : (window.location.hash.slice(1).split("?")[0] || "/chat");
  return (
    <nav className="assistant-mode-tabs switcher-pill" aria-label="助手模式">
      {ASSISTANT_TABS.map(({ path, label }) => (
        <button key={path} type="button" aria-pressed={current === path}
          onClick={() => { window.location.hash = path; }}>{label}</button>
      ))}
    </nav>
  );
}
