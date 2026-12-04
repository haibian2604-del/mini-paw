import { Popover } from "@base-ui/react/popover";
import { BookOpen, ChevronDown, FileText, History, Paperclip, Sparkles, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api, useLoad, type Document } from "@/lib/api";
import { SourcePicker, type ConfirmedSource } from "@/features/documents/SourcePicker";
import { extractVariables, renderPrompt } from "@/features/prompts/variables";
import type { Prompt } from "@/features/prompts/api";
import type { ModelSettings } from "@/features/settings/SettingsPage";
import { assistantModel, reasoningLabels, ReasoningSelect, type ReasoningEffort } from "@/features/assistant/reasoning";
import { exampleDocuments } from "@/features/workspace/examples";

export function HistoryDrawer({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button variant="ghost" size="sm" className="min-h-11" />}><History />历史记录</DialogTrigger>
    <DialogContent className="assistant-drawer">
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>回看本机记录。</DialogDescription></DialogHeader>
      <div className="overflow-y-auto" onClick={(event) => {
        if ((event.target as HTMLElement).closest("button[aria-current], button[data-history-entry]")) setOpen(false);
      }}>{children}</div>
    </DialogContent>
  </Dialog>;
}

export function AssistantModel({ settings, value, onChange, disabled, label }: {
  settings?: ModelSettings; value: string; onChange: (id: string) => void; disabled?: boolean; label: string;
}) {
  if (!settings) return <a className="work-link text-xs" href="#/settings">模型设置</a>;
  return <ChoiceSelect singleLine className="h-7 w-44 max-w-full rounded-full border-transparent bg-transparent text-xs shadow-none hover:bg-[#F4F1EA]" aria-label={label} value={value} onValueChange={onChange} disabled={disabled}
    items={[{ value: "default", label: assistantModel(settings)?.model_id || "助手默认 · 按设置分配" },
      ...(settings.models ?? []).map(({ id, model_id }) => ({ value: id, label: model_id }))]} />;
}

export function SourceChips({ sources, onChange, disabled }: {
  sources: ConfirmedSource[]; onChange?: (sources: ConfirmedSource[]) => void; disabled?: boolean;
}) {
  return <ul className="flex flex-wrap gap-2">{sources.map((source) => <li className="work-tag inline-flex max-w-full items-center gap-1" key={source.name}>
    <span className="wrap-anywhere">{source.name}</span>
    {onChange && <Button variant="ghost" size="icon-sm" disabled={disabled} aria-label={`移除资料：${source.name}`}
      onClick={() => onChange(sources.filter(({ name }) => name !== source.name))}><X /></Button>}
  </li>)}</ul>;
}

// 顶栏右侧的资料计数入口：打开共享的资料抽屉。
export function SourcesCountButton({ count, pending = false, disabled, onClick }: {
  count: number; pending?: boolean; disabled?: boolean; onClick: () => void;
}) {
  return <Button type="button" variant="outline" size="sm" disabled={disabled} aria-haspopup="dialog"
    onClick={onClick}><Paperclip aria-hidden="true" />已确认资料 {pending ? "…" : `${count}/4`}</Button>;
}

// 共享右侧抽屉：默认关闭、平滑进入；可编辑时在抽屉内预览本机/归档片段，
// 只有「确认片段」后才更新计数与标签；只读阶段仅回查已有来源。
export function SourcesDrawer({ open, onOpenChange, sources = [], sourceNames = [], pending = false, description, preview, disabled, onChange, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources?: ConfirmedSource[];
  sourceNames?: string[];
  pending?: boolean;
  description: string;
  preview?: boolean;
  disabled?: boolean;
  onChange?: (sources: ConfirmedSource[]) => void;
  children?: ReactNode;
}) {
  const count = sources.length || sourceNames.length;
  const editable = !!onChange && !pending;
  const commit = (selection: ConfirmedSource[]) => {
    onChange?.(selection);
    onOpenChange(false);
  };
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sources-drawer">
      <DialogHeader>
        <DialogTitle>已确认资料 · {pending ? "确认中" : `${count}/4`}</DialogTitle>
        <DialogDescription className="wrap-anywhere">{description}</DialogDescription>
      </DialogHeader>
      <div className="min-h-0 space-y-3 overflow-y-auto">
        {pending && <p role="status" className="text-sm text-muted-foreground">正在确认本次发送的资料…</p>}
        {!pending && count === 0 && <p className="rounded-xl bg-muted p-3 text-sm text-muted-foreground">暂无已确认资料</p>}
        {!pending && editable && count > 0 && <SourceChips sources={sources} onChange={onChange} disabled={disabled} />}
        {!pending && !editable && count > 0 && <ul className="space-y-2">
          {sources.length ? sources.map((source) => <li key={source.name} className="assistant-source-row">
            <FileText className="size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 flex-1 font-medium wrap-anywhere">{source.name}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{Array.from(source.text).length.toLocaleString("zh-CN")} 字符</span>
          </li>) : sourceNames.map((name) => <li className="assistant-source-row wrap-anywhere" key={name}>{name}</li>)}
        </ul>}
        {!pending && editable && <div className="border-t pt-3">
          <SourcePickerBody sources={sources} preview={preview} disabled={disabled} onConfirm={commit} />
        </div>}
        {children}
      </div>
    </DialogContent>
  </Dialog>;
}

// 单个「模型与思考」弹层：内部保留原有的模型与思考程度两个独立设置。
export function ModelThinkingControl({ settings, profile, onProfileChange, effort, onEffortChange, disabled, modelLabel = "聊天模型" }: {
  settings?: ModelSettings;
  profile: string;
  onProfileChange: (id: string) => void;
  effort: ReasoningEffort;
  onEffortChange: (value: ReasoningEffort) => void;
  disabled?: boolean;
  modelLabel?: string;
}) {
  const summary = effort === "default" ? "默认" : effort === "off" ? "关闭思考" : reasoningLabels[effort];
  const custom = profile !== "default" || effort !== "default";
  return <Popover.Root>
    <Popover.Trigger render={<Button type="button" variant="ghost" size="sm" disabled={disabled} data-active={custom || undefined}
      aria-label="模型与思考" />}>
      <Sparkles className="size-3.5" aria-hidden="true" />模型与思考 · {summary}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="top" align="start" sideOffset={10} className="z-50 outline-none">
        <Popover.Popup className="w-72 max-w-[calc(100vw-2rem)] space-y-3 rounded-2xl border border-[#E8E4DC] bg-[#FAF9F6] p-4 text-sm text-foreground shadow-lg outline-none">
          <Popover.Title className="font-semibold text-primary">模型与思考</Popover.Title>
          <Popover.Description className="text-xs text-muted-foreground">调整本轮使用的模型与思考程度。</Popover.Description>
          <label className="grid gap-1.5 text-xs font-medium text-muted-foreground">{modelLabel}
            <AssistantModel settings={settings} value={profile} onChange={onProfileChange} disabled={disabled} label={modelLabel} />
          </label>
          <div className="grid gap-1.5 text-xs font-medium text-muted-foreground">思考程度
            <ReasoningSelect settings={settings} profile={profile} value={effort} onChange={onEffortChange} disabled={disabled} />
          </div>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}

function ArchivedSources({ sources, onConfirm }: {
  sources: ConfirmedSource[]; onConfirm: (sources: ConfirmedSource[]) => void;
}) {
  const documents = useLoad<{ items: Document[] }>("/api/documents");
  const [selected, setSelected] = useState(sources);
  const [detail, setDetail] = useState<Document>();
  const chunks = useLoad<{ items: { index: number; text: string; characters: number }[]; truncated: boolean }>(
    detail ? `/api/documents/${encodeURIComponent(detail.id)}/chunks` : undefined,
  );
  const available = documents.data?.items.filter(({ available }) => available);
  return <div className="space-y-3">
    {documents.error && <p role="alert">{documents.error}</p>}
    {!documents.data && !documents.error && <p role="status">正在读取归档…</p>}
    {available?.length === 0 && <p>暂无可引用资料。<a className="work-link" href="#/documents">前往文档资料</a></p>}
    <div className="flex flex-wrap gap-2">{available?.map((doc) =>
      <Button key={doc.id} size="sm" variant={detail?.id === doc.id ? "secondary" : "outline"}
        className="h-auto max-w-full whitespace-normal wrap-anywhere" onClick={() => setDetail(doc)}>{doc.relative_path}</Button>)}</div>
    {detail && <section className="space-y-2" key={detail.id} aria-label={detail.relative_path}>
      {chunks.error && <p role="alert">{chunks.error}</p>}
      {!chunks.data && !chunks.error && <p role="status">正在读取切片…</p>}
      {chunks.data && <p className="text-sm">{detail.relative_path} · {chunks.data.items.length} 个切片{chunks.data.truncated && "（部分预览）"}</p>}
      {chunks.data?.items.map((chunk) => <details key={chunk.index} className="rounded-xl border bg-white p-3">
        <summary className="cursor-pointer">片段 {chunk.index} · {chunk.characters} 字符</summary>
        <p className="my-2 max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere">{chunk.text}</p>
        <Button size="sm" variant="outline" disabled={!chunk.text.trim() || (selected.length >= 4 && !selected.some(({ name }) => name === detail.relative_path))}
          onClick={() => setSelected([...selected.filter(({ name }) => name !== detail.relative_path),
            { source_id: "pending", name: detail.relative_path, text: chunk.text }])}>
          {selected.some(({ name, text }) => name === detail.relative_path && text === chunk.text) ? "已选此片段" : "选用此片段"}
        </Button>
      </details>)}
    </section>}
    <SourceChips sources={selected} onChange={setSelected} />
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm text-muted-foreground">已选 {selected.length}/4 · 每份资料选一个片段</span>
      <Button onClick={() => onConfirm(selected.map((source, index) => ({ ...source, source_id: `S${index + 1}` })))}>确认片段</Button>
    </div>
  </div>;
}

// 选材主体：本机文件 / 已归档资料两个页签，由居中弹窗与右侧抽屉共用。
// 本机页签在勾选过程中只回调空数组（不提交），明确的「确认片段」才会提交。
export function SourcePickerBody({ sources = [], preview, disabled, onConfirm }: {
  sources?: ConfirmedSource[]; preview?: boolean; disabled?: boolean; onConfirm: (sources: ConfirmedSource[]) => void;
}) {
  const [local, setLocal] = useState(!!preview);
  return <div className="space-y-3">
    {!preview && <div className="flex gap-2">
      <Button size="sm" variant={local ? "ghost" : "secondary"} onClick={() => setLocal(false)}>已归档资料</Button>
      <Button size="sm" variant={local ? "secondary" : "ghost"} onClick={() => setLocal(true)}>本机文件</Button>
    </div>}
    {local ? <SourcePicker examples={preview ? exampleDocuments : undefined} initialSelected={sources.map(({ name }) => name)}
      onConfirm={(selection) => { if (selection.length) onConfirm(selection); }} />
      : <ArchivedSources sources={sources} onConfirm={onConfirm} />}
  </div>;
}

export function SourcePickerModal({ sources = [], preview, disabled, onConfirm, open, onOpenChange, label }: {
  sources?: ConfirmedSource[]; preview?: boolean; disabled?: boolean; onConfirm: (sources: ConfirmedSource[]) => void;
  open?: boolean; onOpenChange?: (open: boolean) => void;
  // 自定义触发文案（composer 用「＋ 选择资料」）；默认保持 Chat/Agent 的原有样式。
  label?: string;
}) {
  const [internal, setInternal] = useState(false);
  const visible = open ?? internal;
  const toggle = onOpenChange ?? setInternal;
  const confirm = (selection: ConfirmedSource[]) => { onConfirm(selection); toggle(false); };
  return <Dialog open={visible} onOpenChange={toggle}>
    <DialogTrigger render={<Button variant="outline" size="sm" disabled={disabled} data-mounted={sources.length > 0 || undefined} />}>
      {label ?? <><Paperclip />选择本轮资料 · {sources.length}/4</>}
    </DialogTrigger>
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl">
      <DialogHeader><DialogTitle>选择本轮资料</DialogTitle>
        <DialogDescription>每轮最多选 4 份。确认后，片段会随本轮请求发送。</DialogDescription></DialogHeader>
      {visible && <SourcePickerBody sources={sources} preview={preview} disabled={disabled} onConfirm={confirm} />}
    </DialogContent>
  </Dialog>;
}

export function PromptPicker({ disabled, onUse }: { disabled: boolean; onUse: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const prompts = useLoad<{ items: Prompt[] }>(open ? "/api/prompts" : undefined);
  const [active, setActive] = useState<Prompt>();
  const [values, setValues] = useState<Record<string, string>>({});
  const rendered = active ? renderPrompt(active.content, values) : "";
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button variant="outline" size="sm" disabled={disabled} />}><BookOpen />Prompt 模板</DialogTrigger>
    <DialogContent className="max-h-[85dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>Prompt 模板</DialogTitle><DialogDescription>选择已保存的模板，填入当前草稿。</DialogDescription></DialogHeader>
      {prompts.error && <p role="alert">{prompts.error}</p>}
      {!prompts.data && !prompts.error && <p role="status">正在读取模板…</p>}
      {prompts.data?.items.length === 0 && <p className="text-sm text-muted-foreground">还没有模板，先到管理页新建。</p>}
      <p className="text-sm"><a className="work-link" href="#/assets/prompts">管理 Prompt 模板</a></p>
      {prompts.data && prompts.data.items.length > 0 && <ChoiceSelect aria-label="选择模板" value={active?.id}
        items={prompts.data.items.map(({ id, name }) => ({ value: id, label: name }))}
        onValueChange={(id) => { setActive(prompts.data?.items.find((item) => item.id === id)); setValues({}); }} />}
      {active && <>
        {extractVariables(active.content).map((name) => <label key={name} className="block text-sm">{name}
          <Input value={values[name] ?? ""} onChange={(event) => setValues({ ...values, [name]: event.target.value })} />
        </label>)}
        <p className="max-h-44 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-xl bg-muted p-3 text-sm">{rendered}</p>
        {Array.from(rendered).length > 4000 && <p role="alert">模板超过 4,000 字符，请缩短变量或编辑模板。</p>}
        <Button disabled={!rendered.trim() || Array.from(rendered).length > 4000} onClick={() => { onUse(rendered); setOpen(false); }}>填入草稿</Button>
      </>}
    </DialogContent>
  </Dialog>;
}

export function SaveAssistantBrief({ kind, id }: { kind: "chat" | "task"; id: string }) {
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return saved ? <a className="work-link text-sm" href={`#/briefs/${saved}`}>查看已保存简报</a> : <>
    <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
      setBusy(true); setError("");
      try { setSaved((await api<{ id: string }>("/api/briefs/from-assistant", "POST", { kind, id })).id); }
      catch (problem) { setError(problem instanceof Error ? problem.message : "保存失败，请重试。"); }
      finally { setBusy(false); }
    }}>{busy ? "正在保存…" : "转存至简报"}</Button>
    {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
  </>;
}
