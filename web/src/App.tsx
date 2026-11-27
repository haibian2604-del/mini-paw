import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, Monitor, RefreshCw } from "lucide-react";
import { Dashboard } from "@/features/dashboard/Dashboard";
import { Button, buttonVariants } from "@/components/ui/button";
import { BriefList, BriefResult } from "@/features/briefs/BriefPages";
import { BriefComposer } from "@/features/briefs/BriefComposer";
import { ChatPage } from "@/features/chat/ChatPage";
import { CollectionsPage, type BookmarkRecord } from "@/features/collections/CollectionsPage";
import { useLoad } from "@/features/careers/api";
import { FeedPage } from "@/features/feed/FeedPage";
import { DailyPage } from "@/features/daily/DailyPage";
import { PromptPage } from "@/features/prompts/PromptPage";
import { NotesPage } from "@/features/notes/NotesPage";
import { SkillsPage } from "@/features/skills/SkillsPage";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import { TaskPage } from "@/features/tasks/TaskPage";
import { useBriefHistory } from "@/features/briefs/useBriefHistory";
import { assistantBase, isAssistantPath } from "@/features/workspace/assistantTabs";
import { getPage, navigation } from "@/features/workspace/navigation";

const DocumentsPage = lazy(() => import("@/features/documents/DocumentsPage").then(({ DocumentsPage }) => ({ default: DocumentsPage })));
const TrendingPage = lazy(() => import("@/features/trending/TrendingPage").then(({ TrendingPage }) => ({ default: TrendingPage })));
const GithubPage = lazy(() => import("@/features/github/GithubPage").then(({ GithubPage }) => ({ default: GithubPage })));
const PlatformsPage = lazy(() => import("@/features/github/GithubConnection").then(({ PlatformsPage }) => ({ default: PlatformsPage })));
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage").then(({ SettingsPage }) => ({ default: SettingsPage })));
const Jobs = lazy(() => import("@/features/careers/Jobs").then(({ Jobs }) => ({ default: Jobs })));
const Resumes = lazy(() => import("@/features/careers/Resumes").then(({ Resumes }) => ({ default: Resumes })));

function subscribeRoute(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function currentRoute() {
  return window.location.hash.slice(1) || "/";
}

const CAREER_NAV_KEY = "mini-paw:show-career-navigation";

export default function App() {
  const preview = new URLSearchParams(location.search).get("preview") === "1";
  const path = useSyncExternalStore(subscribeRoute, currentRoute);
  // 页内视图用查询参数（#/connections/github?view=notifications），路由匹配只取路径段。
  const route = path.split("?")[0];
  const routeQuery = new URLSearchParams(path.split("?")[1] ?? "");
  const current = getPage(route);
  const collections = useLoad<{ items: BookmarkRecord[] }>(preview ? undefined : "/api/collections");
  useEffect(() => {
    const refresh = () => collections.refresh();
    window.addEventListener("mini-paw:collections-changed", refresh);
    return () => window.removeEventListener("mini-paw:collections-changed", refresh);
  }, [collections.refresh]);
  const assistant = assistantBase(path);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem("mini-paw:sidebar-collapsed") === "true"; }
    catch { return false; }
  });

  function toggleSidebar() {
    const next = !sidebarCollapsed;
    setSidebarCollapsed(next);
    try { localStorage.setItem("mini-paw:sidebar-collapsed", String(next)); }
    catch { /* Storage may be unavailable. */ }
  }
  const [showCareerNav, setShowCareerNav] = useState(() => {
    try {
      return localStorage.getItem(CAREER_NAV_KEY) !== "false";
    } catch {
      return true;
    }
  });

  const [showActivityNav, setShowActivityNav] = useState(() => {
    try { return localStorage.getItem("mini-paw:show-activity-navigation") !== "false"; }
    catch { return true; }
  });
  function changeActivityNav(visible: boolean) {
    setShowActivityNav(visible);
    try { localStorage.setItem("mini-paw:show-activity-navigation", String(visible)); }
    catch { /* Storage may be unavailable. */ }
  }

  function changeCareerNav(visible: boolean) {
    setShowCareerNav(visible);
    try {
      localStorage.setItem(CAREER_NAV_KEY, String(visible));
    } catch { /* Storage may be unavailable in this browser. */ }
  }

  const [chatSources, setChatSources] = useState<ConfirmedSource[]>();
  const [confirmed, setConfirmed] = useState<ConfirmedSource[]>([]);
  const history = useBriefHistory(path, preview);
  const { briefs, brief } = history;
  const heading = useRef<HTMLHeadingElement>(null);
  const previousPath = useRef(path);

  useEffect(() => {
    if (previousPath.current !== path) {
      if (previousPath.current === "/chat") setChatSources(undefined);
      heading.current?.focus();
      previousPath.current = path;
    }
  }, [path]);

  // /chat 与 /task 共用「AI 助手」标题（取 /chat 条目的名称）
  const title = path === "/briefs/new" ? "新建简报" : brief?.title ??
    ((path.startsWith("/briefs/") ? "简报详情" : assistant ? getPage("/chat")?.name : current?.name) ?? "找不到页面");

  return (
    <div className={`work-shell${sidebarCollapsed ? " sidebar-collapsed" : ""}`}>
      <aside className="work-sidebar">
        <div className="work-sidebar-header">
          <div className="work-brand">
            <button type="button" className="work-logo-toggle shrink-0 rounded-lg" onClick={toggleSidebar}
              aria-label={sidebarCollapsed ? "展开菜单栏" : "收起菜单栏"}
              title={sidebarCollapsed ? "展开菜单栏" : "收起菜单栏"}
              aria-expanded={!sidebarCollapsed} aria-controls="workspace-navigation">
              <img src="/logo.svg" width="34" height="34" alt="" />
            </button>
            <a href="#/" className="work-sidebar-text" aria-label="mini-paw 工作台">mini-paw</a>
          </div>
        </div>
        <nav id="workspace-navigation" aria-label="工作台导航">
          {navigation.map(({ name, pages }) => {
            // /task 由页签进入，侧栏只显示 /chat（AI 助手）
            const links = pages.filter(({ path }) => path !== "/task" && (showActivityNav || path !== "/connections/activity") && (showCareerNav || (path !== "/jobs" && path !== "/jobs/resumes")));
            if (!links.length) return null;
            return (
              <div className="work-group" role="group" aria-label={name} key={name}>
                <div className="work-label">{name}</div>
                {links.map((page) => (
                  <a className="work-nav-link"
                    key={page.path} href={`#${page.path}`} aria-label={page.name} title={sidebarCollapsed ? page.name : undefined}
                    aria-current={(isAssistantPath(path) && isAssistantPath(page.path)) || current?.path === page.path ? "page" : undefined}>
                    <page.icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="work-sidebar-text">{page.name}</span>
                    {page.path === "/assets/collections" && !!collections.data?.items.length && <span className="work-tag ml-auto" aria-label={`已收藏 ${collections.data.items.length} 条`}>{collections.data.items.length}</span>}
                  </a>
                ))}
              </div>
            );
          })}
        </nav>
        <span className="work-nav-scroll-hint">滚动浏览更多菜单 ↓</span>
        <p className="work-local" title="本地工作区" aria-label="本地工作区"><Monitor className="work-local-icon size-4" aria-hidden="true" /><span className="work-sidebar-text">本地工作区</span></p>
      </aside>
      <div className={path === "/" ? "work-surface dashboard-surface" : path === "/connections/activity" ? "work-surface prompt-surface feed-surface" : path === "/notes" ? "work-surface prompt-surface notes-surface" : (path === "/settings" || path === "/daily" || path === "/assets/prompts" || path === "/assets/collections" || path === "/jobs" || path === "/jobs/resumes" || path === "/connections/trending" || path === "/documents" || route === "/connections/github") ? `work-surface ${path === "/daily" ? "daily-surface" : (path === "/assets/prompts" || path === "/assets/collections" || path === "/jobs" || path === "/jobs/resumes" || path === "/connections/trending" || path === "/documents" || route === "/connections/github") ? "prompt-surface" : "settings-surface"}` : assistant ? `work-surface assistant-surface ${path === "/chat" ? "work-surface-chat" : ""}` : "work-surface"}>
        {!assistant && <header className="work-bar">
          <span>{current?.group ?? "工作区"} <span aria-hidden="true">/</span> <strong>{current?.name ?? title}</strong></span>
          {preview && <span className="work-tag">页面预览 · 示例数据</span>}
        </header>}
        <main className={`work-main ${assistant ? "work-main-assistant" : ""}`} id="main">
          <div className={(path === "/" || path === "/daily" || path === "/assets/prompts" || path === "/assets/skills" || path === "/assets/collections" || path === "/jobs" || path === "/jobs/resumes" || path === "/connections/trending" || path === "/documents" || route === "/connections/github" || path === "/connections/activity" || path === "/notes") ? "sr-only" : "work-intro"}>
            <div className="min-w-0">
              <h1 ref={heading} tabIndex={-1}>{title}</h1>
              {path === "/" && <p>整理本机资料，回查近期简报。</p>}
              {path === "/settings" && <p>管理模型接口、本地存储路径与界面偏好</p>}
              {path === "/documents" && <p>选择要用于简报的本机文件。</p>}
              {path === "/chat" && <p>结合会话上下文、确认的资料与工作流讨论问题。</p>}
              {path === "/task" && <p>输入目标，审阅助手给出的步骤，确认材料后开始执行。</p>}
              {path === "/assets/prompts" && <p>保存常用指令，按名称和标签查找并复用。</p>}
              {path === "/briefs/new" && <p>填写主题，核对本轮已确认的片段。</p>}
              {path === "/briefs" && <p>查看已生成的简报和来源。</p>}
              {path === "/daily" && <p>阅读 AIHOT 每日 AI 日报与近期往期。</p>}
              {route === "/connections/github" && <p>查看仓库、通知、Issue、PR 和 Stars。</p>}
            </div>
            {path === "/" && <span className="work-date">
              {new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", weekday: "short" }).format(new Date())}
            </span>}
            {path === "/briefs" && <a className={buttonVariants()} href="#/documents">新建简报</a>}
            {path === "/briefs/new" && <a className="work-link inline-flex items-center gap-1" href="#/documents"><ArrowLeft className="size-4" aria-hidden="true" />返回资料</a>}
            {brief && <a className="work-link inline-flex items-center gap-1" href="#/briefs"><ArrowLeft className="size-4" aria-hidden="true" />返回历史</a>}
          </div>
          <Suspense fallback={<p role="status">正在加载页面…</p>}>
          {path === "/" && <>

            {history.loading && <p role="status">正在读取简报历史…</p>}
            {history.listError && <p role="alert">{history.listError} <Button variant="outline" onClick={history.retry}><RefreshCw aria-hidden="true" />重试</Button></p>}
            <Dashboard briefs={briefs} preview={preview} />
          </>}
          {path === "/documents" && <DocumentsPage preview={preview} onContinue={(target, sources) => {
            if (target === "brief") setConfirmed(sources);
            else setChatSources(sources);
            location.hash = target === "brief" ? "/briefs/new" : "/chat";
          }} />}
          {path === "/chat" && <ChatPage preview={preview} initialSources={chatSources} />}
          {path === "/task" && <TaskPage preview={preview} />}
          {path === "/daily" && <DailyPage preview={preview} />}
          {path === "/connections/trending" && <TrendingPage preview={preview} />}
          {route === "/connections/github" && <GithubPage preview={preview} view={routeQuery.get("view") ?? undefined} />}
          {path === "/connections/platforms" && <PlatformsPage preview={preview} />}
          {path === "/assets/collections" && <CollectionsPage preview={preview} />}
          {path === "/assets/prompts" && <PromptPage preview={preview} />}
          {path === "/notes" && <NotesPage preview={preview} />}
          {preview && (path === "/jobs" || path.startsWith("/jobs/")) && (
            <section className="work-pane space-y-3">
              <p>求职与提醒功能使用本机业务记录，请进入工作台操作。</p>
              <a className={buttonVariants()} href={`/${location.hash}`}>打开工作台</a>
            </section>
          )}
          {path === "/connections/activity" && <FeedPage preview={preview} />}
          {!preview && path === "/jobs/resumes" && <Resumes />}
          {!preview && (path === "/jobs" || (path.startsWith("/jobs/") && path !== "/jobs/resumes")) &&
            <Jobs key={path} id={path === "/jobs" ? undefined : path.slice("/jobs/".length)} />}
          {path === "/briefs/new" && <BriefComposer sources={confirmed} preview={preview} onComplete={(result) => {
            history.completed(result);
            window.location.hash = `/briefs/${result.id}`;
          }} />}
          {path === "/briefs" && <section className="work-pane" aria-label="生成历史">
            {history.loading ? <p role="status">正在读取简报历史…</p> :
              history.listError ? <p role="alert">{history.listError} <Button variant="outline" onClick={history.retry}><RefreshCw aria-hidden="true" />重试</Button></p> :
              <BriefList briefs={briefs} />}
          </section>}
          {brief && <BriefResult brief={brief} />}
          {path !== "/briefs/new" && path.startsWith("/briefs/") && !brief && (
            <div className="work-pane">
              {preview ? <p>未找到该简报。</p> :
                history.detailError ? <p role="alert">{history.detailError} <Button variant="outline" onClick={history.retry}><RefreshCw aria-hidden="true" />重试</Button></p> :
                <p role="status">正在读取简报…</p>}
              <a className="work-link" href="#/briefs">返回历史</a>
            </div>
          )}
          {path === "/settings" && <SettingsPage preview={preview} showCareerNav={showCareerNav} onCareerNavChange={changeCareerNav} showActivityNav={showActivityNav} onActivityNavChange={changeActivityNav} />}
          {path === "/assets/skills" && <SkillsPage preview={preview} />}
          {current && !current.ready && <div className="work-pane">
            <h2 className="pane-title mb-3">{current.name}</h2>
            <p className="text-muted-foreground">{current.description}</p>
            <p className="mt-4 text-sm text-muted-foreground">
              {current.phase ? `功能计划于 ${current.phase} 完善。` : "功能待后续完善。"}
            </p>
          </div>}
          {!current && <div className="work-pane"><a className="work-link" href="#/">返回工作台</a></div>}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
