import { LatticeLoader } from "@/components/ui/lattice-loader";
import { reasoningOptions, type ReasoningEffort } from "@/features/assistant/reasoning";
import { ArrowUp, ArrowRight, Briefcase, CalendarCheck, Copy, FileText, HelpCircle, Paperclip, Plus, Square, Trash2 } from "lucide-react";
import Markdown from "react-markdown";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  HistoryDrawer, ModelThinkingControl, PromptPicker, SaveAssistantBrief, SourceChips, SourcesCountButton, SourcesDrawer,
} from "@/features/assistant/Controls";
import { AssistantTopBar } from "@/features/assistant/AssistantTopBar";
import type { ModelSettings } from "@/features/settings/SettingsPage";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useLoad } from "@/lib/api";
import { CHAT_HANDOFF_KEY } from "@/features/prompts/api";
import { exampleChatSessions } from "@/features/workspace/examples";
import * as api from "./api";
import type { ChatSession, ChatSource, ChatTurn } from "./api";
import { createChatSession, type ChatDeps } from "./chatSession";

const CONTEXT_NOTICE = "消息可作为后续上下文。确认的资料片段仅用于本轮。";
const SOURCE_NOTICE = "只有你确认的本地文本片段会随本轮消息发送给云端模型。";

const statusLabels = { running: "生成中", completed: "已完成", failed: "失败", cancelled: "已停止" };

// StrictMode double-invokes the ChatPage factory, so the handoff must be read
// non-destructively here; the boot effect drains the key after consumption.
function peekHandoffDraft(): string {
  try {
    return sessionStorage.getItem(api.CHAT_DRAFT_KEY) ?? "";
  } catch {
    return "";
  }
}

function SafeMarkdown({ text }: { text: string }) {
  return (
    <div className="brief-markdown">
      <Markdown skipHtml components={{
        img: ({ alt }) => <span>{alt ? `[图片：${alt}]` : "[图片]"}</span>,
        a: ({ children, href }) => href
          ? <a href={href} target="_blank" rel="noreferrer">{children}</a>
          : <span>{children}</span>,
      }}>{text}</Markdown>
    </div>
  );
}

function UserMessage({ text }: { text: string }) {
  return <p className="chat-user">{text}</p>;
}

export function ChatMessageList({ turns, pendingText, onRetry, preview = false }: {
  turns: ChatTurn[];
  pendingText?: string;
  onRetry?: (turn: ChatTurn) => void;
  preview?: boolean;
}) {
  if (!turns.length && pendingText === undefined) return <p className="text-muted-foreground">还没有消息，发送第一条问题。</p>;
  return (
    <ol className="w-full space-y-5">
      {turns.map((turn) => (
        <li key={turn.id} className="space-y-2">
          <UserMessage text={turn.user_text} />
          <div className="chat-reply space-y-1">
            <span className="work-tag">{statusLabels[turn.status]}</span>
            {turn.status === "completed" && turn.assistant_text && <>
              <SafeMarkdown text={turn.assistant_text} />
              {!!turn.source_names.length && <ul aria-label="本轮资料来源" className="flex flex-wrap gap-2">
                {turn.source_names.map((name) => <li key={name} className="work-tag wrap-anywhere">{name}</li>)}
              </ul>}
              {!preview && <ReplyActions turn={turn} />}
            </>}
            {turn.status === "failed" && (
              <Button type="button" variant="outline" size="sm" aria-label={`重新发送：${turn.user_text}`}
                onClick={() => onRetry?.(turn)}>重试</Button>
            )}
          </div>
        </li>
      ))}
      {pendingText !== undefined && <li><UserMessage text={pendingText} /></li>}
    </ol>
  );
}

export function ChatSessionList({ sessions, activeId, onOpen, onDelete, deleteDisabled }: {
  sessions: ChatSession[];
  activeId?: string;
  onOpen: (id: string) => void;
  onDelete?: (session: ChatSession) => void;
  deleteDisabled?: boolean;
}) {
  if (!sessions.length) return <p className="text-muted-foreground">暂无会话。</p>;
  return (
    <ul className="divide-y">
      {sessions.map((session) => (
        <li key={session.id} className="flex items-center gap-1">
          <button type="button"
            className={`min-w-0 flex-1 rounded px-2 py-2 text-left wrap-anywhere hover:bg-accent ${session.id === activeId ? "bg-accent font-medium" : ""}`}
            data-history-entry="" aria-current={session.id === activeId ? "true" : undefined}
            onClick={() => onOpen(session.id)}>
            <span className="block">{session.title}</span>
            <time className="text-xs text-muted-foreground" dateTime={session.updated_at}>
              {new Date(session.updated_at).toLocaleDateString("zh-CN")}
            </time>
          </button>
          {onDelete && (
            <Button type="button" variant="ghost" size="icon-sm" disabled={deleteDisabled}
              aria-label={`删除会话：${session.title}`} onClick={() => onDelete(session)}>
              <Trash2 aria-hidden="true" />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

const starters = [
  { title: "梳理今日重点", draft: "帮我梳理今天的工作重点", icon: CalendarCheck, attach: false },
  { title: "解析本机文档", draft: "请总结我确认的文档，列出关键结论和待办。", icon: FileText, attach: true },
  { title: "匹配简历与 JD", draft: "请对照我确认的简历与 JD，给出匹配点、缺口与优化建议。", icon: Briefcase, attach: true },
];

const GUIDE_POINTS = [
  ["AI 对话", "输入问题与助手讨论；确认的资料片段最多 4 份，只随当轮消息发送，历史消息不外发原文。"],
  ["Agent 任务流", "输入目标先生成计划，审阅步骤、确认资料后再执行；完成后可核对文件变更并转存简报。"],
  ["确认资料", "顶栏「已确认资料」和输入框上方的「选择资料」打开同一个抽屉：可预览本机或已归档片段，明确确认后计数才更新，可随时移除。"],
  ["历史与设置", "顶栏「历史记录」回查会话与任务；输入框下方的「模型与思考」里调整模型和思考程度。"],
] as const;

function UsageGuideDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>使用指南</DialogTitle>
        <DialogDescription>本工作站只在你的明确确认下，把选中的资料片段发给云模型。</DialogDescription>
      </DialogHeader>
      <dl className="space-y-3 text-sm">
        {GUIDE_POINTS.map(([title, body]) => <div key={title} className="space-y-1">
          <dt className="font-semibold">{title}</dt>
          <dd className="leading-relaxed text-muted-foreground">{body}</dd>
        </div>)}
      </dl>
      <p className="text-sm"><a className="work-link" href="#/documents" onClick={() => onOpenChange(false)}>前往文档资料导入本机文件</a></p>
    </DialogContent>
  </Dialog>;
}

function ChatWelcome({ onStart }: { onStart: (draft: string, attach?: boolean) => void }) {
  const [guideOpen, setGuideOpen] = useState(false);
  return <div className="chat-welcome">
    <img src="/logo.svg" alt="" width="64" height="64" />
    <h2>今天，有什么想一起解决？</h2>
    <p>从一个问题开始，或带上资料一起讨论。</p>
    <div className="chat-starters">
      {starters.map(({ title, draft, icon: Icon, attach }) => (
        <Button key={title} variant="outline" className="chat-starter" onClick={() => onStart(draft, attach)}>
          <span className="chat-starter-icon" aria-hidden="true"><Icon /></span>
          <span className="chat-starter-body">
            <span className="chat-starter-title">{title}</span>
            <span className="chat-starter-hint">{attach ? "先确认资料片段，草稿不自动发送" : "填入草稿，不会自动发送"}</span>
          </span>
          <ArrowRight className="chat-starter-arrow" aria-hidden="true" />
        </Button>
      ))}
      <Button variant="outline" className="chat-starter" onClick={() => setGuideOpen(true)}>
        <span className="chat-starter-icon" aria-hidden="true"><HelpCircle /></span>
        <span className="chat-starter-body">
          <span className="chat-starter-title">查看使用指南</span>
          <span className="chat-starter-hint">了解资料确认与执行边界</span>
        </span>
        <ArrowRight className="chat-starter-arrow" aria-hidden="true" />
      </Button>
    </div>
    <UsageGuideDialog open={guideOpen} onOpenChange={setGuideOpen} />
  </div>;
}

function ReplyActions({ turn }: { turn: ChatTurn }) {
  const [feedback, setFeedback] = useState("");
  return <div className="flex flex-wrap items-center gap-2 pt-2">
    <Button size="sm" variant="ghost" onClick={async () => {
      try { await navigator.clipboard.writeText(turn.assistant_text ?? ""); setFeedback("已复制"); }
      catch { setFeedback("复制失败，请手动复制。"); }
    }}><Copy />复制</Button>
    <SaveAssistantBrief kind="chat" id={turn.id} />
    {feedback && <span role="status" className="text-xs">{feedback}</span>}
  </div>;
}

type StopConfirm = { kind: "open"; id: string } | { kind: "leave"; hash: string };

export type ChatModeDraft = { draft: string; sources: ChatSource[]; sessionId?: string };

export function insertChatTemplate(draft: string, template: string): string | undefined {
  const next = draft.length ? `${draft}\n\n${template}` : template;
  return next.length <= 4000 ? next : undefined;
}

export function ChatPage({ preview, initialGoal, initialSources, initialSessionId, modeDraft }: {
  preview: boolean;
  // 首页/资料页一次性交接（App 层 handoff 注入）：goal 与已确认片段进入当前会话草稿；
  // initialSessionId 来自「最近工作」的旧会话点击。挂载时消费一次，之后 props 不再变化。
  initialGoal?: string;
  initialSources?: ChatSource[];
  modeDraft?: { current: ChatModeDraft | undefined };
  initialSessionId?: string;
}) {
  const { data: modelSettings } = useLoad<ModelSettings>(preview ? undefined : "/api/settings");
  const [effort, setEffort] = useState<ReasoningEffort>("default");
  const [modelProfileId, setModelProfileId] = useState("default");
  const [, force] = useReducer((count: number) => count + 1, 0);
  const chat = useMemo(() => {
    if (preview) return null;
    const handoff = peekHandoffDraft();
    const deps: ChatDeps = {
      listSessions: api.listSessions,
      createSession: api.createSession,
      getSession: api.getSession,
      renameSession: api.renameSession,
      deleteSession: api.deleteSession,
      openStream: api.openStream,
      takeHandoffDraft: () => handoff,
    };
    const session = createChatSession(deps, force);
    const saved = initialSessionId ? undefined : modeDraft?.current;
    session.setDraft(initialGoal ?? saved?.draft ?? "");
    session.setSources(initialSources ?? saved?.sources ?? []);
    // 存储草稿通道（Prompt/随记/简报「带入 Chat」）与 props 交接并存时 props 优先。
    const inserted = !initialGoal && handoff ? insertChatTemplate(saved?.draft ?? "", handoff) : undefined;
    if (inserted !== undefined) session.setDraft(inserted);
    return { session, handoff, saved, didInsert: inserted !== undefined };
  }, [preview]);
  const view = chat?.session.view();
  const [previewSources, setPreviewSources] = useState<ChatSource[]>([]);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ChatSession | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [confirm, setConfirm] = useState<StopConfirm | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const sendPromise = useRef<Promise<void> | undefined>(undefined);
  const composing = useRef(false);
  const disarm = useRef(false);
  const running = view?.running ?? false;
  const pendingText = view?.pendingText;
  const messageEnd = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pendingText !== undefined) messageEnd.current?.scrollIntoView({ block: "nearest" });
  }, [pendingText]);

  const booted = useRef(false);
  useEffect(() => {
    if (!chat || booted.current) return;
    booted.current = true;
    if (chat.handoff) {
      // The value is already captured by the memo; drain the keys exactly once.
      try {
        sessionStorage.removeItem(api.CHAT_DRAFT_KEY);
        const handoffNotice = sessionStorage.getItem(CHAT_HANDOFF_KEY);
        if (handoffNotice) {
          sessionStorage.removeItem(CHAT_HANDOFF_KEY);
          setNotice(handoffNotice === "1" ? "已带入模板，请确认后发送。" : handoffNotice);
        }
      } catch { /* storage unavailable */ }
    }
    const reloadList = () => chat.session.load().then(() => setLoadFailed(false), () => setLoadFailed(true));
    // 旧会话交接：按 id 打开详情（会话不存在/失败时提示并退回普通加载）。
    // 存储草稿通道（Prompt/随记/简报「带入 Chat」）仍走 create：建会话后 props 交接值重新就位。
    if (chat.handoff && !chat.didInsert && !initialGoal) setNotice("插入后超过 4,000 字符，已保留原草稿。");
    const id = initialSessionId ?? (initialSources || initialGoal ? undefined : chat.saved?.sessionId);
    const input = chat.session.view();
    const boot = id
      ? chat.session.open(id, input).catch(() => setNotice("无法打开会话，请重试。")).then(reloadList)
      : chat.handoff
        ? chat.session.create().then(() => {
          chat.session.setDraft(input.draft);
          chat.session.setSources(input.sources);
        }).catch(() => setNotice("无法新建会话，请重试。"))
        : reloadList();
    void boot.finally(() => setLoaded(true));
    // handoff props are consumed once on mount.
  }, [chat]);

  useEffect(() => () => {
    if (!chat) return;
    const { draft, sources, sessionId } = chat.session.view();
    if (modeDraft) modeDraft.current = { draft, sources, sessionId };
    chat.session.stop();
  }, [chat, modeDraft]);

  useEffect(() => {
    if (!running) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  useEffect(() => {
    if (!running) return;
    disarm.current = false;
    const anchor = window.location.hash || "#/chat";
    const onHashChange = () => {
      if (disarm.current) { disarm.current = false; return; }
      const target = window.location.hash;
      if (!target || target === anchor) return;
      window.location.hash = anchor;
      setConfirm({ kind: "leave", hash: target });
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [running]);

  function beginSend() {
    if (!chat || !view || view.running) return;
    const sending = chat.session.send(modelProfileId === "default" ? undefined : modelProfileId, reasoningOptions(modelSettings, modelProfileId).includes(effort) ? effort : "default");
    sendPromise.current = sending;
    void sending.finally(() => {
      if (sendPromise.current === sending) sendPromise.current = undefined;
    });
  }

  // ponytail: settle() waits for the aborted send's detail re-read so a follow-up
  // open() wins the race; a controller-level settle hook would be cleaner if more
  // call sites appear.
  async function settle() {
    if (!chat) return;
    const sending = sendPromise.current;
    chat.session.stop();
    if (sending) await sending;
  }

  async function openSession(id: string) {
    if (!chat || !view || id === view.sessionId) return;
    if (view.running) {
      setConfirm({ kind: "open", id });
      return;
    }
    setNotice("");
    try {
      await chat.session.open(id);
    } catch {
      setNotice("无法打开会话，请重试。");
    }
  }

  async function confirmStop() {
    if (!chat || !confirm) return;
    const decision = confirm;
    setConfirm(null);
    await settle();
    if (decision.kind === "open") {
      try {
        await chat.session.open(decision.id);
      } catch {
        setNotice("无法打开会话，请重试。");
      }
    } else {
      disarm.current = true;
      window.location.hash = decision.hash;
    }
  }

  function retryTurn(turn: ChatTurn) {
    if (!chat || !view || view.running) return;
    chat.session.setDraft(turn.user_text);
    beginSend();
  }

  async function confirmDelete() {
    if (!chat || !deleteTarget || deleting) return;
    setDeleting(true);
    setDeleteError("");
    try {
      await chat.session.remove(deleteTarget.id);
      setDeleteTarget(null);
      setNotice("会话已删除。");
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "删除会话失败，请重试。");
    } finally {
      setDeleting(false);
    }
  }

  function confirmSources(sources: ChatSource[]) {
    if (!chat || !view) return;
    const had = view.sources.length;
    chat.session.setSources(sources);
    setNotice(!sources.length && had ? "已选资料变化，原确认片段已作废，请重新确认。" : "");
  }

  function renameSession(title: string) {
    if (!chat || !view?.sessionId || !title || title === view.detail?.title) return;
    chat.session.rename(title).catch(() => setNotice("重命名失败，请重试。"));
  }

  if (!chat || !view) {
    const exampleTurns = exampleChatSessions.flatMap(({ turns }) => turns ?? []);
    return (
      <div className="chat-layout">
        <AssistantTopBar crumb={exampleChatSessions[0]?.title ?? "新对话"} preview>
          <Button variant="outline" size="sm" disabled><Plus aria-hidden="true" />新建</Button>
          <HistoryDrawer title="历史会话">
            <ChatSessionList sessions={exampleChatSessions} activeId={exampleChatSessions[0]?.id} onOpen={() => {}} />
          </HistoryDrawer>
          <SourcesCountButton count={previewSources.length} disabled onClick={() => {}} />
        </AssistantTopBar>
        <div className="chat-stage">
          <section className="chat-messages space-y-4" aria-label="对话消息">
            <p role="status" className="rounded-lg bg-accent px-3 py-2 text-sm text-accent-foreground">
              {CONTEXT_NOTICE}
            </p>
            <ChatMessageList turns={exampleTurns} preview />
          </section>
          <section className="chat-composer" aria-label="发送消息">
            <div className="composer-sources">
              <span className="composer-hint">预览中的示例片段仅供演示。</span>
            </div>
            <Textarea aria-label="问题" rows={1} disabled placeholder="预览页面中不可发送" />
            <div className="chat-toolbar">
              <div className="chat-toolbar-sources">
                <Button variant="outline" size="sm" disabled><Paperclip aria-hidden="true" />选择资料 · {previewSources.length}/4</Button>
              </div>
              <div className="chat-toolbar-send">
                <Button size="sm" className="chat-send-button" disabled><ArrowUp aria-hidden="true" />发送</Button>
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="chat-layout">
      <AssistantTopBar crumb={view.detail?.title ?? "新对话"}>
        <Button variant="outline" size="sm" disabled={view.running} aria-label="新建会话" onClick={() => {
          setNotice("");
          chat.session.create().catch(() => setNotice("无法新建会话，请重试。"));
        }}><Plus aria-hidden="true" />新建</Button>
        <HistoryDrawer title="历史会话">
        {view.sessionId && (
          <Input key={view.sessionId} defaultValue={view.detail?.title ?? ""} aria-label="会话名称" maxLength={120}
            className="h-8 max-w-40 font-normal" disabled={view.running}
            onBlur={(event) => renameSession(event.target.value.trim())} />
        )}
          {!loaded && !loadFailed && <p role="status">正在读取会话…</p>}
          {loadFailed && (
            <p role="alert">无法读取会话列表。
              <Button variant="outline" size="sm" onClick={() => {
                chat.session.load().then(() => setLoadFailed(false), () => setLoadFailed(true));
              }}>重试</Button>
            </p>
          )}
          <ChatSessionList sessions={view.sessions} activeId={view.sessionId} onOpen={(id) => void openSession(id)}
            deleteDisabled={view.running} onDelete={(session) => {
              setDeleteError("");
              setDeleteTarget(session);
            }} />
        </HistoryDrawer>
        <SourcesCountButton count={view.sources.length} disabled={view.running} onClick={() => setSourceOpen(true)} />
      </AssistantTopBar>
      <div className="chat-stage">
        <section className="chat-messages space-y-4" aria-label="对话消息">
          {view.statusMessage && <p role="status" className="text-sm text-muted-foreground">{view.statusMessage}</p>}
          {view.error && (
            <Alert variant="destructive">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                {view.error}
                <Button variant="outline" onClick={beginSend}>重试</Button>
              </AlertDescription>
            </Alert>
          )}
          {!(view.detail?.turns?.length) && !view.running ? (
            <ChatWelcome onStart={(draft, attach) => {
              chat.session.setDraft(draft);
              if (attach) setSourceOpen(true);
              else document.getElementById("chat-question")?.focus();
            }} />
          ) : <ChatMessageList turns={view.detail?.turns ?? []} pendingText={view.pendingText} onRetry={retryTurn} />}
          {view.output && <div className="chat-reply"><SafeMarkdown text={view.output} /></div>}
          {view.running && <LatticeLoader label="正在生成…" />}
          <div ref={messageEnd} />
        </section>
        <section className="chat-composer" aria-label="发送消息">
          <form id="chat-send-form" onSubmit={(event) => {
            event.preventDefault();
            beginSend();
          }}>
            <div className="composer-sources">
              <SourceChips sources={view.sources} disabled={view.running}
                onChange={(next) => { if (!view.running) chat.session.setSources(next); }} />
              <button type="button" className="composer-add-source" disabled={view.running}
                aria-haspopup="dialog" onClick={() => setSourceOpen(true)}>
                <Paperclip aria-hidden="true" />选择资料 · {view.sources.length}/4
              </button>
              {!view.sources.length && <span className="composer-hint">尚未确认资料：本轮只发送消息内容。</span>}
            </div>
            <label className="block">
              <span className="sr-only">问题</span>
              <Textarea id="chat-question" rows={1}
                value={view.running ? "" : view.draft}
                maxLength={4000}
                disabled={view.running}
                placeholder="输入消息…" aria-description="Enter 发送，Shift+Enter 换行"
                onChange={(event) => chat.session.setDraft(event.target.value)}
                onCompositionStart={() => { composing.current = true; }}
                onCompositionEnd={() => { composing.current = false; }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.shiftKey) return;
                  // 输入法组字三重保险：ref 标记 + 原生 isComposing + keyCode 229。
                  const native = event.nativeEvent;
                  if (composing.current || native.isComposing || native.keyCode === 229) return;
                  event.preventDefault();
                  beginSend();
                }}
              />
            </label>
          </form>
          <div className="chat-toolbar">
            <div className="chat-toolbar-sources">
              <PromptPicker disabled={view.running} onUse={(text) => {
                // 模板填入沿用长度护栏：插入后超限就保留原草稿并提示。
                const next = insertChatTemplate(chat.session.view().draft, text);
                if (next === undefined) setNotice("插入后超过 4,000 字符，已保留原草稿。");
                else chat.session.setDraft(next);
              }} />
              <ModelThinkingControl settings={modelSettings} profile={modelProfileId} onProfileChange={setModelProfileId}
                effort={effort} onEffortChange={setEffort} disabled={view.running} />
            </div>
            <div className="chat-toolbar-send">
              <span className="chat-character-count text-xs text-muted-foreground">{Array.from(view.running ? "" : view.draft).length} / 4,000</span>
              {view.running
                ? <Button type="button" className="chat-send-button" size="sm" onClick={() => chat.session.stop()} aria-label="停止生成"><Square aria-hidden="true" />停止</Button>
                : <Button type="submit" form="chat-send-form" className="chat-send-button" size="sm" disabled={!view.draft.trim()}><ArrowUp aria-hidden="true" />发送</Button>}
            </div>
          </div>
          {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
          <p className="text-xs text-muted-foreground">
            {CONTEXT_NOTICE}
          </p>
        </section>
      </div>
      <SourcesDrawer open={sourceOpen} onOpenChange={setSourceOpen} description={SOURCE_NOTICE}
        sources={view.sources} disabled={view.running}
        onChange={view.running ? undefined : chat.session.setSources} />
      {deleteTarget && (
        <Dialog open onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null); }}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>删除会话？</DialogTitle>
              <DialogDescription className="wrap-anywhere">
                「{deleteTarget.title}」及其全部消息将从本机历史记录中删除，无法撤销。
                {deleteTarget.id === view.sessionId && view.draft && " 当前草稿也会清空。"}
              </DialogDescription>
            </DialogHeader>
            {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
            <DialogFooter>
              <Button variant="outline" disabled={deleting} onClick={() => setDeleteTarget(null)}>取消</Button>
              <Button variant="destructive" disabled={deleting} onClick={() => void confirmDelete()}>
                {deleting ? "正在删除…" : "删除会话"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {confirm && (
        <Dialog open onOpenChange={(open) => { if (!open) setConfirm(null); }}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>停止当前生成？</DialogTitle>
              <DialogDescription>当前输出将停止，停止后可以继续其他操作。</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirm(null)}>继续生成</Button>
              <Button onClick={() => void confirmStop()}>
                {confirm.kind === "open" ? "停止并切换" : "停止并离开"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
