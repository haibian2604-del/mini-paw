import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { assistantBase } from "./assistantTabs";
import { getPage, isBriefDetailRoute, libraryTabForPath, navigation } from "./navigation";

type Props = { path: string; briefDetailOpen?: boolean };

export function WorkspaceNavigation({ path, briefDetailOpen = false }: Props) {
  const [tooltip, setTooltip] = useState<{ label: string; x: number; y: number; below: boolean } | null>(null);
  useEffect(() => {
    const dismiss = () => setTooltip(null);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, []);
  function showTooltip(element: HTMLElement, label: string) {
    const rect = element.getBoundingClientRect();
    const below = window.innerWidth <= 1024;
    setTooltip({ label, x: below ? Math.max(48, Math.min(window.innerWidth - 48, rect.left + rect.width / 2)) : rect.right + 10,
      y: below ? rect.bottom + 8 : rect.top + rect.height / 2, below });
  }
  const current = getPage(path);
  const currentGroup = navigation.find(({ name }) => name === current?.group);
  // 资料类型胶囊（全部资料 / 简报历史）：只属于文档资料组，激活态由 URL 查询决定；
  // 嵌入简报详情与深链详情都隐藏分段条，返回列表后随查询恢复。
  const library = libraryTabForPath(path);
  const showLibraryTabs = current?.group === "文档资料" && !briefDetailOpen && !isBriefDetailRoute(path);

  return (
    <>
      <aside className="workspace-rail">
        {/* 品牌位固定回助手默认入口；各入口由 navigation 数据驱动（含恢复的 /dashboard 工作台）。 */}
        <a className="workspace-brand" href="#/chat" aria-label="mini-paw AI 助手"
          onMouseEnter={(event) => showTooltip(event.currentTarget, "AI 助手")}
          onMouseLeave={() => setTooltip(null)} onFocus={(event) => showTooltip(event.currentTarget, "AI 助手")}
          onBlur={() => setTooltip(null)} onClick={() => setTooltip(null)}>
          <img src="/logo.svg" width="34" height="34" alt="" />
        </a>
        <nav aria-label="主导航">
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
      {/* 设置页自带左侧二级导航，助手页模式切换由 AssistantTopBar 承载，
          两处都隐藏全局页签顶栏，避免助手页出现重复的模式切换条。 */}
      {path !== "/settings" && assistantBase(path) === null &&
        <header className="workspace-topbar">
          {currentGroup &&
            <nav className="workspace-tabs" aria-label={`${currentGroup.name}页面`}>
              {currentGroup.pages.map((page) => (
                <a key={page.path} href={`#${page.path}`} aria-current={current?.path === page.path ? "page" : undefined}>
                  {page.name}
                </a>
              ))}
            </nav>}
          {showLibraryTabs &&
            <nav className="workspace-tabs library-tabs" aria-label="资料类型">
              <a href="#/documents" aria-current={library === "docs" ? "page" : undefined}>全部资料</a>
              <a href="#/documents?tab=briefs" aria-current={library === "briefs" ? "page" : undefined}>简报历史</a>
            </nav>}
        </header>}
    </>
  );
}
