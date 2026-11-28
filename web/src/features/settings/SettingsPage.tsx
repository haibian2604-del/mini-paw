import { useEffect, useRef, useState, type FormEvent } from "react";
import { Copy, Eye, EyeOff, Trash2, Plus, Star, Download, Check, ChevronDown, Database, FolderOpen, KeyRound, RefreshCw, Save, ShieldCheck, Unplug, Zap } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { guessReasoningSupport } from "@/features/assistant/reasoning";
import { PlatformsPage } from "@/features/github/GithubConnection";
import { api, useLoad } from "@/features/careers/api";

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

function modelDraft(model: ModelConfig) {
  return { base_url: model.base_url, model_id: model.model_id, api_key: "", supports_reasoning: model.supports_reasoning };
}

function ModelForm({ model: initial, models: initialModels, routing: initialRouting, preview }: ModelSettings & { preview: boolean }) {
  const [defaultModel, setDefaultModel] = useState(initial);
  const [models, setModels] = useState(initialModels ?? []);
  const [profileId, setProfileId] = useState("default");
  const model = profileId === "default" ? defaultModel : models.find(({ id }) => id === profileId) ?? emptyModel;
  const [draft, setDraft] = useState(() => modelDraft(initial));
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [busy, setBusy] = useState<"save" | "test" | "list" | "import" | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();
  const [routing, setRouting] = useState<Routing>(initialRouting ?? { global_profile: "default", assistant_profile: "global" });
  const [routingBusy, setRoutingBusy] = useState(false);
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
          text: result.items.length > 0 ? `已获取 ${result.items.length} 个模型，可勾选后批量添加。` : "服务未返回模型，请手动填写模型名称。",
        });
      } else if (action === "import") {
        const { base_url, api_key } = draft;
        const result = await api<{ items: SavedChatModel[] }>(`/api/settings/model/import${query}`,
          "POST", { base_url, api_key, model_ids: selectedModels }, request.signal);
        if (request.signal.aborted) return;
        setModels((previous) => [...previous, ...result.items]);
        setSelectedModels([]);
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
    <section className="work-pane min-w-0 space-y-5" aria-labelledby="model-settings-title">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="model-settings-title" className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <KeyRound className="size-5 text-primary" aria-hidden="true" />云模型
          </h2>
          <span className={model.key_configured ? "work-tag settings-key-ready" : "work-tag"}>{preview ? "示例配置" : model.key_configured ? "密钥已配置" : "待配置密钥"}</span>
        </div>
        <p className="text-sm text-muted-foreground">按场景分配默认模型，点击下方模型标签编辑接口参数。</p>
      </header>
      <div className="space-y-3 rounded-2xl bg-muted p-4">
        <h3 className="text-sm font-semibold">场景默认模型分配</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          {(["global_profile", "assistant_profile"] as const).map((field) => (
            <label key={field} className="grid min-w-0 gap-2 text-xs font-medium">
              {field === "global_profile" ? "全局默认模型（用于简报与简历生成）" : "AI 助手默认模型"}
              <ChoiceSelect aria-label={field === "global_profile" ? "全局默认模型" : "AI 助手默认模型"}
                value={routing[field]} disabled={preview || routingBusy || busy !== null}
                items={[
                  ...(field === "assistant_profile" ? [{ value: "global", label: "跟随全局默认" }] : []),
                  { value: "default", label: defaultModel.model_id || "基础默认模型" },
                  ...models.map(({ id, model_id }) => ({ value: id, label: model_id })),
                ]}
                onValueChange={async (value) => {
                  setRoutingBusy(true);
                  try {
                    const saved = await api<Routing>("/api/settings/routing", "PUT", { ...routing, [field]: value });
                    setRouting(saved);
                    setNotice({ ok: true, text: "场景默认分配已保存。" });
                  } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "保存失败" }); }
                  finally { setRoutingBusy(false); }
                }} />
            </label>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="编辑的模型配置">
        {[{ id: "default", ...defaultModel }, ...models].map((item) => (
          <Button key={item.id} type="button" size="sm" variant={profileId === item.id ? "secondary" : "outline"}
            className="max-w-full rounded-full" aria-pressed={profileId === item.id} disabled={preview || busy !== null || routingBusy}
            onClick={() => selectProfile(item.id)}>
            {routing.global_profile === item.id && <Star className="size-3 fill-current" aria-label="全局默认" />}
            <span className="truncate">{item.model_id || "基础默认模型"}</span>
          </Button>
        ))}
        <Button type="button" size="sm" variant="ghost" disabled={preview || busy !== null || routingBusy}
          onClick={() => selectProfile("new")}><Plus />新增模型</Button>
      </div>
      <form ref={form} onSubmit={save}>
        <fieldset className="min-w-0 space-y-4" disabled={preview || busy !== null || routingBusy}>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">API 基础地址
            <Input type="url" name="base_url" value={draft.base_url} onChange={(event) => edit("base_url", event.target.value)} required maxLength={2000} placeholder="https://api.example.com/v1" aria-describedby="model-url-help" />
          </label>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">服务预设
            <ChoiceSelect aria-label="服务预设"
              value={modelPresets.some(({ value }) => value === draft.base_url.replace(/\/$/, "")) ? draft.base_url.replace(/\/$/, "") : "custom"}
              items={[{ value: "custom", label: "自定义地址" }, ...modelPresets]}
              onValueChange={(url) => { if (url !== "custom") edit("base_url", url); }} />
          </label>
          {draft.base_url.replace(/\/$/, "").endsWith("/anthropic") && <p role="status" className="text-xs text-destructive">
            此预设使用 Anthropic 协议。当前生成与连接测试使用 OpenAI 兼容协议，请选择对应的 OpenAI 端点。
          </p>}
          <p id="model-url-help" className="text-xs text-muted-foreground">填写基础地址，无需附加 /chat/completions。云服务使用 HTTPS，本机回环地址支持 HTTP。</p>
          <label className="grid gap-1.5 text-sm font-medium">API Key
            <span className="relative block"><Input className="pr-10" type={visibleKey ? "text" : "password"} name="api_key" value={draft.api_key} onChange={(event) => edit("api_key", event.target.value)} required={!model.key_configured} maxLength={4096} autoComplete="off" spellCheck={false} placeholder={model.key_configured ? "留空保留已配置的密钥" : "输入此服务的 API Key"} aria-describedby="model-key-help" />
              <Button type="button" size="icon-sm" variant="ghost" className="absolute right-1 top-1/2 -translate-y-1/2"
                aria-label={visibleKey ? "隐藏密钥" : "显示密钥"} onClick={() => setVisibleKey(!visibleKey)}>
                {visibleKey ? <EyeOff /> : <Eye />}
              </Button>
            </span>
          </label>
          {draft.base_url.startsWith("http://127.0.0.1:11434") && <p className="text-xs text-muted-foreground">Ollama 未设置鉴权时，API Key 可填写 ollama。</p>}
          <p id="model-key-help" className="text-xs text-muted-foreground">已保存的密钥不会回显。更换服务域名、协议或端口时，请重新输入对应密钥。</p>
          <div className="grid min-w-0 gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="settings-model-id" className="text-sm font-medium">模型名称</label>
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
                    <Button type="button" size="sm" variant="ghost" onClick={() => edit("model_id", selectedModels[0])}>填入模型名称</Button>
                  )}
                </div>
              </div>
            )}
            {availableModels.length > 0 && <ChoiceSelect aria-label="填入模型名称"
              value={availableModels.includes(draft.model_id) ? draft.model_id : ""}
              onValueChange={(value) => edit("model_id", value)}
              items={availableModels.map((id) => ({ value: id, label: id }))} />}
            <Input id="settings-model-id" name="model_id" value={draft.model_id} onChange={(event) => edit("model_id", event.target.value)}
              required maxLength={200} placeholder="选择或手动填写模型标识" />
          </div>
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-sm font-medium">
              <Switch checked={draft.supports_reasoning} aria-describedby="model-reasoning-help"
                onCheckedChange={(checked) => setDraft((previous) => ({ ...previous, supports_reasoning: checked }))} />
              支持思考模式
            </label>
            <p id="model-reasoning-help" className="text-xs text-muted-foreground">开启后可在 Chat 与任务中选择思考程度</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            <Button type="submit"><Save aria-hidden="true" />{busy === "save" ? "保存中…" : "保存配置"}</Button>
            <Button type="button" variant="outline" onClick={() => void run("test")}>
              {tested ? <Check aria-hidden="true" /> : <Zap aria-hidden="true" />}{busy === "test" ? "测试中…" : "测试连接"}
            </Button>
            {tested && <span role="status" className="text-xs text-green-700">✓ 连接正常 {latency}ms</span>}
            {profileId !== "default" && profileId !== "new" && <Button type="button" size="sm" variant="ghost"
              className="ml-auto text-muted-foreground" onClick={() => setDeleting(true)}><Trash2 />删除模型</Button>}
          </div>
          {deleting && <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm">
            <span>确认删除此模型配置？</span>
            <Button type="button" variant="destructive" size="sm" onClick={async () => {
              setBusy("save");
              try {
                await api(`/api/settings/models/${encodeURIComponent(profileId)}`, "DELETE");
                setModels((previous) => previous.filter(({ id }) => id !== profileId));
                selectProfile("default");
                setNotice({ ok: true, text: "模型已删除。" });
              } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : "删除失败" }); }
              finally { setBusy(null); }
            }}>确认删除</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setDeleting(false)}>取消</Button>
          </div>}
        </fieldset>
      </form>
      <p className="text-xs text-muted-foreground">测试仅发送固定示例文本，可能产生少量用量；密钥仅保存在本机服务端。</p>
      {notice && <p role={notice.ok ? "status" : "alert"} className={notice.ok ? "text-sm" : "text-sm text-destructive"}>{notice.text}</p>}
    </section>
  );
}

function WorkspaceInfo({ workspace, preview }: { workspace: Settings["workspace"]; preview: boolean }) {
  const [copied, setCopied] = useState("");
  const [message, setMessage] = useState("");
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
      setMessage("备份快照已下载，请按敏感文件保管。");
      setConfirmBackup(false);
    } catch (error) { setMessage(error instanceof Error ? error.message : "备份失败"); }
    finally { setBusy(false); }
  }
  return (
    <section className="work-pane min-w-0 space-y-3" aria-labelledby="workspace-settings-title">
      <h2 id="workspace-settings-title" className="flex items-center gap-2 text-base font-semibold">
        <FolderOpen className="size-4 text-muted-foreground" aria-hidden="true" />本地工作区
      </h2>
      <dl className="space-y-3 text-sm">
        {([["source", "材料目录 · 只读访问", workspace.source_dir], ["data", "应用数据目录", workspace.data_dir]] as const).map(([key, label, path]) => (
          <div key={key} className="rounded-xl border bg-muted p-3">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <div className="flex">
                <Button type="button" variant="ghost" size="icon-sm" disabled={preview} aria-label={`复制${label}路径`}
                  onClick={async () => {
                    try { await navigator.clipboard.writeText(path); setCopied(key); setMessage("路径已复制。"); }
                    catch { setMessage("复制失败，请选择下方路径手动复制。"); }
                  }}>{copied === key ? <Check /> : <Copy />}</Button>
                <Button type="button" variant="ghost" size="icon-sm" disabled={preview} aria-label={`打开${label}`}
                  onClick={async () => {
                    try { await api("/api/settings/workspace/open", "POST", { directory: key }); setMessage("已在访达中打开目录。"); }
                    catch (error) { setMessage(error instanceof Error ? error.message : "打开失败"); }
                  }}><FolderOpen /></Button>
              </div>
            </div>
            <dd className="mt-1 select-all wrap-anywhere font-mono text-xs">{path}</dd>
          </div>
        ))}
        <div className="flex flex-wrap justify-between gap-2">
          <dt className="text-muted-foreground">本机时区</dt><dd>{Intl.DateTimeFormat().resolvedOptions().timeZone}</dd>
        </div>
      </dl>
      <div className="flex flex-wrap gap-2">
        <a className={buttonVariants({ variant: "outline", size: "sm" })} href="#/documents"><FolderOpen />管理文档资料</a>
        <Button type="button" variant="outline" size="sm" disabled={preview || busy} onClick={() => setConfirmBackup(!confirmBackup)}><Download />导出备份快照</Button>
      </div>
      {confirmBackup && <div className="space-y-2 rounded-lg border p-3 text-xs">
        <p>快照包含数据库、简历快照和已保存的模型配置（含密钥），请安全保管。材料原件需单独备份。</p>
        <Button type="button" size="sm" disabled={busy} onClick={() => void backup()}>{busy ? "正在导出…" : "确认下载"}</Button>
      </div>}
      {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
    </section>
  );
}

function DataAndPermissions() {
  return (
    <details className="work-pane group">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-sm [&::-webkit-details-marker]:hidden">
        <span className="flex items-center gap-2 text-base font-semibold">
          <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />数据与权限
        </span>
        <ChevronDown className="size-4 text-muted-foreground group-open:rotate-180" aria-hidden="true" />
      </summary>
      <div className="mt-4 grid gap-5 border-t pt-4 text-sm sm:grid-cols-2">
        <div className="space-y-1.5"><h3 className="flex items-center gap-2 font-medium"><Database className="size-4" aria-hidden="true" />数据留在本机</h3><p className="text-muted-foreground">原资料只读，简报历史、求职记录与简历快照保存在应用数据目录。已投递的简历快照不会随原件修改。</p></div>
        <div className="space-y-1.5"><h3 className="font-medium">按次确认外发</h3><p className="text-muted-foreground">资料片段经当次确认后才发送，Chat 的历史消息也可能作为上下文发送。模型密钥由服务端保存，配置文件限当前系统用户读写，未加密。</p></div>
        <div className="space-y-1.5"><h3 className="font-medium">备份与恢复</h3><p className="text-muted-foreground">先停止服务，再备份整个应用数据目录，并按敏感文件保管。恢复时同时恢复数据库和简历快照，保留原目录供核对。</p></div>
        <div className="space-y-1.5"><h3 className="font-medium">站内提醒</h3><p className="text-muted-foreground">提醒使用本机时区，页面在前台时每分钟刷新。重新打开页面即可查看到期未处理事项。</p></div>
      </div>
    </details>
  );
}

export function SettingsPage({ preview = false, focusIntegrations = false, showCareerNav = true, onCareerNavChange, showActivityNav = true, onActivityNavChange }: {
  preview?: boolean;
  focusIntegrations?: boolean;
  showActivityNav?: boolean;
  onActivityNavChange?: (visible: boolean) => void;
  showCareerNav?: boolean;
  onCareerNavChange?: (visible: boolean) => void;
}) {
  const query = useLoad<Settings>(preview ? undefined : "/api/settings");
  const data = preview ? example : query.data;
  const integrations = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusIntegrations) return;
    const frame = requestAnimationFrame(() => {
      integrations.current?.focus({ preventScroll: true });
      integrations.current?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusIntegrations, !!data]);

  return (
    <div className="space-y-4">
      {preview && <Alert><AlertDescription>当前为示例配置，保存与连接测试已停用。<a className="work-link ml-2" href="/#/settings">进入本机设置</a></AlertDescription></Alert>}
      {query.error && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center justify-between gap-2"><span><Unplug className="mr-1 inline size-4" aria-hidden="true" />{query.error}</span><Button variant="outline" onClick={query.refresh}><RefreshCw aria-hidden="true" />重试</Button></AlertDescription></Alert>}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]">
        {data ? <ModelForm model={data.model} models={data.models} routing={data.routing} preview={preview} />
          : <div className="work-pane"><p role="status">{query.error ? "云模型配置暂不可用。" : "正在读取设置…"}</p></div>}
        <div className="min-w-0 space-y-4">
          <section className="work-pane space-y-3" aria-labelledby="navigation-settings-title">
            <h2 id="navigation-settings-title" className="text-base font-semibold">侧边栏与界面偏好</h2>
            <div className="flex items-start justify-between gap-3">
              <div>
                <label id="career-nav-label" htmlFor="career-nav-switch" className="text-sm font-medium">显示求职入口</label>
                <p id="career-nav-help" className="mt-1 text-xs text-muted-foreground">在当前浏览器显示求职管理和简历版本。</p>
              </div>
              <Switch id="career-nav-switch" className="mt-1" checked={showCareerNav} disabled={preview}
                onCheckedChange={onCareerNavChange} aria-labelledby="career-nav-label" aria-describedby="career-nav-help" />
            </div>
            <div className="flex items-start justify-between gap-3 border-t pt-3">
              <div><label htmlFor="activity-nav-switch" className="text-sm font-medium">显示实验室动态</label>
                <p className="mt-1 text-xs text-muted-foreground">在侧边栏显示变更与消息流。</p></div>
              <Switch id="activity-nav-switch" checked={showActivityNav} disabled={preview} onCheckedChange={onActivityNavChange} />
            </div>
          </section>
          <div ref={integrations} tabIndex={-1} className="scroll-mt-4"><PlatformsPage preview={preview} /></div>
          {data && <WorkspaceInfo workspace={data.workspace} preview={preview} />}
        </div>
      </div>
      {data && <DataAndPermissions />}
    </div>
  );
}
