import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getPage, navigation } from "./navigation";

type Props = {
  path: string;
  // 「最近」面板开合状态由 App 持有（Task 2 挂载面板本体），顶栏仅在首页渲染开关按钮。
  recentOpen?: boolean;
  onRecentToggle?: (open: boolean) => void;
};

export function WorkspaceNavigation({ path, recentOpen, onRecentToggle }: Props) {
  const [tooltip, setTooltip] = useState<{ label: string; x: number; y: number; below: boolean } | null>(null);
  const recentButton = useRef<HTMLButtonElement>(null);
  const recentWasOpen = useRef(false);
  useEffect(() => {
    const dismiss = () => setTooltip(null);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, []);
  // 面板收起时把焦点还给「最近」按钮。
  useEffect(() => {
    if (recentOpen) recentWasOpen.current = true;
    else if (recentWasOpen.current) {
      recentWasOpen.current = false;
      recentButton.current?.focus();
    }
  }, [recentOpen]);
  function showTooltip(element: HTMLElement, label: string) {
    const rect = element.getBoundingClientRect();
    const below = window.innerWidth <= 1024;
    setTooltip({ label, x: below ? Math.max(48, Math.min(window.innerWidth - 48, rect.left + rect.width / 2)) : rect.right + 10,
      y: below ? rect.bottom + 8 : rect.top + rect.height / 2, below });
  }
  const current = getPage(path);
  const currentGroup = navigation.find(({ name }) => name === current?.group);

  return (
    <>
      <aside className="workspace-rail">
        <a className="workspace-brand" href="#/" aria-label="mini-paw 工作台"
          onMouseEnter={(event) => showTooltip(event.currentTarget, "工作台")}
          onMouseLeave={() => setTooltip(null)} onFocus={(event) => showTooltip(event.currentTarget, "工作台")}
          onBlur={() => setTooltip(null)} onClick={() => setTooltip(null)}>
          <img src="/logo.svg" width="34" height="34" alt="" />
        </a>
        <nav aria-label="工作台导航">
          {navigation.map(({ name, icon: Icon, pages }) => (
            <a key={name} href={`#${pages[0].path}`} aria-label={name}
              onMouseEnter={(event) => showTooltip(event.currentTarget, name)}
              onMouseLeave={() => setTooltip(null)} onFocus={(event) => showTooltip(event.currentTarget, name)}
              onBlur={() => setTooltip(null)} onClick={() => setTooltip(null)}
              aria-current={currentGroup?.name === name ? "true" : undefined}
              className={pages[0].path === "/settings" ? "workspace-rail-settings" : undefined}>
              <Icon size={21} aria-hidden="true" />
            </a>
          ))}
        </nav>
      </aside>
      {tooltip && createPortal(
        <span aria-hidden="true" className={`workspace-rail-tooltip${tooltip.below ? " is-below" : ""}`}
          style={{ left: tooltip.x, top: tooltip.y }}>{tooltip.label}</span>, document.body)}
      <header className="workspace-topbar">
        {currentGroup &&
          <nav className="workspace-tabs" aria-label={`${currentGroup.name}页面`}>
            {currentGroup.pages.map((page) => (
              <a key={page.path} href={`#${page.path}`} aria-current={current?.path === page.path ? "page" : undefined}>
                {page.name}
              </a>
            ))}
          </nav>}
        {path === "/" &&
          <button ref={recentButton} type="button" className="workspace-recent-toggle"
            aria-controls="recent-panel" aria-expanded={recentOpen ?? false}
            onClick={() => onRecentToggle?.(!recentOpen)}>
            最近
          </button>}
      </header>
    </>
  );
}
