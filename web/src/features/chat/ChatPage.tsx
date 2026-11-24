import { ArrowUp, ArrowRight, History, Paperclip, Plus, Square, Trash2 } from "lucide-react";
import Markdown from "react-markdown";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { ChoiceSelect } from "@/components/ui/choice-select";
import type { ModelSettings } from "@/features/settings/SettingsPage";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useLoad } from "@/features/careers/api";
import { CHAT_HANDOFF_KEY } from "@/features/prompts/api";
import { SourcePicker } from "@/features/documents/SourcePicker";
import { exampleChatSessions, exampleDocuments } from "@/features/workspace/examples";
import * as api from "./api";
import type { ChatSession, ChatSource, ChatTurn } from "./api";
import { createChatSession, type ChatDeps } from "./chatSession";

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
  return <p className="ml-auto w-fit max-w-[min(85%,40rem)] rounded-lg bg-accent px-3 py-2 whitespace-pre-wrap wrap-anywhere">{text}</p>;
}

export function ChatMessageList({ turns, pendingText, onRetry }: {
  turns: ChatTurn[];
  pendingText?: string;
  onRetry?: (turn: ChatTurn) => void;
}) {
  if (!turns.length && pendingText === undefined) return <p className="text-muted-foreground">还没有消息，发送第一条问题。</p>;
  return (
    <ol className="w-full space-y-5">
      {turns.map((turn) => (
        <li key={turn.id} className="space-y-2">
          <UserMessage text={turn.user_text} />
          <div className="chat-reply space-y-1">
            <span className="work-tag">{statusLabels[turn.status]}</span>
            {turn.status === "completed" && turn.assistant_text && <SafeMarkdown text={turn.assistant_text} />}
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
            aria-current={session.id === activeId ? "true" : undefined}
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

function ChatSourceDialog({ sources = [], preview = false, disabled, onConfirm }: {
  sources?: ChatSource[];
  preview?: boolean;
  disabled?: boolean;
  onConfirm: (sources: ChatSource[]) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button type="button" variant="ghost" size="sm" className="px-1.5 text-xs text-muted-foreground" disabled={disabled} />}>
        <Paperclip aria-hidden="true" />选择本轮资料 · {sources.length}/4 已确认
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>选择本轮资料</DialogTitle>
          <DialogDescription>最多选择 4 份资料。预览并确认片段后，才会随本轮消息发送。</DialogDescription>
        </DialogHeader>
        {open && <SourcePicker examples={preview ? exampleDocuments : undefined}
          initialSelected={sources.map(({ name }) => name)}
          onConfirm={(confirmed) => {
            onConfirm(confirmed);
            if (confirmed.length > 0) setOpen(false);
          }} />}
      </DialogContent>
    </Dialog>
  );
}

type StopConfirm = { kind: "open"; id: string } | { kind: "leave"; hash: string };

export function ChatPage({ preview }: { preview: boolean }) {
  const { data: modelSettings } = useLoad<ModelSettings>(preview ? undefined : "/api/settings");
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
    if (handoff) session.setDraft(handoff);
    return { session, handoff };
  }, [preview]);
  const view = chat?.session.view();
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
        if (sessionStorage.getItem(CHAT_HANDOFF_KEY) === "1") {
          sessionStorage.removeItem(CHAT_HANDOFF_KEY);
          setNotice("已带入模板，请确认后发送。");
        }
      } catch { /* storage unavailable */ }
    }
    const boot = chat.handoff
      ? chat.session.create().catch(() => setNotice("无法新建会话，请重试。"))
      : chat.session.load().then(() => setLoadFailed(false), () => setLoadFailed(true));
    void boot.finally(() => setLoaded(true));
    return () => chat.session.stop();
  }, [chat]);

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
    const sending = chat.session.send(modelProfileId === "default" ? undefined : modelProfileId);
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
        <details className="chat-history"><summary><History className="size-4" aria-hidden="true" />历史会话</summary><section className="space-y-3" aria-label="会话列表">
          <div className="pane-heading">
            <h2 className="pane-title">会话</h2>
            <Button variant="outline" size="sm" disabled><Plus aria-hidden="true" />新建会话</Button>
          </div>
          <ChatSessionList sessions={exampleChatSessions} activeId={exampleChatSessions[0]?.id} onOpen={() => {}} />
        </section></details>
        <div className="chat-stage">
          <section className="chat-messages space-y-4" aria-label="对话消息">
            <p role="status" className="rounded-lg bg-accent px-3 py-2 text-sm text-accent-foreground">
              会话消息可能作为后续对话上下文发送，原始资料片段仅用于本轮。
            </p>
            <ChatMessageList turns={exampleTurns} />
          </section>
          <section className="chat-composer space-y-1" aria-label="发送消息">
            <Textarea aria-label="问题" rows={1} disabled placeholder="预览页面中不可发送" />
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
              <ChatSourceDialog preview onConfirm={() => {}} />
              <Button size="sm" disabled>发送</Button>
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="chat-layout">
      <details className="chat-history"><summary><History className="size-4" aria-hidden="true" />历史会话</summary><section className="space-y-3" aria-label="会话列表">
        <div className="pane-heading">
          <h2 className="pane-title">会话</h2>
          <Button variant="outline" size="sm" disabled={view.running} onClick={() => {
            setNotice("");
            chat.session.create().catch(() => setNotice("无法新建会话，请重试。"));
          }}><Plus aria-hidden="true" />新建会话</Button>
        </div>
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
      </section></details>
      <div className="chat-stage">
        <section className="chat-messages space-y-4" aria-label="对话消息">
          <div className="chat-toolbar">
            <h2 className="pane-title">{view.detail?.title ?? "新对话"}</h2>
            {modelSettings ? (
              <ChoiceSelect className="w-48" aria-label="聊天模型" value={modelProfileId}
                onValueChange={setModelProfileId} disabled={view.running}
                items={[
                  { value: "default", label: modelSettings.model.model_id ? `默认 · ${modelSettings.model.model_id}` : "默认模型（未配置）" },
                  ...(modelSettings.models ?? []).map(({ id, model_id, base_url }) => ({
                    value: id, label: `${model_id} · ${new URL(base_url).host}`,
                  })),
                ]} />
            ) : <a className="work-link text-xs" href="#/settings">模型设置</a>}
            <Button variant="ghost" size="sm" disabled={view.running} onClick={() => {
              setNotice("");
              chat.session.create().catch(() => setNotice("无法新建会话，请重试。"));
            }}><Plus aria-hidden="true" />新建会话</Button>
            {view.sessionId && (
              <Input key={view.sessionId} defaultValue={view.detail?.title ?? ""} aria-label="会话名称" maxLength={120}
                className="h-8 max-w-40 font-normal" disabled={view.running}
                onBlur={(event) => renameSession(event.target.value.trim())} />
            )}
          </div>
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
            <div className="chat-welcome">
              <img src="/logo.svg" alt="" width="64" height="64" />
              <h2>今天，有什么想一起解决？</h2>
              <p>从一个问题开始，或带上资料一起讨论。</p>
              <div className="chat-starters">
                {["帮我梳理今天的工作重点", "我可以怎样使用这个工作站？"].map((text) => (
                  <Button key={text} variant="ghost" disabled={view.running} onClick={() => {
                    chat.session.setDraft(text);
                    document.getElementById("chat-question")?.focus();
                  }}>{text}<ArrowRight aria-hidden="true" /></Button>
                ))}
              </div>

            </div>
          ) : <ChatMessageList turns={view.detail?.turns ?? []} pendingText={view.pendingText} onRetry={retryTurn} />}
          {view.output && <div className="chat-reply"><SafeMarkdown text={view.output} /></div>}
          {view.running && (
            <div className="space-y-2">
              <p role="status" className="text-sm text-muted-foreground">正在生成…</p>
              <Button type="button" variant="outline" onClick={() => chat.session.stop()}>
                <Square aria-hidden="true" />停止生成
              </Button>
            </div>
          )}
          <div ref={messageEnd} />
        </section>
        <section className="chat-composer space-y-1" aria-label="发送消息">
          <form id="chat-send-form" onSubmit={(event) => {
            event.preventDefault();
            beginSend();
          }}>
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
                  if (event.key !== "Enter" || event.shiftKey || composing.current) return;
                  event.preventDefault();
                  beginSend();
                }}
              />
            </label>
          </form>
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <ChatSourceDialog sources={view.sources} disabled={view.running} onConfirm={confirmSources} />
            <div className="ml-auto flex shrink-0 items-center gap-2">
              <span className="text-xs text-muted-foreground">{Array.from(view.running ? "" : view.draft).length} / 4,000</span>
              <Button type="submit" form="chat-send-form" size="sm" disabled={view.running || !view.draft.trim()}><ArrowUp aria-hidden="true" />发送</Button>
            </div>
          </div>
          {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
          <p className="text-xs text-muted-foreground">
            会话消息可能作为后续对话上下文发送，原始资料片段仅用于本轮。切换模型后，本轮消息将发给新选模型。
          </p>
        </section>
      </div>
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
