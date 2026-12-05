import { acceptHashChange } from "@/lib/useHashLeaveGuard";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { buttonVariants } from "@/components/ui/button";
import { Dashboard } from "@/features/dashboard/Dashboard";
import { BriefWorkspace } from "@/features/briefs/BriefPages";
import { ChatPage, type ChatModeDraft } from "@/features/chat/ChatPage";
import { PromptPage } from "@/features/prompts/PromptPage";
import { NotesPage } from "@/features/notes/NotesPage";
import { SkillsPage } from "@/features/skills/SkillsPage";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import { TaskPage, type TaskModeDraft } from "@/features/tasks/TaskPage";
import { useBriefFilters } from "@/features/briefs/BriefPages";
import { useBriefHistory } from "@/features/briefs/useBriefHistory";
import { assistantBase } from "@/features/workspace/assistantTabs";
import { getPage, libraryTabForPath, offlineNoticeRoute, resolveWorkspaceRoute } from "@/features/workspace/navigation";
import { WorkspaceNavigation } from "@/features/workspace/WorkspaceNavigation";
import { handoffTarget, type Handoff } from "@/features/workspace/handoff";

const DocumentsPage = lazy(() => import("@/features/documents/DocumentsPage").then(({ DocumentsPage }) => ({ default: DocumentsPage })));
const SettingsPage = lazy(() => import("@/features/settings/SettingsPage").then(({ SettingsPage }) => ({ default: SettingsPage })));

function subscribeRoute(onChange: () => void) {
  const handle = (event: HashChangeEvent) => { if (acceptHashChange(event)) onChange(); };
  window.addEventListener("hashchange", handle);
  return () => window.removeEventListener("hashchange", handle);
}

function currentRoute() {
  return resolveWorkspaceRoute(window.location.hash.slice(1) || "/");
}

// 简报入口并入资料页：旧历史链接打开简报页签，缺少确认资料的新建链接回到资料列表。
export function briefsRedirectTarget(route: string, confirmedCount: number) {
  if (route === "/briefs") return "/documents?tab=briefs";
  if (route === "/briefs/new" && !confirmedCount) return "/documents";
  return undefined;
}

export default function App() {
  const preview = new URLSearchParams(location.search).get("preview") === "1";
  const path = useSyncExternalStore(subscribeRoute, currentRoute);
  // 页内视图用查询参数，路由匹配只取路径段。
  const [route, query] = path.split("?");
  const search = new URLSearchParams(query);
  const briefWorkspace = route === "/briefs" || route.startsWith("/briefs/");
  const current = getPage(path);
  const assistant = assistantBase(route);
  const [confirmed, setConfirmed] = useState<ConfirmedSource[]>([]);
  // 传 route（查询已剥离）：#/documents?doc=… 深链刷新时简报历史也要照常加载。
  const history = useBriefHistory(route, preview);
  // 简报历史的搜索/筛选唯一状态源在 App：文档资料页内嵌列表与 /briefs 路由列表共用，
  // 深链详情返回（/documents?tab=briefs）后搜索词与筛选原样恢复。
  const briefFilters = useBriefFilters();
  // 嵌入简报详情打开时隐藏顶栏资料类型分段条；离开 /documents 路由段即复位。
  const [briefDetailOpen, setBriefDetailOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousPath = useRef(path);
  const chatDraft = useRef<ChatModeDraft>(undefined);
  const taskDraft = useRef<TaskModeDraft>(undefined);
  const [handoff, setHandoff] = useState<Handoff>();

  function handleHandoff(next: Handoff) {
    setHandoff(next);
  }

  // 简报入口并入资料页：旧历史链接打开简报页签，缺少确认资料的新建链接回到资料列表。
  const briefsRedirect = briefsRedirectTarget(route, confirmed.length);
  useEffect(() => {
    if (briefsRedirect) window.location.hash = briefsRedirect;
  }, [briefsRedirect]);

  // 已下线的旧链接统一提示「功能已下线」：记录仍保留在本机，可通过备份访问。
  const offline = offlineNoticeRoute(route);

  useEffect(() => {
    if (previousPath.current !== path) {
      if (previousPath.current === "/briefs/new") setConfirmed([]);
      // 嵌入简报详情随路由段关闭（同段内查询变化不重置）。
      if (route !== "/documents") setBriefDetailOpen(false);
      // 交接未被目标子视图消费就离开目标页时丢弃（按路由段比对，忽略 ?doc= 查询）。
      if (handoff && handoffTarget(handoff).split("?")[0] !== path.split("?")[0]) setHandoff(undefined);
      heading.current?.focus();
      previousPath.current = path;
    }
  }, [path, handoff, route]);

  // /chat、/task 已是助手组的真实页面，标题直接取当前模式名称（Chat / Agent）。
  const title = offline ? "功能已下线" : current?.name ?? "找不到页面";

  return (
    <div className="work-shell">
      <WorkspaceNavigation path={path} briefDetailOpen={briefDetailOpen} />
      <div className={route === "/dashboard" ? "work-surface dashboard-surface" : route === "/notes" || briefWorkspace ? "work-surface prompt-surface notes-surface" : (offline || route === "/settings" || route === "/documents" || route === "/assets/prompts") ? `work-surface ${route === "/settings" ? "settings-surface" : route === "/documents" ? "prompt-surface documents-surface" : "prompt-surface"}` : assistant ? `work-surface assistant-surface ${route === "/chat" ? "work-surface-chat" : ""}` : "work-surface"}>
        <main className={`work-main ${assistant ? "work-main-assistant" : ""}`} id="main">
          <div className={(route === "/dashboard" || route === "/documents" || route === "/assets/prompts" || route === "/assets/skills" || route === "/notes" || briefWorkspace) ? "sr-only" : "work-intro"}>
            <div className="min-w-0">
              <h1 ref={heading} tabIndex={-1}>{title}</h1>
              {route === "/settings" && <p>管理模型接口、本地存储路径与界面偏好</p>}
              {route === "/dashboard" && <p>整理本机资料，回查近期简报。</p>}
              {route === "/documents" && <p>选择要用于简报的本机文件。</p>}
              {/* Chat / Agent 的文案与导航条目同源，避免两处各写一份。 */}
              {(route === "/chat" || route === "/task") && <p>{current?.description}</p>}
              {route === "/assets/prompts" && <p>保存常用指令，按名称和标签查找并复用。</p>}
            </div>
            {route === "/dashboard" && <span className="work-date">
              {new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", weekday: "short" }).format(new Date())}
            </span>}
          </div>
          <Suspense fallback={<p role="status">正在加载页面…</p>}>
          {/* 工作台面板恢复为 /dashboard 入口：默认入口仍是助手（/ → /chat），面板自身按需拉取数据。 */}
          {route === "/dashboard" && <Dashboard briefs={history.briefs} preview={preview} briefHistory={history} />}
          {route === "/documents" && <DocumentsPage preview={preview} history={history}
            focusDocument={search.get("doc") ?? undefined}
            libraryTab={libraryTabForPath(path)}
            onLibraryTabChange={(tab) => { location.hash = tab === "briefs" ? "/documents?tab=briefs" : "/documents"; }}
            briefFilters={briefFilters}
            onBriefDetailOpenChange={setBriefDetailOpen}
            onContinue={(target, sources) => {
              if (target === "brief") { setConfirmed(sources); location.hash = "/briefs/new"; }
              // 带入 Chat 走一次性交接通道（片段已确认，goal 留空）。
              else { handleHandoff({ kind: "composer", mode: "chat", goal: "", sources }); location.hash = "/chat"; }
            }} />}
          {/* handoff 挂载时经 props 注入目标子视图，离开目标路由时已在上面丢弃。 */}
          {/* Chat 的 initialGoal 刻意按真值过滤：新建对话/资料带入是「无 goal」交接（goal 为空时不注入），
              ChatPage 里存储草稿通道只在无 props goal 时生效，空 goal 不能把它压掉。 */}
          {route === "/chat" && <ChatPage preview={preview} modeDraft={chatDraft}
            initialGoal={handoff?.kind === "composer" && handoff.mode === "chat" && handoff.goal ? handoff.goal : undefined}
            initialSources={handoff?.kind === "composer" && handoff.mode === "chat" ? handoff.sources : undefined}
            initialSessionId={handoff?.kind === "chat" ? handoff.sessionId : undefined} />}
          {route === "/task" && <TaskPage preview={preview} modeDraft={taskDraft}
            initialGoal={handoff?.kind === "composer" && handoff.mode === "agent" ? handoff.goal : undefined}
            initialSources={handoff?.kind === "composer" && handoff.mode === "agent" && handoff.sources.length ? handoff.sources : undefined}
            initialTaskId={handoff?.kind === "task" ? handoff.taskId : undefined} />}
          {route === "/assets/prompts" && <PromptPage preview={preview} />}
          {route === "/notes" && <NotesPage preview={preview} />}
          {briefWorkspace && !briefsRedirect && <BriefWorkspace path={path} history={history} sources={confirmed} preview={preview} filters={briefFilters} />}
          {route === "/settings" && <SettingsPage preview={preview} />}
          {route === "/assets/skills" && <SkillsPage preview={preview} />}
          {offline && <section className="work-pane space-y-3" aria-label="功能已下线提示">
            <p className="text-muted-foreground">该功能已在本版本中下线。相关记录仍完整保留在本机，可从备份中恢复查看，并没有被删除。</p>
            <a className={buttonVariants()} href="#/">返回 AI 助手</a>
          </section>}
          {current && !current.ready && <div className="work-pane">
            <h2 className="pane-title mb-3">{current.name}</h2>
            <p className="text-muted-foreground">{current.description}</p>
            <p className="mt-4 text-sm text-muted-foreground">
              {current.phase ? `功能计划于 ${current.phase} 完善。` : "功能待后续完善。"}
            </p>
          </div>}
          {!current && !offline && <div className="work-pane"><a className="work-link" href="#/">返回 AI 助手</a></div>}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
