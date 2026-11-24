// 本模块与组件同文件：`assistantTabs.ts` 与 `AssistantTabs.tsx` 在大小写不敏感的文件系统上
// 会被 Vite 解析成同一个文件（`./AssistantTabs` 命中 `assistantTabs.ts`），因此不拆分。
export const ASSISTANT_TABS = [{ path: "/chat", label: "Chat" }, { path: "/task", label: "Task" }] as const;

export function assistantBase(path: string): "/chat" | "/task" | null {
  return ASSISTANT_TABS.find(({ path: tab }) => tab === path)?.path ?? null;
}

export function isAssistantPath(path: string): boolean {
  return assistantBase(path) !== null;
}

export function AssistantTabs({ active }: { active: "/chat" | "/task" }) {
  return (
    <nav aria-label="助手模式" className="mb-4 flex gap-4">
      {ASSISTANT_TABS.map(({ path, label }) => (
        <a key={path} className={path === active ? "work-link font-semibold" : "work-link"}
          href={`#${path}`} aria-current={path === active ? "page" : undefined}>
          {label}
        </a>
      ))}
    </nav>
  );
}
