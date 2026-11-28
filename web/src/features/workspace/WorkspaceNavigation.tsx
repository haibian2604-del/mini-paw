import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Bell, Search } from "lucide-react";
import { workspaceHealthState, type WorkspaceHealth } from "./health";
import { getPage, navigation } from "./navigation";

type Props = {
  path: string;
  preview: boolean;
  health: WorkspaceHealth;
  showCareer: boolean;
  showActivity: boolean;
  collectionCount: number;
};

const keywords: Record<string, string> = {
  "/": "首页 仪表盘 dashboard",
  "/chat": "聊天 对话 chat",
  "/task": "代理 任务 task",
  "/briefs": "报告 brief",
  "/daily": "新闻 日报 daily",
  "/documents": "文件 上传 PDF Markdown",
  "/notes": "笔记 notes",
  "/assets/prompts": "提示词 prompt",
  "/assets/skills": "技能 skills",
  "/assets/collections": "书签 bookmark",
  "/connections/activity": "通知 消息 提醒 feed",
  "/connections/trending": "趋势 trending",
  "/connections/github": "仓库 通知 issue PR stars",
  "/jobs": "招聘 投递 jobs",
  "/jobs/resumes": "简历 CV resume",
  "/settings": "配置 集成 模型 settings",
};

function PageSearch({ groups }: { groups: typeof navigation }) {
  const [query, setQuery] = useState("");
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = terms.length ? groups.flatMap(({ pages }) => pages.filter((page) => {
    const text = [page.name, page.path, page.description, keywords[page.path]].join(" ").toLowerCase();
    return terms.every((term) => text.includes(term));
  })) : [];

  function openFirst(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (matches[0]) window.location.hash = matches[0].path;
  }

  return (
    <form className="workspace-search" role="search" aria-label="搜索页面" onSubmit={openFirst}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setQuery("");
          event.currentTarget.querySelector("input")?.focus();
        }
      }}>
      <Search size={16} aria-hidden="true" />
      <input type="search" aria-label="搜索页面" placeholder="搜索页面" value={query}
        onChange={(event) => setQuery(event.target.value)} />
      {!!terms.length && <div className="workspace-search-results">
        {matches.length ? <ul aria-label="匹配页面">
          {matches.map((page) => <li key={page.path}><a href={`#${page.path}`}>{page.name}</a></li>)}
        </ul> : <p role="status">没有匹配的页面</p>}
      </div>}
    </form>
  );
}

export function WorkspaceNavigation({ path, preview, health, showCareer, showActivity, collectionCount }: Props) {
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
  const groups = navigation.map((group) => ({
    ...group,
    pages: group.pages.filter((page) =>
      (showCareer || !page.path.startsWith("/jobs")) && (showActivity || page.path !== "/connections/activity")),
  })).filter(({ pages }) => pages.length);
  const currentGroup = groups.find(({ name }) => name === current?.group);
  const healthState = workspaceHealthState(health);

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
          {groups.map(({ name, icon: Icon, pages }) => (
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
        {currentGroup && <nav className="workspace-tabs" aria-label={`${currentGroup.name}页面`}>
          {currentGroup.pages.map((page) => (
            <a key={page.path} href={`#${page.path}`} aria-current={current?.path === page.path ? "page" : undefined}>
              {page.name}
              {page.path === "/assets/collections" && collectionCount > 0 &&
                <span className="work-tag" aria-label={`已收藏 ${collectionCount} 条`}>{collectionCount}</span>}
            </a>
          ))}
        </nav>}
        <div className="workspace-tools">
          <PageSearch key={path} groups={groups} />
          <a className="workspace-notifications" href="#/connections/activity" aria-label="通知" title="通知"
            aria-current={!showActivity && current?.path === "/connections/activity" ? "page" : undefined}>
            <Bell size={17} aria-hidden="true" />
          </a>
          <span className="workspace-health" role="status" data-state={preview ? undefined : healthState}>
            {preview ? "示例数据预览" : healthState === "ready" ? "本地工作区" : healthState === "failed" ? "本地服务连接失败" : "正在连接本地服务"}
          </span>
        </div>
      </header>
    </>
  );
}
