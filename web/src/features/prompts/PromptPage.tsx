import { Plus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { examplePrompts } from "@/features/workspace/examples";
import * as api from "./api";
import type { Prompt, PromptInput } from "./api";

function truncated(text: string) {
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}

export function PromptList({ prompts, preview, onBring, onEdit, onDelete }: {
  prompts: Prompt[];
  preview: boolean;
  onBring: (prompt: Prompt) => void;
  onEdit: (prompt: Prompt) => void;
  onDelete: (prompt: Prompt) => void;
}) {
  if (!prompts.length) return <p className="text-muted-foreground">暂无模板。</p>;
  return (
    <ul className="divide-y">
      {prompts.map((prompt) => (
        <li key={prompt.id} className="space-y-2 py-3">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-medium wrap-anywhere">{prompt.name}</span>
            <time className="shrink-0 text-xs text-muted-foreground" dateTime={prompt.updated_at}>
              {new Date(prompt.updated_at).toLocaleDateString("zh-CN")}
            </time>
          </div>
          {prompt.tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {prompt.tags.map((tag) => <span key={tag} className="work-tag">{tag}</span>)}
            </div>
          )}
          <p className="text-sm text-muted-foreground wrap-anywhere">{truncated(prompt.content)}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={preview} aria-label={`带入对话：${prompt.name}`}
              onClick={() => onBring(prompt)}>带入对话</Button>
            <Button variant="outline" size="sm" disabled={preview} aria-label={`编辑模板：${prompt.name}`}
              onClick={() => onEdit(prompt)}>编辑</Button>
            <Button variant="outline" size="sm" disabled={preview} aria-haspopup="dialog"
              aria-label={`删除模板：${prompt.name}`} onClick={() => onDelete(prompt)}>删除</Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function fieldsChanged(original: Prompt, fields: PromptInput): boolean {
  return fields.name !== original.name || fields.content !== original.content
    || fields.tags.join(",") !== original.tags.join(",");
}

function PromptForm({ original, onDone }: { original?: Prompt; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<PromptInput | null>(null);

  async function save(fields: PromptInput) {
    setBusy(true);
    setError("");
    try {
      if (original) await api.updatePrompt(original.id, fields);
      else await api.createPrompt(fields);
      onDone();
    } catch (error) {
      setError(error instanceof Error ? error.message : "保存模板失败。");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields: PromptInput = {
      name: String(data.get("name")).trim(),
      content: String(data.get("content")),
      tags: api.normalizeTags(String(data.get("tags") ?? "").split(/[,，]/)),
    };
    if (!fields.content.trim()) {
      setError("请填写正文。");
      return;
    }
    if (original && !fieldsChanged(original, fields)) {
      onDone(); // nothing differs from the saved template
      return;
    }
    if (original) { setPending(fields); return; } // dirty edit differs from remote: confirm overwrite
    void save(fields);
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <h2 className="pane-title">{original ? "编辑模板" : "新建模板"}</h2>
      <label className="grid gap-1">
        名称
        <Input name="name" defaultValue={original?.name} maxLength={120} required disabled={busy} />
      </label>
      <label className="grid gap-1">
        正文
        <Textarea name="content" defaultValue={original?.content} maxLength={4000} required
          className="min-h-40" disabled={busy} />
      </label>
      <label className="grid gap-1">
        标签（逗号分隔）
        <Input name="tags" defaultValue={original?.tags.join(", ")} maxLength={30} placeholder="写作, 周报" disabled={busy} />
      </label>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{original ? "保存修改" : "创建模板"}</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={onDone}>取消</Button>
      </div>
      {pending && (
        <Dialog open onOpenChange={(open) => { if (!open) setPending(null); }}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>保存修改？</DialogTitle>
              <DialogDescription>修改将覆盖已保存的模板「{original?.name}」。</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPending(null)}>取消</Button>
              <Button disabled={busy} onClick={() => { const fields = pending; setPending(null); if (fields) void save(fields); }}>
                保存修改
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </form>
  );
}

export function PromptPage({ preview }: { preview: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<Prompt[]>([]);
  const [loading, setLoading] = useState(!preview);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Prompt | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Prompt | null>(null);

  useEffect(() => {
    if (preview) return;
    const controller = new AbortController();
    api.listPrompts(controller.signal).then(
      (items) => {
        if (controller.signal.aborted) return;
        setItems(items);
        setLoadError("");
        setLoading(false);
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(error instanceof Error ? error.message : "无法读取模板。");
        setLoading(false);
      },
    );
    return () => controller.abort();
  }, [attempt, preview]);

  function closeForm() {
    setCreating(false);
    setEditing(undefined);
    setActionError("");
    setAttempt((value) => value + 1);
  }

  async function removePending() {
    const target = pendingDelete;
    setPendingDelete(null);
    if (!target) return;
    try {
      await api.deletePrompt(target.id);
      setActionError("");
    } catch (error) {
      setActionError(error instanceof Error ? `${error.message} 原内容已保留。` : "删除失败，原内容已保留。");
    }
    setAttempt((value) => value + 1);
  }

  const visible = api.filterPrompts(items, q);
  const formOpen = creating || editing !== undefined;

  return (
    <div className="work-grid">
      <section className="work-pane space-y-3" aria-label="模板列表">
        <div className="pane-heading">
          <h2 className="pane-title">模板</h2>
          <Button variant="outline" size="sm" disabled={preview}
            onClick={() => { setEditing(undefined); setCreating(true); }}>
            <Plus aria-hidden="true" />新建模板
          </Button>
        </div>
        <Input value={q} placeholder="按名称或标签搜索" aria-label="搜索模板" disabled={preview}
          onChange={(event) => setQ(event.target.value)} />
        {preview ? (
          <PromptList prompts={examplePrompts} preview
            onBring={() => {}} onEdit={() => {}} onDelete={() => {}} />
        ) : (
          <>
            {loading && <p role="status">正在读取模板…</p>}
            {loadError && (
              <p role="alert">{loadError}
                <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>重试</Button>
              </p>
            )}
            {!loading && !loadError && (
              <PromptList prompts={visible} preview={false}
                onBring={(prompt) => api.bringToChat(prompt.content)}
                onEdit={(prompt) => { setCreating(false); setEditing(prompt); }}
                onDelete={setPendingDelete} />
            )}
            {!loading && !loadError && actionError && <p role="alert">{actionError}</p>}
            {!loading && !loadError && q && !visible.length && (
              <p className="text-muted-foreground">没有匹配的模板。</p>
            )}
          </>
        )}
      </section>
      <section className="work-pane space-y-4" aria-label="模板编辑">
        {formOpen ? (
          <PromptForm key={editing?.id ?? "new"} original={editing} onDone={closeForm} />
        ) : (
          <p className="text-muted-foreground">选择模板进行编辑，或新建模板；「带入对话」会把正文填入 AI 助手的输入框，发送前可再确认。</p>
        )}
      </section>
      {pendingDelete && (
        <Dialog open onOpenChange={(open) => { if (!open) setPendingDelete(null); }}>
          <DialogContent showCloseButton={false}>
            <DialogHeader>
              <DialogTitle>删除模板「{pendingDelete.name}」？</DialogTitle>
              <DialogDescription>删除后无法恢复。</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPendingDelete(null)}>取消</Button>
              <Button variant="destructive" onClick={() => void removePending()}>删除</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
