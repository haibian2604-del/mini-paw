import { ArrowUp, Bot, NotebookPen, Plus, Upload } from "lucide-react";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useLoad, type Document } from "@/lib/api";
import { SourcePickerModal } from "@/features/assistant/Controls";
import * as chatApi from "@/features/chat/api";
import { listTasks, type Task } from "@/features/tasks/api";
import { NoteEditor, type NoteEditorActions } from "@/features/notes/NoteEditor";
import * as notesApi from "@/features/notes/api";
import { createNotesFlow, type NoteDraft, type NotesView } from "@/features/notes/notesFlow";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import { workspaceHealthState, type WorkspaceHealth } from "@/features/workspace/health";
import { exampleChatSessions, exampleDocuments, exampleTasks, type Brief } from "@/features/workspace/examples";
import { handoffTarget, type Handoff } from "@/features/workspace/handoff";

type Source = { name: string; updated_at?: number };
const when = (date: string | number) => new Date(date).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

// 首页 composer 的分模式草稿（文本 + 已确认片段）与当前模式。
// 状态由 App 持有：进入 Chat / Agent 子视图再返回后，原模式草稿仍在首页 composer 恢复。
export type HomeComposer = {
  mode: "chat" | "agent";
  drafts: Record<"chat" | "agent", { text: string; sources: ConfirmedSource[] }>;
};

export const emptyHomeComposer = (): HomeComposer => ({
  mode: "chat",
  drafts: { chat: { text: "", sources: [] }, agent: { text: "", sources: [] } },
});

// 预览下点开的示例编辑器视图：静态空草稿，零请求。
const exampleNoteView: NotesView = {
  query: "", items: [], nextOffset: null, loading: false, loadingMore: false,
  readingBusy: false, dirty: false, saving: false, confirmClose: false, deleting: false,
  draft: { title: "", body: "" },
};

const ACTIVITY_TABS = [
  { key: "chats", name: "对话历史", loading: "正在读取对话…", empty: "还没有对话记录。" },
  { key: "tasks", name: "任务", loading: "正在读取任务…", empty: "还没有任务记录。" },
  { key: "docs", name: "资料", loading: "正在读取资料…", empty: "还没有导入的资料。" },
  { key: "briefs", name: "简报", loading: "正在读取简报…", empty: "还没有简报。" },
] as const;
type TabKey = (typeof ACTIVITY_TABS)[number]["key"];
const TASK_STATUS = { planning: "规划中", awaiting_confirmation: "待确认", running: "执行中", completed: "已完成", failed: "失败", cancelled: "已取消" } as const;

// 会话/任务列表加载：独立于 useLoad（App 层测试的桩会返回任意 JSON，这里对非数组兜底为空列表）。
function useActivityList<T>(load: () => Promise<T[]>, enabled: boolean) {
  const [state, setState] = useState<{ loading: boolean; error: string; items: T[] }>({ loading: enabled, error: "", items: [] });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setState({ loading: true, error: "", items: [] });
    load().then(
      (items) => { if (!cancelled) setState({ loading: false, error: "", items }); },
      (error: unknown) => {
        if (!cancelled) setState({ loading: false, error: error instanceof Error ? error.message : "读取失败。", items: [] });
      },
    );
    return () => { cancelled = true; };
    // 刻意只依赖 [enabled, attempt]：load 是模块级 api 的稳定闭包，retry 用 attempt 重放。
  }, [enabled, attempt]);
  return { ...state, retry: () => setAttempt((value) => value + 1) };
}

type ActivityRow = {
  key: string;
  title: string;
  detail?: string;
  meta: string;
  // href 记录用普通链接（简报详情路由今天就能用）；其余记录经 handoff 跳转（目标 hash 统一由 handoffTarget 给出）。
  href?: string;
  handoff?: Handoff;
};

export function Dashboard({ briefs, preview, health: sharedHealth, briefHistory, recentOpen = false, onHandoff, onRecentClose, homeComposer, onHomeComposerChange }: {
  briefs: Brief[];
  preview: boolean;
  health?: WorkspaceHealth;
  briefHistory?: { loading: boolean; listError: string; retry: () => void };
  // 「最近」面板开合状态由 App 持有（≤940px 时 .activity:not(.is-open) 隐藏）。
  recentOpen?: boolean;
  onHandoff?: (handoff: Handoff) => void;
  onRecentClose?: () => void;
  // 首页 composer 的模式与草稿快照（App 持有，跨子视图往返保留）；缺省时组件内自持。
  homeComposer?: HomeComposer;
  onHomeComposerChange?: (next: HomeComposer) => void;
}) {
  const sources = useLoad<{ items: Source[] }>(preview ? undefined : "/api/sources");
  const catalog = useLoad<{ items: Document[] }>(preview ? undefined : "/api/documents");
  const pageHealth = useLoad<{ status: string }>(preview || sharedHealth ? undefined : "/api/health");
  const health = sharedHealth ?? pageHealth;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  // 快速记录：与随记页共用同一个 notesFlow + NoteEditor（同一个 createNote POST）。
  const [exampleNoteOpen, setExampleNoteOpen] = useState(false);
  const [, noteForce] = useReducer((count: number) => count + 1, 0);
  const notesFlow = useMemo(() => (preview ? undefined : createNotesFlow(notesApi, noteForce)), [preview]);
  const noteView = notesFlow?.view();
  const noteEditorView = preview ? (exampleNoteOpen ? exampleNoteView : undefined) : noteView;
  const noteActions: NoteEditorActions = notesFlow
    ? {
        change: (patch: Partial<NoteDraft>) => notesFlow.change(patch),
        save: () => void notesFlow.save(),
        requestClose: () => notesFlow.requestClose(),
        discard: () => notesFlow.discard(),
        resume: () => notesFlow.resume(),
      }
    : {
        change: () => {}, save: () => {},
        requestClose: () => setExampleNoteOpen(false), discard: () => setExampleNoteOpen(false), resume: () => {},
      };
  const healthState = workspaceHealthState(health);

  // 「最近工作」数据：会话与任务独立加载（各自 loading / 失败 / 重试），
  // 资料复用上面的 useLoad，简报用 App 传入的 briefHistory。
  const sessions = useActivityList(
    () => chatApi.listSessions().then((items) => (Array.isArray(items) ? items : [])),
    !preview,
  );
  const tasks = useActivityList(
    () => listTasks().then((items) => (Array.isArray(items) ? items : [])),
    !preview,
  );

  // 首页 composer：Chat / Agent 各自保有一份草稿（文本 + 已确认片段），切换互不串扰。
  // 模式与草稿的快照由 App 持有：本组件卸载（进入子视图）后，返回首页时从这里原样恢复；
  // 每次提交后的最新值经 effect 镜像回 App。props 未传（局部/SSR 使用）时退化为组件内自持。
  const [composer, setComposer] = useState<HomeComposer>(homeComposer ?? emptyHomeComposer());
  const { mode, drafts } = composer;
  const draft = drafts[mode];
  useEffect(() => { onHomeComposerChange?.(composer); }, [composer]);
  const setMode = (next: "chat" | "agent") => setComposer((current) => ({ ...current, mode: next }));
  const updateDraft = (patch: Partial<{ text: string; sources: ConfirmedSource[] }>) =>
    setComposer((current) => ({ ...current, drafts: { ...current.drafts, [current.mode]: { ...current.drafts[current.mode], ...patch } } }));
  // 输入法组字标记（与 ChatPage 相同的 composition 事件 + isComposing/keyCode 229 双保险）。
  const composing = useRef(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);

  // 活动页签：切换时重置搜索（搜索只作用于当前分类）。
  const [tab, setTab] = useState<TabKey>("chats");
  const [query, setQuery] = useState("");
  const activeTab = ACTIVITY_TABS.find(({ key }) => key === tab)!;

  async function upload(files: FileList | null) {
    if (!files?.length || preview || busy) return;
    setBusy(true);
    setNotice("");
    const results: string[] = [];
    for (const file of Array.from(files)) {
      try {
        if (!/\.(pdf|md)$/i.test(file.name) || file.size > 10 * 1024 * 1024 || !file.size) throw Error("请选择 10 MiB 以内的 PDF / Markdown 文件");
        const response = await fetch(`/api/sources/import?name=${encodeURIComponent(file.name)}`, {
          method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file,
        });
        const data = await response.json();
        if (!response.ok) throw Error(data.error?.message ?? "导入失败");
        results.push(`${file.name} 已导入`);
      } catch (error) { results.push(`${file.name} · ${error instanceof Error ? error.message : "导入失败"}`); }
    }
    sources.refresh();
    catalog.refresh();
    setNotice(results.join("；"));
    setBusy(false);
    if (fileInput.current) fileInput.current.value = "";
  }

  function start(handoff: Handoff, hash: string) {
    onHandoff?.(handoff);
    location.hash = hash;
  }

  function submitComposer() {
    const goal = draft.text.trim();
    if (preview || !goal) return;
    // 交接：goal + 已确认片段交 App 层，目标子视图挂载时消费。
    start({ kind: "composer", mode, goal, sources: draft.sources }, handoffTarget({ kind: "composer", mode, goal, sources: draft.sources }));
  }

  // 「新建对话」：空目标的 composer 交接（空白流程），目标 hash 同样出自 handoffTarget。
  const newChatHandoff: Handoff = { kind: "composer", mode: "chat", goal: "", sources: [] };

  // 记录行：标题 / 摘要 / 时间；搜索只匹配当前页签的记录。
  const queryValue = query.trim().toLowerCase();
  const matches = (row: ActivityRow) => !queryValue || [row.title, row.detail].some((text) => text?.toLowerCase().includes(queryValue));

  const chatRows: ActivityRow[] = (preview ? exampleChatSessions : sessions.items).map((session) => ({
    key: session.id,
    title: session.title,
    detail: session.turns?.length ? session.turns[session.turns.length - 1].user_text : undefined,
    meta: when(session.updated_at),
    handoff: { kind: "chat", sessionId: session.id },
  }));
  const taskRows: ActivityRow[] = (preview ? exampleTasks : tasks.items).map((task: Task) => ({
    key: task.id,
    title: task.goal,
    detail: TASK_STATUS[task.status],
    meta: when(task.finished_at ?? task.started_at ?? task.created_at),
    handoff: { kind: "task", taskId: task.id },
  }));
  const index = new Map((preview ? [] : catalog.data?.items ?? []).map((document) => [document.relative_path, document.available]));
  const sourceItems = preview ? [] : sources.data?.items ?? [];
  // 资料页签：优先按 sources（带更新时间）列出；读取失败时退回归档目录。
  const docBase: (Source | Document)[] = sources.error
    ? catalog.data?.items ?? []
    : [...sourceItems].sort((a: Source, b: Source) => (b.updated_at ?? 0) - (a.updated_at ?? 0));
  const docRows: ActivityRow[] = preview
    ? exampleDocuments.map(({ name }) => ({ key: name, title: name, detail: "示例资料", meta: "示例" }))
    : docBase.map((item) => {
        const name = "relative_path" in item ? item.relative_path : item.name;
        const available = index.get(name);
        return {
          key: name,
          title: name,
          detail: available === undefined ? "待归档" : available ? "已归档 · 可用" : "原文件不可用",
          meta: "relative_path" in item ? "本机资料" : item.updated_at !== undefined ? when(item.updated_at * 1000) : "本机资料",
          handoff: { kind: "document", name },
        };
      });
  const briefRows: ActivityRow[] = [...briefs]
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
    .map((brief) => ({
      key: brief.id,
      title: brief.title,
      detail: (brief.summary || brief.markdown || "").replace(/[#*\[\]]/g, "").slice(0, 80),
      meta: `${brief.sources.length} 份来源${Number.isNaN(Date.parse(brief.date)) ? "" : ` · ${when(brief.date)}`}`,
      href: `#/briefs/${brief.id}`,
    }));
  const rowsByTab: Record<TabKey, ActivityRow[]> = { chats: chatRows, tasks: taskRows, docs: docRows, briefs: briefRows };

  function renderTabList() {
    const rows = rowsByTab[tab].filter(matches);
    const banner = (error: string, retry: () => void) =>
      <p role="alert" className="activity-state">{error}<button type="button" className="activity-retry" onClick={retry}>重试</button></p>;
    if (tab === "chats" && sessions.loading) return <p role="status" className="activity-state">{activeTab.loading}</p>;
    if (tab === "tasks" && tasks.loading) return <p role="status" className="activity-state">{activeTab.loading}</p>;
    if (tab === "docs" && !preview && !sources.error && !sources.data) return <p role="status" className="activity-state">{activeTab.loading}</p>;
    if (tab === "briefs" && !preview && briefHistory?.loading) return <p role="status" className="activity-state">{activeTab.loading}</p>;
    // 错误横幅叠加在可用数据上：chats/tasks/briefs 失败时列表清空只剩横幅；
    // 资料页签失败仍渲染目录兜底行，简报失败时 App 会保留旧列表继续展示旧数据。
    const errorNode =
      tab === "chats" && sessions.error ? banner(sessions.error, sessions.retry)
      : tab === "tasks" && tasks.error ? banner(tasks.error, tasks.retry)
      : tab === "docs" && sources.error ? banner(sources.error, () => { sources.refresh(); catalog.refresh(); })
      : tab === "briefs" && !preview && briefHistory?.listError ? banner(briefHistory.listError, briefHistory.retry)
      : null;
    if (errorNode && !rows.length) return errorNode;
    const list = rows.map((row) => row.href
      ? <a key={row.key} className="record" href={row.href}><strong>{row.title}</strong>{row.detail && <span>{row.detail}</span>}<small>{row.meta}</small></a>
      : <button key={row.key} type="button" className="record"
          onClick={() => { if (row.handoff) start(row.handoff, handoffTarget(row.handoff)); }}>
          <strong>{row.title}</strong>{row.detail && <span>{row.detail}</span>}<small>{row.meta}</small>
        </button>);
    return errorNode ? <>{errorNode}{list}</> : rows.length ? list
      : <p className={`activity-state${queryValue ? " activity-empty" : ""}`}>{queryValue ? "没有匹配的记录" : activeTab.empty}</p>;
  }

  return (
    <div className="dashboard space-y-3">
      {!preview && healthState === "failed" && <button className="dashboard-status" onClick={health.refresh}>
        <span aria-hidden="true" />服务连接失败 · 重试
      </button>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      <div className="home-grid">
        <section className="home-canvas" aria-label="开始新工作">
          <div className="home-stage">
            <div className="prism" aria-hidden="true" />
            <h2 className="home-title">今天想处理什么？</h2>
            <p className="home-lead">聊聊你的想法，或选几份资料一起梳理。</p>
          </div>
          <div className="home-actions">
            <button type="button" className="home-action" onClick={() => { setMode("agent"); composerRef.current?.focus(); }}>
              <span className="tile-icon" aria-hidden="true"><Bot /></span>
              <span><b>开始 Agent</b><small>先审阅计划，再执行任务</small></span>
            </button>
            <button type="button" className="home-action" disabled={preview || busy} onClick={() => fileInput.current?.click()}
              onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void upload(event.dataTransfer.files); }}>
              <span className="tile-icon is-peach" aria-hidden="true"><Upload /></span>
              <span><b>导入资料</b><small>添加 PDF 或 Markdown</small></span>
            </button>
            <button type="button" className="home-action" aria-haspopup="dialog"
              onClick={() => (preview ? setExampleNoteOpen(true) : notesFlow?.edit())}>
              <span className="tile-icon is-green" aria-hidden="true"><NotebookPen /></span>
              <span><b>快速记录</b><small>保存一条随记</small></span>
            </button>
          </div>
          <form className="home-composer" onSubmit={(event) => { event.preventDefault(); submitComposer(); }}>
            <div className="composer-modes" role="group" aria-label="工作方式">
              <button type="button" aria-pressed={mode === "chat"} onClick={() => { setMode("chat"); composerRef.current?.focus(); }}>Chat</button>
              <button type="button" aria-pressed={mode === "agent"} onClick={() => { setMode("agent"); composerRef.current?.focus(); }}>Agent</button>
            </div>
            <Textarea ref={composerRef} id="home-input" aria-label="输入要和助手讨论的问题" rows={3} maxLength={4000}
              value={draft.text} disabled={preview}
              placeholder={mode === "chat" ? "例如，帮我梳理这几份资料里的决策和待确认事项" : "例如，根据访谈纪要整理待办和交付清单"}
              onChange={(event) => updateDraft({ text: event.target.value })}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
              onKeyDown={(event) => {
                // ⌘/Ctrl+Enter 提交；普通 Enter 走 textarea 默认换行；输入法组字期间不提交。
                if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
                const native = event.nativeEvent;
                if (composing.current || native.isComposing || native.keyCode === 229) return;
                event.preventDefault();
                submitComposer();
              }} />
            {draft.sources.length > 0 && <span className="composer-selection">已选资料 · {draft.sources.map(({ name }) => name).join("、")}</span>}
            <div className="composer-foot">
              <SourcePickerModal label="＋ 选择资料" sources={draft.sources} preview={preview}
                onConfirm={(selection) => updateDraft({ sources: selection })} />
              <Button type="submit" className="home-send" size="sm" disabled={preview || !draft.text.trim()}>
                开始 {mode === "chat" ? "Chat" : "Agent"} <ArrowUp aria-hidden="true" />
              </Button>
            </div>
          </form>
        </section>
        <aside id="recent-panel" aria-labelledby="activity-title" className={`activity${recentOpen ? " is-open" : ""}`}>
          <header className="activity-head">
            <h2 id="activity-title">最近工作</h2>
            <button type="button" className="activity-close" onClick={onRecentClose}>收起</button>
          </header>
          <div className="activity-tabs" role="group" aria-label="记录类型">
            {ACTIVITY_TABS.map(({ key, name }) => (
              <button key={key} type="button" aria-pressed={tab === key}
                onClick={() => { setTab(key); setQuery(""); }}>{name}</button>
            ))}
          </div>
          <div className="activity-search">
            <input type="search" aria-label="搜索当前记录" placeholder={`搜索${activeTab.name}`}
              value={query} onChange={(event) => setQuery(event.target.value)} />
          </div>
          <div className="activity-list">{renderTabList()}</div>
          <button type="button" className="activity-new"
            onClick={() => start(newChatHandoff, handoffTarget(newChatHandoff))}>
            <Plus aria-hidden="true" />新建对话
          </button>
          <input ref={fileInput} type="file" accept=".pdf,.md" multiple hidden onChange={(event) => void upload(event.target.files)} />
        </aside>
      </div>
      {noteEditorView && <NoteEditor view={noteEditorView} actions={noteActions} preview={preview} />}
    </div>
  );
}
