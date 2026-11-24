import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ArrowUpRight, FileText, RefreshCw } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { BriefList, BriefResult } from "@/features/briefs/BriefPages";
import { BriefComposer } from "@/features/briefs/BriefComposer";
import { ChatPage } from "@/features/chat/ChatPage";
import { DailyPage } from "@/features/daily/DailyPage";
import { PromptPage } from "@/features/prompts/PromptPage";
import { DocumentCatalog } from "@/features/documents/DocumentCatalog";
import { Reminders } from "@/features/reminders/Reminders";
import { SourcePicker, type ConfirmedSource } from "@/features/documents/SourcePicker";
import { exampleDocuments, type Brief } from "@/features/workspace/examples";
import { TaskPage } from "@/features/tasks/TaskPage";
import { useBriefHistory } from "@/features/briefs/useBriefHistory";
import { AssistantTabs, assistantBase, isAssistantPath } from "@/features/workspace/assistantTabs";
import { getPage, navigation } from "@/features/workspace/navigation";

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

function ServiceStatus() {
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      try {
        const response = await fetch("/api/health", { signal: controller.signal });
        const healthy = response.ok && (await response.json()).status === "ok";
        if (!controller.signal.aborted) setStatus(healthy ? "ready" : "failed");
      } catch {
        if (!controller.signal.aborted) setStatus("failed");
      }
    }
    void check();
    return () => controller.abort();
  }, [attempt]);

  return status === "failed" ? (
    <Alert variant="destructive" className="mb-5">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        无法连接本机服务。
        <Button variant="outline" onClick={() => {
          setStatus("loading");
          setAttempt((previous) => previous + 1);
        }}><RefreshCw aria-hidden="true" />重试</Button>
      </AlertDescription>
    </Alert>
  ) : (
    <p className="mb-4 text-sm text-muted-foreground" role="status">
      {status === "ready" ? "本机服务已就绪" : "正在检查本机服务…"}
    </p>
  );
}

function Home({ briefs, preview }: { briefs: Brief[]; preview: boolean }) {
  return (
    <div className="work-grid">
      <section className="work-pane work-feature">
        <h2>从本机资料新建简报</h2>
        <p className="max-w-sm text-muted-foreground">选取 PDF 或 Markdown，确认本轮片段，再生成带来源的简报。</p>
        <a className={buttonVariants()} href="#/documents">新建简报 <ArrowUpRight aria-hidden="true" /></a>
      </section>
      <section className="work-pane space-y-4">
        <div className="pane-heading"><h2 className="pane-title">最近资料</h2><a className="work-link" href="#/documents">查看全部</a></div>
        {preview ? (
          <ul className="divide-y">
            {exampleDocuments.map(({ name, format }) => (
              <li key={name} className="flex items-center gap-3 py-3 wrap-anywhere">
                <span className="work-tag">{format.toUpperCase()}</span>{name}
              </li>
            ))}
          </ul>
        ) : <p className="text-muted-foreground">在文档资料页查看本机目录。</p>}
      </section>
      {preview && (
        <section className="work-pane col-span-full space-y-3">
          <div className="pane-heading"><h2 className="pane-title">今日待办与动态摘要</h2><a className="work-link" href="#/connections/activity">查看消息流</a></div>
          <p className="text-muted-foreground">待办和平台动态将在相应功能开放后显示。</p>
        </section>
      )}
      {!preview && <Reminders summary />}
      <section className="work-pane col-span-full space-y-4">
        <div className="pane-heading"><h2 className="pane-title">近期简报</h2><a className="work-link" href="#/briefs">查看历史</a></div>
        <BriefList briefs={briefs.slice(0, 3)} />
      </section>
    </div>
  );
}

const CAREER_NAV_KEY = "mini-paw:show-career-navigation";

export default function App() {
  const preview = new URLSearchParams(location.search).get("preview") === "1";
  const path = useSyncExternalStore(subscribeRoute, currentRoute);
  const current = getPage(path);
  const assistant = assistantBase(path);
  const [showCareerNav, setShowCareerNav] = useState(() => {
    try {
      return localStorage.getItem(CAREER_NAV_KEY) !== "false";
    } catch {
      return true;
    }
  });

  function changeCareerNav(visible: boolean) {
    setShowCareerNav(visible);
    try {
      localStorage.setItem(CAREER_NAV_KEY, String(visible));
    } catch { /* Storage may be unavailable in this browser. */ }
  }

  const [confirmed, setConfirmed] = useState<ConfirmedSource[]>([]);
  const history = useBriefHistory(path, preview);
  const { briefs, brief } = history;
  const heading = useRef<HTMLHeadingElement>(null);
  const previousPath = useRef(path);

  useEffect(() => {
    if (previousPath.current !== path) {
      heading.current?.focus();
      previousPath.current = path;
    }
  }, [path]);

  // /chat 与 /task 共用「AI 助手」标题（取 /chat 条目的名称）
  const title = path === "/briefs/new" ? "新建简报" : brief?.title ??
    ((path.startsWith("/briefs/") ? "简报详情" : assistant ? getPage("/chat")?.name : current?.name) ?? "找不到页面");

  return (
    <div className="work-shell">
      <aside className="work-sidebar">
        <a href="#/" className="work-brand"><img src="/logo.svg" width="34" height="34" alt="" />mini-paw</a>
        <nav aria-label="工作台导航">
          {navigation.map(({ name, pages }) => {
            // /task 由页签进入，侧栏只显示 /chat（AI 助手）
            const links = pages.filter(({ path }) => path !== "/task" && (showCareerNav || (path !== "/jobs" && path !== "/jobs/resumes")));
            if (!links.length) return null;
            return (
              <div className="work-group" role="group" aria-label={name} key={name}>
                <div className="work-label">{name}</div>
                {links.map((page) => (
                  <a className="work-nav-link"
                    key={page.path} href={`#${page.path}`}
                    aria-current={(isAssistantPath(path) && isAssistantPath(page.path)) || current?.path === page.path ? "page" : undefined}>
                    <page.icon className="size-4 shrink-0" aria-hidden="true" />
                    <span>{page.name}</span>
                  </a>
                ))}
              </div>
            );
          })}
        </nav>
        <p className="work-local">本地工作区</p>
      </aside>
      <div className="work-surface">
        <header className="work-bar">
          <span>{current?.group ?? "工作区"} <span aria-hidden="true">/</span> <strong>{assistant ? title : current?.name ?? title}</strong></span>
          {preview && <span className="work-tag">页面预览 · 示例数据</span>}
        </header>
        <main className={`work-main ${assistant ? "work-main-chat" : ""}`} id="main">
          <div className="work-intro">
            <div className="min-w-0">
              <h1 ref={heading} tabIndex={-1}>{title}</h1>
              {path === "/" && <p>整理本机资料，回查近期简报。</p>}
              {path === "/documents" && <p>选择要用于简报的本机文件。</p>}
              {path === "/chat" && <p>结合会话上下文、确认的资料与工作流讨论问题。</p>}
              {path === "/task" && <p>输入目标，审阅助手给出的步骤，确认材料后开始执行。</p>}
              {path === "/assets/prompts" && <p>保存常用指令，按名称和标签查找并复用。</p>}
              {path === "/briefs/new" && <p>填写主题，核对本轮已确认的片段。</p>}
              {path === "/briefs" && <p>查看已生成的简报和来源。</p>}
              {path === "/daily" && <p>阅读 AIHOT 每日 AI 日报与近期往期。</p>}
            </div>
            {path === "/" && <span className="work-date">
              {new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", weekday: "short" }).format(new Date())}
            </span>}
            {path === "/daily" && (
              <a className={buttonVariants({ variant: "outline" })} href="https://aihot.news/" target="_blank" rel="noreferrer">
                打开 AIHOT <ArrowUpRight aria-hidden="true" />
              </a>
            )}
            {path === "/briefs" && <a className={buttonVariants()} href="#/documents">新建简报</a>}
            {path === "/briefs/new" && <a className="work-link inline-flex items-center gap-1" href="#/documents"><ArrowLeft className="size-4" aria-hidden="true" />返回资料</a>}
            {brief && <a className="work-link inline-flex items-center gap-1" href="#/briefs"><ArrowLeft className="size-4" aria-hidden="true" />返回历史</a>}
          </div>
          {/* 助手页签放在 .work-intro 之外：work-main-chat 下 .work-intro 为视觉隐藏块 */}
          {assistant && <AssistantTabs active={assistant} />}
          <Suspense fallback={<p role="status">正在加载页面…</p>}>
          {path === "/" && <>
            {!preview && <ServiceStatus />}
            {history.loading && <p role="status">正在读取简报历史…</p>}
            {history.listError && <p role="alert">{history.listError} <Button variant="outline" onClick={history.retry}><RefreshCw aria-hidden="true" />重试</Button></p>}
            <Home briefs={briefs} preview={preview} />
          </>}
          {path === "/documents" && (
            <>
              <SourcePicker examples={preview ? exampleDocuments : undefined} onConfirm={setConfirmed} />
              {!preview && <DocumentCatalog />}
              {confirmed.length > 0 && (
                <section className="work-pane mt-4 flex flex-wrap items-center justify-between gap-4">
                  <p role="status">已确认 {confirmed.length} 份片段</p>
                  <a className={buttonVariants()} href="#/briefs/new"><FileText aria-hidden="true" />新建简报</a>
                </section>
              )}
            </>
          )}
          {path === "/chat" && <ChatPage preview={preview} />}
          {path === "/task" && <TaskPage preview={preview} />}
          {path === "/daily" && <DailyPage preview={preview} />}
          {path === "/assets/prompts" && <PromptPage preview={preview} />}
          {preview && (path === "/connections/activity" || path === "/jobs" || path.startsWith("/jobs/")) && (
            <section className="work-pane space-y-3">
              <p>求职与提醒功能使用本机业务记录，请进入工作台操作。</p>
              <a className={buttonVariants()} href={`/${location.hash}`}>打开工作台</a>
            </section>
          )}
          {!preview && path === "/connections/activity" && <Reminders />}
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
          {path === "/settings" && <SettingsPage preview={preview} showCareerNav={showCareerNav} onCareerNavChange={changeCareerNav} />}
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
