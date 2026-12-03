import { cn } from "@/lib/utils";
import { getPage, navigation } from "./navigation";

export function WorkspaceNavigation({ path }: { path: string }) {
  const group = getPage(path)?.group;

  return (
    <aside className="sticky bottom-0 z-20 order-last border-t border-border bg-card px-2 pb-[env(safe-area-inset-bottom)] md:top-0 md:order-first md:flex md:h-dvh md:flex-col md:border-t-0 md:border-r md:px-3 md:py-4">
      <a href="#/chat" aria-label="mini-paw AI 助手"
        className="mb-5 hidden min-h-11 items-center gap-2 rounded-md px-2 font-semibold md:flex">
        <img src="/logo.svg" width="28" height="28" alt="" />
        mini-paw
      </a>
      <nav aria-label="主导航" className="grid grid-cols-4 gap-1 md:flex md:flex-1 md:flex-col">
        {navigation.map(({ name, icon: Icon, pages }) => (
          <a key={name} href={`#${pages[0].path}`} aria-current={group === name ? "page" : undefined}
            className={cn("flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-md px-1 py-1 text-xs text-muted-foreground hover:bg-muted md:flex-row md:justify-start md:gap-2 md:px-2 md:text-sm",
              group === name && "bg-accent font-semibold text-accent-foreground",
              pages[0].path === "/settings" && "md:mt-auto")}>
            <Icon size={18} aria-hidden="true" className="shrink-0" />
            {name}
          </a>
        ))}
      </nav>
    </aside>
  );
}
