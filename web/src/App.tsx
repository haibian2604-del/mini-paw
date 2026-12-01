import { acceptHashChange } from "@/lib/useHashLeaveGuard";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArticlesPage } from "@/features/articles/ArticlesPage";
import { Dashboard } from "@/features/dashboard/Dashboard";
import { buttonVariants } from "@/components/ui/button";
import { BriefHistory, BriefWorkspace } from "@/features/briefs/BriefPages";
import { ChatPage } from "@/features/chat/ChatPage";
import { CollectionsPage } from "@/features/collections/CollectionsPage";
import { useLoad } from "@/features/careers/api";
import { FeedPage } from "@/features/feed/FeedPage";
import { DailyPage } from "@/features/daily/DailyPage";
import { PromptPage } from "@/features/prompts/PromptPage";
import { NotesPage } from "@/features/notes/NotesPage";
import { SkillsPage } from "@/features/skills/SkillsPage";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import { TaskPage } from "@/features/tasks/TaskPage";
import { useBriefHistory } from "@/features/briefs/useBriefHistory";
import { assistantBase } from "@/features/workspace/assistantTabs";
import { getPage, resolveWorkspaceRoute } from "@/features/workspace/navigation";
import { WorkspaceNavigation } from "@/features/workspace/WorkspaceNavigation";

const DocumentsPage = lazy(() => import("@/features/documents/DocumentsPage").then(({ DocumentsPage }) => ({ default: DocumentsPage })));
const TrendingPage = lazy(() => import("@/features/trending/TrendingPage").then(({ TrendingPage }) => ({ default: TrendingPage })));
const GithubPage = lazy(() => import("@/features/github/GithubPage").then(({ GithubPage }) => ({ default: GithubPage })));
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage").then(({ SettingsPage }) => ({ default: SettingsPage })));
const Jobs = lazy(() => import("@/features/careers/Jobs").then(({ Jobs }) => ({ default: Jobs })));
const Resumes = lazy(() => import("@/features/careers/Resumes").then(({ Resumes }) => ({ default: Resumes })));

function subscribeRoute(onChange: () => void) {
  const handle = (event: HashChangeEvent) => { if (acceptHashChange(event)) onChange(); };
  window.addEventListener("hashchange", handle);
  return () => window.removeEventListener("hashchange", handle);
}

function currentRoute() {
  return resolveWorkspaceRoute(window.location.hash.slice(1) || "/");
}

// 简报入口并入资料页：旧列表链接与未带选材的新建链接都回到 /documents。
// Task 5 的旧链接下线提示可在此旁扩展同形状的纯函数。
export function briefsRedirectTarget(route: string, confirmedCount: number) {
  if (route === "/briefs" || (route === "/briefs/new" && !confirmedCount)) return "/documents";
  return undefined;
}

export default function App() {
  const preview = new URLSearchParams(location.search).get("preview") === "1";
  const path = useSyncExternalStore(subscribeRoute, currentRoute);
  // 页内视图用查询参数（#/connections/github?view=notifications），路由匹配只取路径段。
  const route = path.split("?")[0];
  const routeQuery = new URLSearchParams(path.split("?")[1] ?? "");
  const briefWorkspace = route === "/briefs" || route.startsWith("/briefs/");
  const current = getPage(path);
  const health = useLoad<{ status: string }>(preview ? undefined : "/api/health");
  const refreshHealth = health.refresh;
  const assistant = assistantBase(path);
  const [chatSources, setChatSources] = useState<ConfirmedSource[]>();
  const [confirmed, setConfirmed] = useState<ConfirmedSource[]>([]);
  const history = useBriefHistory(path, preview);
  const { briefs } = history;
  const heading = useRef<HTMLHeadingElement>(null);
  const previousPath = useRef(path);

  // 简报入口并入资料页：旧列表链接与未带选材的新建链接都回到 /documents。
  const briefsRedirect = preview ? undefined : briefsRedirectTarget(route, confirmed.length);
  useEffect(() => {
    if (briefsRedirect) window.location.hash = briefsRedirect;
  }, [briefsRedirect]);

  useEffect(() => {
    if (previousPath.current !== path) {
      if (path === "/" && !preview) refreshHealth();
      if (previousPath.current === "/chat") setChatSources(undefined);
      if (previousPath.current === "/briefs/new") setConfirmed([]);
      heading.current?.focus();
      previousPath.current = path;
    }
  }, [path, preview, refreshHealth]);

  // /chat 与 /task 共用「AI 助手」标题（取 /chat 条目的名称）
  const title = (assistant ? getPage("/chat")?.name : current?.name) ?? "找不到页面";

  return (
    <div className="work-shell">
      <WorkspaceNavigation path={path} />
      <div className={path === "/" ? "work-surface dashboard-surface" : path === "/connections/activity" ? "work-surface prompt-surface feed-surface" : path === "/notes" || path.startsWith("/articles/") || briefWorkspace ? "work-surface prompt-surface notes-surface" : (route === "/settings" || path === "/daily" || path === "/assets/prompts" || path === "/assets/collections" || path === "/jobs" || path === "/jobs/resumes" || path === "/connections/trending" || path === "/documents" || route === "/connections/github") ? `work-surface ${path === "/daily" ? "daily-surface" : (path === "/assets/prompts" || path === "/assets/collections" || path === "/jobs" || path === "/jobs/resumes" || path === "/connections/trending" || path === "/documents" || route === "/connections/github") ? "prompt-surface" : "settings-surface"}` : assistant ? `work-surface assistant-surface ${path === "/chat" ? "work-surface-chat" : ""}` : "work-surface"}>
        <main className={`work-main ${assistant ? "work-main-assistant" : ""}`} id="main">
          <div className={(path === "/" || path === "/daily" || path === "/assets/prompts" || path === "/assets/skills" || path === "/assets/collections" || path === "/jobs" || path === "/jobs/resumes" || path === "/connections/trending" || path === "/documents" || route === "/connections/github" || path === "/connections/activity" || path === "/notes" || path.startsWith("/articles/") || briefWorkspace) ? "sr-only" : "work-intro"}>
            <div className="min-w-0">
              <h1 ref={heading} tabIndex={-1}>{title}</h1>
              {path === "/" && <p>整理本机资料，回查近期简报。</p>}
              {route === "/settings" && <p>管理模型接口、本地存储路径与界面偏好</p>}
              {path === "/documents" && <p>选择要用于简报的本机文件。</p>}
              {path === "/chat" && <p>结合会话上下文、确认的资料与工作流讨论问题。</p>}
              {path === "/task" && <p>输入目标，审阅助手给出的步骤，确认材料后开始执行。</p>}
              {path === "/assets/prompts" && <p>保存常用指令，按名称和标签查找并复用。</p>}
              {path === "/daily" && <p>阅读 AIHOT 每日 AI 日报与近期往期。</p>}
              {route === "/connections/github" && <p>查看仓库、通知、Issue、PR 和 Stars。</p>}
            </div>
            {path === "/" && <span className="work-date">
              {new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", weekday: "short" }).format(new Date())}
            </span>}
          </div>
          <Suspense fallback={<p role="status">正在加载页面…</p>}>
          {path === "/" && <Dashboard briefs={briefs} preview={preview} health={health} briefHistory={history} />}
          {path === "/documents" && <>
            <DocumentsPage preview={preview} onContinue={(target, sources) => {
              if (target === "brief") setConfirmed(sources);
              else setChatSources(sources);
              location.hash = target === "brief" ? "/briefs/new" : "/chat";
            }} />
            <BriefHistory history={history} preview={preview} />
          </>}
          {path === "/chat" && <ChatPage preview={preview} initialSources={chatSources} />}
          {path === "/task" && <TaskPage preview={preview} />}
          {path === "/daily" && <DailyPage preview={preview} />}
          {path === "/connections/trending" && <TrendingPage preview={preview} />}
          {route === "/connections/github" && <GithubPage preview={preview} view={routeQuery.get("view") ?? undefined} />}
          {path === "/assets/collections" && <CollectionsPage preview={preview} />}
          {path === "/assets/prompts" && <PromptPage preview={preview} />}
          {path === "/notes" && <NotesPage preview={preview} />}
          {(path === "/articles" || path.startsWith("/articles/")) && <ArticlesPage preview={preview} path={path} />}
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
          {briefWorkspace && !briefsRedirect && <BriefWorkspace path={path} history={history} sources={confirmed} preview={preview} />}
          {route === "/settings" && <SettingsPage focusIntegrations={routeQuery.get("section") === "integrations"} preview={preview} />}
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
