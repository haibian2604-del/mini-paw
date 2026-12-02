import { acceptHashChange } from "@/lib/useHashLeaveGuard";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Dashboard } from "@/features/dashboard/Dashboard";
import { buttonVariants } from "@/components/ui/button";
import { BriefWorkspace } from "@/features/briefs/BriefPages";
import { ChatPage } from "@/features/chat/ChatPage";
import { useLoad } from "@/lib/api";
import { PromptPage } from "@/features/prompts/PromptPage";
import { NotesPage } from "@/features/notes/NotesPage";
import { SkillsPage } from "@/features/skills/SkillsPage";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import { TaskPage } from "@/features/tasks/TaskPage";
import { useBriefHistory } from "@/features/briefs/useBriefHistory";
import { emptyHomeComposer, type HomeComposer } from "@/features/dashboard/Dashboard";
import { assistantBase } from "@/features/workspace/assistantTabs";
import { getPage, offlineNoticeRoute, resolveWorkspaceRoute } from "@/features/workspace/navigation";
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

// 简报入口并入资料页：旧列表链接与未带选材的新建链接都回到 /documents。
export function briefsRedirectTarget(route: string, confirmedCount: number) {
  if (route === "/briefs" || (route === "/briefs/new" && !confirmedCount)) return "/documents";
  return undefined;
}

export default function App() {
  const preview = new URLSearchParams(location.search).get("preview") === "1";
  const path = useSyncExternalStore(subscribeRoute, currentRoute);
  // 页内视图用查询参数，路由匹配只取路径段。
  const route = path.split("?")[0];
  const briefWorkspace = route === "/briefs" || route.startsWith("/briefs/");
  const current = getPage(path);
  const health = useLoad<{ status: string }>(preview ? undefined : "/api/health");
  const refreshHealth = health.refresh;
  const assistant = assistantBase(route);
  const [confirmed, setConfirmed] = useState<ConfirmedSource[]>([]);
  // 传 route（查询已剥离）：#/documents?doc=… 深链刷新时简报历史也要照常加载。
  const history = useBriefHistory(route, preview);
  const { briefs } = history;
  const heading = useRef<HTMLHeadingElement>(null);
  const previousPath = useRef(path);
  // 「最近工作」面板开合状态（顶栏开关 + 首页面板本体）。
  const [recentOpen, setRecentOpen] = useState(false);
  // 首页 composer 的模式与分模式草稿：App 持有，进入子视图再返回后原样恢复。
  const [homeComposer, setHomeComposer] = useState<HomeComposer>(emptyHomeComposer);
  // 一次性交接：首页提交 /「最近工作」点击写入后跳转，目标子视图挂载时经 props 消费；
  // 未被消费就离开目标页时在这里丢弃，避免串到下一次进入。
  const [handoff, setHandoff] = useState<Handoff>();

  function handleHandoff(next: Handoff) {
    setHandoff(next);
  }

  // 简报入口并入资料页：旧列表链接与未带选材的新建链接都回到 /documents。
  const briefsRedirect = preview ? undefined : briefsRedirectTarget(route, confirmed.length);
  useEffect(() => {
    if (briefsRedirect) window.location.hash = briefsRedirect;
  }, [briefsRedirect]);

  // 已下线的旧链接统一提示「功能已下线」：记录仍保留在本机，可通过备份访问。
  const offline = offlineNoticeRoute(route);

  useEffect(() => {
    if (previousPath.current !== path) {
      if (path === "/" && !preview) refreshHealth();
      if (previousPath.current === "/briefs/new") setConfirmed([]);
      // 回到首页时「最近」面板回到收起态。
      setRecentOpen(false);
      // 交接未被目标子视图消费就离开目标页时丢弃（按路由段比对，忽略 ?doc= 查询）。
      if (handoff && handoffTarget(handoff).split("?")[0] !== path.split("?")[0]) setHandoff(undefined);
      heading.current?.focus();
      previousPath.current = path;
    }
  }, [path, preview, refreshHealth, handoff]);

  // /chat、/task 已是工作台组的真实页面，标题直接取当前条目名称（Chat / Agent）。
  const title = offline ? "功能已下线" : current?.name ?? "找不到页面";

  return (
    <div className="work-shell">
      <WorkspaceNavigation path={path} recentOpen={recentOpen} onRecentToggle={setRecentOpen} />
      <div className={route === "/" ? "work-surface dashboard-surface" : route === "/notes" || briefWorkspace ? "work-surface prompt-surface notes-surface" : (offline || route === "/settings" || route === "/documents" || route === "/assets/prompts") ? `work-surface ${route === "/settings" ? "settings-surface" : route === "/documents" ? "prompt-surface documents-surface" : "prompt-surface"}` : assistant ? `work-surface assistant-surface ${route === "/chat" ? "work-surface-chat" : ""}` : "work-surface"}>
        <main className={`work-main ${assistant ? "work-main-assistant" : ""}`} id="main">
          <div className={(route === "/" || route === "/documents" || route === "/assets/prompts" || route === "/assets/skills" || route === "/notes" || briefWorkspace) ? "sr-only" : "work-intro"}>
            <div className="min-w-0">
              <h1 ref={heading} tabIndex={-1}>{title}</h1>
              {route === "/" && <p>整理本机资料，回查近期简报。</p>}
              {route === "/settings" && <p>管理模型接口、本地存储路径与界面偏好</p>}
              {route === "/documents" && <p>选择要用于简报的本机文件。</p>}
              {/* Chat / Agent 的文案与导航条目同源，避免两处各写一份。 */}
              {(route === "/chat" || route === "/task") && <p>{current?.description}</p>}
              {route === "/assets/prompts" && <p>保存常用指令，按名称和标签查找并复用。</p>}
            </div>
            {route === "/" && <span className="work-date">
              {new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", weekday: "short" }).format(new Date())}
            </span>}
          </div>
          <Suspense fallback={<p role="status">正在加载页面…</p>}>
          {route === "/" && <Dashboard briefs={briefs} preview={preview} health={health} briefHistory={history}
            recentOpen={recentOpen} onHandoff={handleHandoff} onRecentClose={() => setRecentOpen(false)}
            homeComposer={homeComposer} onHomeComposerChange={setHomeComposer} />}
          {route === "/documents" && <DocumentsPage preview={preview} history={history}
            // 「最近工作 · 资料」深链：doc 查询经 handoff 注入，进入页面后定位预览。
            focusDocument={handoff?.kind === "document" ? handoff.name : undefined}
            onContinue={(target, sources) => {
              if (target === "brief") { setConfirmed(sources); location.hash = "/briefs/new"; }
              // 带入 Chat 与首页 composer 走同一条 handoff 通道（片段已确认，goal 留空）。
              else { handleHandoff({ kind: "composer", mode: "chat", goal: "", sources }); location.hash = "/chat"; }
            }} />}
          {/* handoff 挂载时经 props 注入目标子视图，离开目标路由时已在上面丢弃。 */}
          {/* Chat 的 initialGoal 刻意按真值过滤：新建对话/资料带入是「无 goal」交接（goal 为空时不注入），
              ChatPage 里存储草稿通道只在无 props goal 时生效，空 goal 不能把它压掉。 */}
          {route === "/chat" && <ChatPage preview={preview}
            initialGoal={handoff?.kind === "composer" && handoff.mode === "chat" && handoff.goal ? handoff.goal : undefined}
            initialSources={handoff?.kind === "composer" && handoff.mode === "chat" ? handoff.sources : undefined}
            initialSessionId={handoff?.kind === "chat" ? handoff.sessionId : undefined} />}
          {route === "/task" && <TaskPage preview={preview}
            initialGoal={handoff?.kind === "composer" && handoff.mode === "agent" ? handoff.goal : undefined}
            initialSources={handoff?.kind === "composer" && handoff.mode === "agent" && handoff.sources.length ? handoff.sources : undefined}
            initialTaskId={handoff?.kind === "task" ? handoff.taskId : undefined} />}
          {route === "/assets/prompts" && <PromptPage preview={preview} />}
          {route === "/notes" && <NotesPage preview={preview} />}
          {briefWorkspace && !briefsRedirect && <BriefWorkspace path={path} history={history} sources={confirmed} preview={preview} />}
          {route === "/settings" && <SettingsPage preview={preview} />}
          {route === "/assets/skills" && <SkillsPage preview={preview} />}
          {offline && <section className="work-pane space-y-3" aria-label="功能已下线提示">
            <p className="text-muted-foreground">该功能已在本版本中下线。相关记录仍完整保留在本机，可从备份中恢复查看，并没有被删除。</p>
            <a className={buttonVariants()} href="#/">返回工作台</a>
          </section>}
          {current && !current.ready && <div className="work-pane">
            <h2 className="pane-title mb-3">{current.name}</h2>
            <p className="text-muted-foreground">{current.description}</p>
            <p className="mt-4 text-sm text-muted-foreground">
              {current.phase ? `功能计划于 ${current.phase} 完善。` : "功能待后续完善。"}
            </p>
          </div>}
          {!current && !offline && <div className="work-pane"><a className="work-link" href="#/">返回工作台</a></div>}
          </Suspense>
        </main>
      </div>
    </div>
  );
}
