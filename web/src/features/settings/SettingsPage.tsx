import { useEffect, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from "react";
import { ChevronDown, Copy, Database, Download, Check, Eye, EyeOff, FolderOpen, KeyRound, Plus, RefreshCw, Route, Save, ShieldCheck, Star, Trash2, Unplug, Zap } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { guessReasoningSupport } from "@/features/assistant/reasoning";
import { api, useLoad } from "@/lib/api";

type ModelConfig = { base_url: string; model_id: string; key_configured: boolean; supports_reasoning: boolean };
export type SavedChatModel = ModelConfig & { id: string };
type Routing = { global_profile: string; assistant_profile: string };
export type ModelSettings = { model: ModelConfig; models: SavedChatModel[]; routing?: Routing };
export type Settings = ModelSettings & { workspace: { source_dir: string; data_dir: string } };

const modelPresets = [
  { value: "https://api.deepseek.com", label: "DeepSeek · OpenAI" },
  { value: "https://open.bigmodel.cn/api/paas/v4", label: "GLM · 通用端点（OpenAI）" },
  { value: "https://open.bigmodel.cn/api/coding/paas/v4", label: "GLM · Coding Plan（OpenAI）" },
  { value: "https://api.openai.com/v1", label: "OpenAI" },
  { value: "http://127.0.0.1:11434/v1", label: "本地 Ollama" },
];

const emptyModel = { base_url: "", model_id: "", key_configured: false, supports_reasoning: false };
const example: Settings = {
  model: { base_url: "https://api.example.com/v1", model_id: "示例模型", key_configured: false, supports_reasoning: false },
  models: [],
  workspace: { source_dir: "示例材料目录", data_dir: "示例应用数据目录" },
};

const sections = [
  { id: "models", label: "模型与接口", icon: KeyRound },
  { id: "routing", label: "场景默认分配", icon: Route },
  { id: "workspace", label: "本地工作区", icon: FolderOpen },
  { id: "data", label: "数据与权限", icon: ShieldCheck },
] as const;
type SectionId = (typeof sections)[number]["id"];

function modelDraft(model: ModelConfig) {
  return { base_url: model.base_url, model_id: model.model_id, api_key: "", supports_reasoning: model.supports_reasoning };
}

function ModelForm({ model: defaultModel, onModelChange: setDefaultModel, models, onModelsChange: setModels, routing, onRoutingChange, onSync, preview }: {
  model: ModelConfig;
  onModelChange: (model: ModelConfig) => void;
  models: SavedChatModel[];
  onModelsChange: (update: (previous: SavedChatModel[]) => SavedChatModel[]) => void;
  routing?: Routing;
  onRoutingChange: (routing: Routing) => void;
  onSync: () => void;
  preview: boolean;
}) {
  const [profileId, setProfileId] = useState("default");
  const model = profileId === "default" ? defaultModel : models.find(({ id }) => id === profileId) ?? emptyModel;
  const [draft, setDraft] = useState(() => modelDraft(defaultModel));
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [busy, setBusy] = useState<"save" | "test" | "list" | "import" | "delete" | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();
  const [visibleKey, setVisibleKey] = useState(false);
  const [latency, setLatency] = useState<number>();
  const [deleting, setDeleting] = useState(false);
  const [tested, setTested] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => () => controller.current?.abort(), []);

  function edit(field: keyof typeof draft, value: string) {
    setDraft((previous) => {
      const next = { ...previous, [field]: value };
      if (field === "base_url" || field === "model_id") next.supports_reasoning = guessReasoningSupport(next.base_url, next.model_id);
      return next;
    });
    if (field !== "model_id") {
      setAvailableModels([]);
      setSelectedModels([]);
    }
    setNotice(undefined);
    setTested(false);
  }

  function selectProfile(id: string) {
    if (id === profileId) return;
    setVisibleKey(false);
    setDeleting(false);
    setProfileId(id);
    setAvailableModels([]);
    setSelectedModels([]);
    setDraft(modelDraft(id === "default" ? defaultModel : models.find((model) => model.id === id) ?? emptyModel));
    setNotice(undefined);
    setTested(false);
  }

  async function run(action: "save" | "test" | "list" | "import") {
    if (preview || busy || !form.current) return;
    if (action === "list" || action === "import") {
      const base = form.current.elements.namedItem("base_url") as HTMLInputElement;
      const key = form.current.elements.namedItem("api_key") as HTMLInputElement;
      if (!base.reportValidity() || !key.reportValidity()) return;
    } else if (!form.current.reportValidity()) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(action);
    setNotice(undefined);
    try {
      const query = profileId === "default" ? "" : `?profile_id=${encodeURIComponent(profileId)}`;
      if (action === "list") {
        const { base_url, api_key } = draft;
        setAvailableModels([]);
        setSelectedModels([]);
        const result = await api<{ items: string[] }>(`/api/settings/model/list${query}`, "POST", { base_url, api_key }, request.signal);
        if (request.signal.aborted) return;
        setAvailableModels(result.items);
        setNotice({
          ok: result.items.length > 0,
          text: result.items.length > 0 ? `已获取 ${result.items.length} 个模型，可勾选后批量添加。` : "服务未返回模型，请手动填写模型标识。",
        });
      } else if (action === "import") {
        const { base_url, api_key } = draft;
        const result = await api<{ items: SavedChatModel[] }>(`/api/settings/model/import${query}`,
          "POST", { base_url, api_key, model_ids: selectedModels }, request.signal);
        if (request.signal.aborted) return;
        setModels((previous) => [...previous, ...result.items]);
        setSelectedModels([]);
        onSync();
        const skipped = selectedModels.length - result.items.length;
        setNotice({
          ok: true,
          text: result.items.length ? `已添加 ${result.items.length} 个模型，可在 Chat 中选择。${skipped ? ` 已跳过 ${skipped} 个已有模型。` : ""}`
            : "所选模型均已保存。",
        });
      } else if (action === "test") {
        setTested(false);
        const started = performance.now();
        const result = await api<{ message: string }>(`/api/settings/model/test${query}`, "POST", draft, request.signal);
        if (request.signal.aborted) return;
        setLatency(Math.round(performance.now() - started));
        setTested(true);
        setNotice({ ok: true, text: result.message });
      } else {
        if (profileId === "default") {
          const result = await api<Settings>("/api/settings/model", "PUT", draft, request.signal);
          if (request.signal.aborted) return;
          setDefaultModel(result.model);
          setDraft(modelDraft(result.model));
        } else {
          const creating = profileId === "new";
          const url = creating ? "/api/settings/models" : `/api/settings/models/${encodeURIComponent(profileId)}`;
          const saved = await api<SavedChatModel>(url, creating ? "POST" : "PUT", draft, request.signal);
          if (request.signal.aborted) return;
          setModels((previous) => creating ? [...previous, saved] : previous.map((item) => item.id === saved.id ? saved : item));
          setProfileId(saved.id);
          setDraft(modelDraft(saved));
        }
        onSync();
        setNotice({ ok: true, text: "配置已保存，可在 Chat 顶部选择模型。" });
      }
    } catch (error) {
      if (!request.signal.aborted) setNotice({ ok: false, text: error instanceof Error ? error.message : "操作失败，请重试。" });
    } finally {
      if (!request.signal.aborted) setBusy(null);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    void run("save");
  }

  return (
    <section className="work-pane min-w-0 space-y-4" aria-labelledby="model-settings-title">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="model-settings-title" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <KeyRound className="size-4 text-primary" aria-hidden="true" />云模型
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {tested && <span role="status" className="work-tag settings-test-ok">测试已连接 · {latency}ms</span>}
          <span className={model.key_configured ? "work-tag settings-key-ready" : "work-tag"}>{preview ? "示例配置" : model.key_configured ? "密钥已配置" : "待配置密钥"}</span>
        </div>
      </header>
      <p className="text-sm text-muted-foreground">「密钥已配置」仅表示本机保存了密钥；「测试已连接」代表最近一次真实连接成功。点击模型标签编辑对应配置。</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="编辑的模型配置">
        {[{ id: "default", ...defaultModel }, ...models].map((item) => (
          <Button key={item.id} type="button" size="sm" variant={profileId === item.id ? "secondary" : "outline"}
            className="max-w-full rounded-full" aria-pressed={profileId === item.id} disabled={preview || busy !== null}
            onClick={() => selectProfile(item.id)}>
            {routing?.global_profile === item.id && <Star className="size-3 fill-current" aria-label="全局默认" />}
            <span className="truncate">{item.model_id || "基础默认模型"}</span>
          </Button>
        ))}
        <Button type="button" size="sm" variant="ghost" disabled={preview || busy !== null}
          onClick={() => selectProfile("new")}><Plus />新增模型</Button>
      </div>
      <form ref={form} onSubmit={save}>
        <fieldset className="min-w-0 space-y-4" disabled={preview || busy !== null}>
          <div className="settings-form-grid">
            <label className="grid min-w-0 gap-1.5 text-sm font-medium">服务预设
              <ChoiceSelect aria-label="服务预设"
                value={modelPresets.some(({ value }) => value === draft.base_url.replace(/\/$/, "")) ? draft.base_url.replace(/\/$/, "") : "custom"}
                items={[{ value: "custom", label: "自定义地址" }, ...modelPresets]}
                onValueChange={(url) => { if (url !== "custom") edit("base_url", url); }} />
            </label>
            <label className="grid min-w-0 gap-1.5 text-sm font-medium">配置名称
              <ChoiceSelect aria-label="配置名称" value={profileId}
                items={[
                  { value: "default", label: defaultModel.model_id || "基础默认模型" },
                  ...models.map(({ id, model_id }) => ({ value: id, label: model_id })),
                  { value: "new", label: "新增模型…" },
                ]}
                onValueChange={(id) => selectProfile(id)} />
            </label>
          </div>
          {draft.base_url.replace(/\/$/, "").endsWith("/anthropic") && <p role="status" className="text-xs text-destructive">
            此地址使用 Anthropic 协议。当前生成与连接测试使用 OpenAI 兼容协议，请选择对应的 OpenAI 端点。
          </p>}
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">API 地址
            <Input type="url" name="base_url" value={draft.base_url} onChange={(event) => edit("base_url", event.target.value)} required maxLength={2000} placeholder="https://api.example.com/v1" aria-describedby="model-url-help" />
          </label>
          <p id="model-url-help" className="text-xs text-muted-foreground">填写基础地址即可，无需附加 /chat/completions。</p>
          <label className="grid gap-1.5 text-sm font-medium">API Key
            <span className="relative block"><Input className="field min-h-11 pr-12" type={visibleKey ? "text" : "password"} name="api_key" value={draft.api_key} onChange={(event) => edit("api_key", event.target.value)} required={!model.key_configured} maxLength={4096} autoComplete="off" spellCheck={false} placeholder={model.key_configured ? "留空保留已配置的密钥" : "输入此服务的 API Key"} aria-describedby="model-key-help" />
              <Button type="button" size="icon-sm" variant="ghost" className="absolute right-0 top-1/2 size-11 -translate-y-1/2"
                aria-pressed={visibleKey} aria-label={visibleKey ? "隐藏密钥" : "显示密钥"} onClick={() => setVisibleKey(!visibleKey)}>
                {visibleKey ? <EyeOff /> : <Eye />}
              </Button>
            </span>
          </label>
          <p id="model-key-help" className="text-xs text-muted-foreground">密钥仅保存在本机服务端，不回显、不上传；换服务或换域名时需重新输入。</p>
          {draft.base_url.startsWith("http://127.0.0.1:11434") && <p className="text-xs text-muted-foreground">Ollama 未设置鉴权时，API Key 可填写 ollama。</p>}
          <div className="grid min-w-0 gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="settings-model-id" className="text-sm font-medium">模型 ID</label>
              <Button type="button" size="sm" variant="outline" onClick={() => void run("list")}>
                <RefreshCw aria-hidden="true" />{busy === "list" ? "获取中…" : "获取模型列表"}
              </Button>
            </div>
            {availableModels.length > 0 && (
              <div className="min-w-0 space-y-2 rounded-lg border p-3">
                <div role="group" aria-label="可选模型" className="max-h-48 overflow-y-auto">
                  {availableModels.map((id) => (
                    <label key={id} className="flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted">
                      <Checkbox className="mt-0.5" aria-label={id} checked={selectedModels.includes(id)}
                        disabled={busy !== null} onCheckedChange={(checked) => {
                          setSelectedModels((previous) => checked ? [...previous, id] : previous.filter((item) => item !== id));
                        }} />
                      <span className="min-w-0 wrap-anywhere">{id}</span>
                    </label>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">已选 {selectedModels.length} 个</span>
                  <Button type="button" size="sm" variant="outline" disabled={selectedModels.length === 0}
                    onClick={() => void run("import")}>{busy === "import" ? "添加中…" : "添加所选模型"}</Button>
                  {selectedModels.length === 1 && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => edit("model_id", selectedModels[0])}>填入模型 ID</Button>
                  )}
                </div>
              </div>
            )}
            {availableModels.length > 0 && <ChoiceSelect aria-label="填入模型 ID"
              value={availableModels.includes(draft.model_id) ? draft.model_id : ""}
              onValueChange={(value) => edit("model_id", value)}
              items={availableModels.map((id) => ({ value: id, label: id }))} />}
            <Input id="settings-model-id" name="model_id" className="field" value={draft.model_id} onChange={(event) => edit("model_id", event.target.value)}
              required maxLength={200} placeholder="选择或手动填写模型标识" />
          </div>
          <div className="settings-form-footer">
            <div className="min-w-0">
              <label className="flex items-center gap-2 text-sm font-medium">
                <Switch checked={draft.supports_reasoning} aria-describedby="model-reasoning-help"
                  onCheckedChange={(checked) => setDraft((previous) => ({ ...previous, supports_reasoning: checked }))} />
                支持思考模式
              </label>
              <p id="model-reasoning-help" className="text-xs text-muted-foreground">开启后可在 Chat 与任务中选择思考程度</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => void run("test")}>
                {tested ? <Check aria-hidden="true" /> : <Zap aria-hidden="true" />}{busy === "test" ? "测试中…" : "测试连接"}
              </Button>
              <Button type="submit"><Save aria-hidden="true" />{busy === "save" ? "保存中…" : "保存配置"}</Button>
            </div>
          </div>
          {profileId !== "default" && profileId !== "new" && !deleting && <Button type="button" size="sm" variant="ghost"
            className="self-start text-muted-foreground" onClick={() => setDeleting(true)}><Trash2 />删除此模型</Button>}
          {deleting && <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
            <span>确认删除此模型配置？</span>
            <Button type="button" variant="destructive" size="sm" onClick={async () => {
              setBusy("delete");
              try {
                await api(`/api/settings/models/${encodeURIComponent(profileId)}`, "DELETE");
                setModels((previous) => previous.filter(({ id }) => id !== profileId));
                selectProfile("default");
                onSync();
                setNotice({ ok: true, text: "模型已删除。" });
              } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "删除失败" }); }
              finally { setBusy(null); }
            }}>{busy === "delete" ? "删除中…" : "确认删除"}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setDeleting(false)}>取消</Button>
          </div>}
        </fieldset>
      </form>
      <p className="text-xs text-muted-foreground">连接测试仅发送固定示例文本，可能产生少量用量。</p>
      {notice && <p role={notice.ok ? "status" : "alert"} className={notice.ok ? "text-sm" : "text-sm text-destructive"}>{notice.text}</p>}
    </section>
  );
}

function RoutingCard({ model, models, routing, preview, onRoutingChange }: Omit<ModelSettings, "routing"> & {
  routing: Routing; preview: boolean; onRoutingChange: (routing: Routing) => void;
}) {
  // 路由状态由 SettingsPage 统一持有（受控），卡片随模型增删与服务端重置实时更新。
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();
  return (
    <section className="work-pane min-w-0 space-y-4" aria-labelledby="routing-settings-title">
      <header className="space-y-1">
        <h2 id="routing-settings-title" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Route className="size-4 text-primary" aria-hidden="true" />场景默认分配
        </h2>
        <p className="text-sm text-muted-foreground">为不同场景选择默认使用的模型，保存后立即生效。</p>
      </header>
      <div className="settings-routing-grid">
        {(["global_profile", "assistant_profile"] as const).map((field) => (
          <label key={field} className="grid min-w-0 gap-2 text-sm font-medium">
            {field === "global_profile" ? "全局默认模型（用于简报生成）" : "AI 助手默认模型"}
            <ChoiceSelect aria-label={field === "global_profile" ? "全局默认模型" : "AI 助手默认模型"}
              value={routing[field]} disabled={preview || busy}
              items={[
                ...(field === "assistant_profile" ? [{ value: "global", label: "跟随全局默认" }] : []),
                { value: "default", label: model.model_id || "基础默认模型" },
                ...models.map(({ id, model_id }) => ({ value: id, label: model_id })),
              ]}
              onValueChange={async (value) => {
                setBusy(true);
                try {
                  const saved = await api<Routing>("/api/settings/routing", "PUT", { ...routing, [field]: value });
                  onRoutingChange(saved);
                  setNotice({ ok: true, text: "场景默认分配已保存。" });
                } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "保存失败" }); }
                finally { setBusy(false); }
              }} />
          </label>
        ))}
      </div>
      {notice && <p role={notice.ok ? "status" : "alert"} className={notice.ok ? "text-sm" : "text-sm text-destructive"}>{notice.text}</p>}
    </section>
  );
}

function WorkspaceInfo({ workspace, preview }: { workspace: Settings["workspace"]; preview: boolean }) {
  const [copied, setCopied] = useState("");
  // 反馈分两路：成功走 role="status" 的中性播报，失败走 role="alert" 的打断播报。
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const [confirmBackup, setConfirmBackup] = useState(false);
  async function backup() {
    setBusy(true);
    try {
      const response = await fetch("/api/settings/workspace/backup", { method: "POST" });
      if (!response.ok) throw Error((await response.json()).error?.message ?? "备份失败");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `mini-paw-backup-${new Date().toISOString().slice(0,10)}.zip`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage({ ok: true, text: "备份快照已下载，请按敏感文件保管。" });
      setConfirmBackup(false);
    } catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "备份失败" }); }
    finally { setBusy(false); }
  }
  return (
    <section className="work-pane min-w-0 space-y-4" aria-labelledby="workspace-settings-title">
      <header className="space-y-1">
        <h2 id="workspace-settings-title" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <FolderOpen className="size-4 text-primary" aria-hidden="true" />本地工作区
        </h2>
        <p className="text-sm text-muted-foreground">资料与应用数据都保存在本机，可复制或打开目录查看。</p>
      </header>
      <dl className="space-y-3 text-sm">
        {([["source", "材料目录 · 只读访问", workspace.source_dir], ["data", "应用数据目录", workspace.data_dir]] as const).map(([key, label, path]) => (
          <div key={key} className="rounded-xl border bg-muted p-3">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <div className="flex">
                <Button type="button" variant="ghost" size="icon-sm" disabled={preview} aria-label={`复制${label}路径`}
                  onClick={async () => {
                    try { await navigator.clipboard.writeText(path); setCopied(key); setMessage({ ok: true, text: "路径已复制。" }); }
                    catch { setMessage({ ok: false, text: "复制失败，请选择下方路径手动复制。" }); }
                  }}>{copied === key ? <Check /> : <Copy />}</Button>
                <Button type="button" variant="ghost" size="icon-sm" disabled={preview} aria-label={`打开${label}`}
                  onClick={async () => {
                    try { await api("/api/settings/workspace/open", "POST", { directory: key }); setMessage({ ok: true, text: "已在访达中打开目录。" }); }
                    catch (error) { setMessage({ ok: false, text: error instanceof Error ? error.message : "打开失败" }); }
                  }}><FolderOpen /></Button>
              </div>
            </div>
            <dd className="mt-1 select-all wrap-anywhere font-mono text-xs">{path}</dd>
          </div>
        ))}
      </dl>
      <div className="settings-card-footer">
        <div className="flex flex-wrap items-center gap-2">
          <a className={buttonVariants({ variant: "outline", size: "sm" })} href="#/documents"><FolderOpen />管理文档资料</a>
          <Button type="button" variant="outline" size="sm" disabled={preview || busy} onClick={() => setConfirmBackup(!confirmBackup)}><Download />导出备份快照</Button>
        </div>
        <span className="text-xs text-muted-foreground">本机时区 {Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
      </div>
      {confirmBackup && <div className="space-y-2 rounded-lg border p-3 text-xs">
        <p>快照包含数据库、已保存的模型配置（含密钥）等应用数据，请安全保管。材料原件需单独备份。</p>
        <Button type="button" size="sm" disabled={busy} onClick={() => void backup()}>{busy ? "正在导出…" : "确认下载"}</Button>
      </div>}
      {message && <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>{message.text}</p>}
    </section>
  );
}

function DataAndPermissions() {
  return (
    <details className="work-pane settings-card group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-sm [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <ShieldCheck className="size-4 text-primary" aria-hidden="true" />数据与权限
        </span>
        <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="mt-4 grid gap-5 border-t pt-4 text-sm sm:grid-cols-2">
        <div className="space-y-1.5"><h3 className="flex items-center gap-2 font-medium"><Database className="size-4" aria-hidden="true" />数据留在本机</h3><p className="text-muted-foreground">原资料只读，简报历史保存在应用数据目录。</p></div>
        <div className="space-y-1.5">
          <h3 className="flex items-center gap-2 font-medium"><ShieldCheck className="size-4" aria-hidden="true" />按次确认外发</h3>
          <div className="flex flex-wrap items-center gap-2">
            <Switch checked disabled aria-label="按次确认外发，固定开启" />
            <span className="work-tag">固定规则</span>
            <span className="text-xs text-muted-foreground">每次外发前确认，不可关闭。</span>
          </div>
          <p className="text-muted-foreground">资料片段经当次确认后才发送，Chat 的历史消息也可能作为上下文发送。模型密钥由服务端保存，配置文件限当前系统用户读写，未加密。</p>
        </div>
        <div className="space-y-1.5"><h3 className="font-medium">备份与恢复</h3><p className="text-muted-foreground">先停止服务，再备份整个应用数据目录，并按敏感文件保管。恢复数据库，保留原目录供核对。</p></div>
      </div>
    </details>
  );
}

export function SettingsPage({ preview = false }: {
  preview?: boolean;
}) {
  const query = useLoad<Settings>(preview ? undefined : "/api/settings");
  const data = preview ? example : query.data;
  const [section, setSection] = useState<SectionId>("models");
  // 模型列表与本会话的增删改共享给场景默认分配卡；服务端在删除后可能自动重置路由，
  // 用最新 /api/settings 同步路由（模型列表以本会话操作结果为准，避免并发刷新回滚）。
  const [defaultModel, setDefaultModel] = useState<ModelConfig>();
  // null 表示尚未从 /api/settings 播种；此后以本会话的增删改结果为准，
  // 避免“清空后刷新”等场景被并发 GET 回滚（见 ModelForm 的 onModelsChange 包装）。
  const [models, setModels] = useState<SavedChatModel[] | null>(null);
  const [routing, setRouting] = useState<Routing>();
  const model = defaultModel ?? data?.model;
  const liveModels = models ?? data?.models ?? [];
  const liveRouting = routing ?? data?.routing ?? { global_profile: "default", assistant_profile: "global" };
  useEffect(() => {
    if (!data) return;
    if (models === null) setModels(data.models);
    if (data.routing) setRouting(data.routing);
  }, [data, models]);

  return (
    <div className="settings-shell">
      <aside className="settings-nav">
        <div className="settings-nav-header">
          <h2>设置</h2>
          <p>管理云模型、工作区与数据权限</p>
        </div>
        <nav aria-label="设置分区" className="settings-nav-list">
          {sections.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" className="settings-nav-item" aria-current={section === id ? "true" : undefined}
              onClick={() => setSection(id)}>
              <Icon aria-hidden="true" /><span>{label}</span>
            </button>
          ))}
        </nav>
      </aside>
      <div className="settings-content">
        {preview && <Alert><AlertDescription>当前为示例配置，保存与连接测试已停用。<a className="work-link ml-2" href="/#/settings">进入本机设置</a></AlertDescription></Alert>}
        {query.error && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center justify-between gap-2"><span><Unplug className="mr-1 inline size-4" aria-hidden="true" />{query.error}</span><Button variant="outline" onClick={query.refresh}><RefreshCw aria-hidden="true" />重试</Button></AlertDescription></Alert>}
        {data && model ? <div className="space-y-4">
          <div data-settings-view="models" hidden={section !== "models"}>
            <ModelForm model={model} onModelChange={setDefaultModel} models={liveModels}
              onModelsChange={(update) => setModels((previous) => update(previous ?? liveModels))}
              routing={liveRouting} onRoutingChange={setRouting} onSync={query.refresh} preview={preview} />
          </div>
          <div data-settings-view="routing" hidden={section !== "routing"}>
            <RoutingCard model={model} models={liveModels} routing={liveRouting} preview={preview}
              onRoutingChange={setRouting} />
          </div>
          <div data-settings-view="workspace" hidden={section !== "workspace"}>
            <WorkspaceInfo workspace={data.workspace} preview={preview} />
          </div>
          <div data-settings-view="data" hidden={section !== "data"}><DataAndPermissions /></div>
        </div> : <div className="work-pane"><p role="status">{query.error ? "云模型配置暂不可用。" : "正在读取设置…"}</p></div>}
      </div>
    </div>
  );
}
