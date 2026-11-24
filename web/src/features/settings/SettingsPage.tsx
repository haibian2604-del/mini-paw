import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Database, FolderOpen, KeyRound, RefreshCw, Save, ShieldCheck, Unplug, Zap } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api, useLoad } from "@/features/careers/api";

type ModelConfig = { base_url: string; model_id: string; key_configured: boolean };
export type SavedChatModel = ModelConfig & { id: string };
export type ModelSettings = { model: ModelConfig; models: SavedChatModel[] };
type Settings = ModelSettings & { workspace: { source_dir: string; data_dir: string } };

const emptyModel = { base_url: "", model_id: "", key_configured: false };
const example: Settings = {
  model: { base_url: "https://api.example.com/v1", model_id: "示例模型", key_configured: false },
  models: [],
  workspace: { source_dir: "示例材料目录", data_dir: "示例应用数据目录" },
};

function modelDraft(model: ModelConfig) {
  return { base_url: model.base_url, model_id: model.model_id, api_key: "" };
}

function ModelForm({ model: initial, models: initialModels, preview }: ModelSettings & { preview: boolean }) {
  const [defaultModel, setDefaultModel] = useState(initial);
  const [models, setModels] = useState(initialModels ?? []);
  const [profileId, setProfileId] = useState("default");
  const model = profileId === "default" ? defaultModel : models.find(({ id }) => id === profileId) ?? emptyModel;
  const [draft, setDraft] = useState(() => modelDraft(initial));
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [busy, setBusy] = useState<"save" | "test" | "list" | "import" | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();
  const [tested, setTested] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => () => controller.current?.abort(), []);

  function edit(field: keyof typeof draft, value: string) {
    setDraft((previous) => ({ ...previous, [field]: value }));
    if (field !== "model_id") {
      setAvailableModels([]);
      setSelectedModels([]);
    }
    setNotice(undefined);
    setTested(false);
  }

  function selectProfile(id: string) {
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
        const result = await api<{ message: string }>(`/api/settings/model/test${query}`, "POST", draft, request.signal);
        if (request.signal.aborted) return;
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
    <section className="work-pane min-w-0 space-y-5">
      <div className="pane-heading">
        <h2 className="pane-title flex items-center gap-2"><KeyRound className="size-5" aria-hidden="true" />云模型</h2>
        <span className="work-tag">{preview ? "示例配置" : model.key_configured ? "密钥已配置" : "待配置密钥"}</span>
      </div>
      <p className="text-sm text-muted-foreground">简报与简历建议使用默认模型。其他已保存的 OpenAI 兼容模型可在 Chat 中选择。</p>
      <div className="flex flex-wrap items-center gap-2">
        <ChoiceSelect aria-label="编辑的模型配置" className="w-full min-w-0 flex-1"
          value={profileId} onValueChange={selectProfile} disabled={preview || busy !== null}
          items={[
            { value: "default", label: defaultModel.model_id ? `默认 · ${defaultModel.model_id}` : "默认模型" },
            ...models.map(({ id, model_id, base_url }) => ({ value: id, label: `${model_id} · ${new URL(base_url).host}` })),
            ...(profileId === "new" ? [{ value: "new", label: "新增模型" }] : []),
          ]} />
        <Button type="button" variant="outline" disabled={preview || busy !== null || profileId === "new"}
          onClick={() => selectProfile("new")}>新增模型</Button>
      </div>
      <form ref={form} onSubmit={save}>
        <fieldset className="min-w-0 space-y-4" disabled={preview || busy !== null}>
          <label className="grid min-w-0 gap-1.5 text-sm font-medium">API 基础地址
            <Input type="url" name="base_url" value={draft.base_url} onChange={(event) => edit("base_url", event.target.value)} required maxLength={2000} placeholder="https://api.example.com/v1" aria-describedby="model-url-help" />
          </label>
          <p id="model-url-help" className="text-xs text-muted-foreground">填写基础地址，无需附加 /chat/completions。云服务使用 HTTPS，本机回环地址支持 HTTP。</p>
          <label className="grid gap-1.5 text-sm font-medium">API Key
            <Input type="password" name="api_key" value={draft.api_key} onChange={(event) => edit("api_key", event.target.value)} required={!model.key_configured} maxLength={4096} autoComplete="off" spellCheck={false} placeholder={model.key_configured ? "留空保留已配置的密钥" : "输入此服务的 API Key"} aria-describedby="model-key-help" />
          </label>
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
            <Input id="settings-model-id" name="model_id" value={draft.model_id} onChange={(event) => edit("model_id", event.target.value)}
              required maxLength={200} placeholder="选择或手动填写模型标识" />
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button type="submit"><Save aria-hidden="true" />{busy === "save" ? "保存中…" : "保存配置"}</Button>
            <Button type="button" variant="outline" onClick={() => void run("test")}>
              {tested ? <Check aria-hidden="true" /> : <Zap aria-hidden="true" />}{busy === "test" ? "测试中…" : "测试连接"}
            </Button>
          </div>
        </fieldset>
      </form>
      <p className="text-xs text-muted-foreground">测试会使用当前填写的配置发送一条固定示例文字，可能产生少量模型用量；不会发送你的材料，也不会保存配置。</p>
      {notice && <p role={notice.ok ? "status" : "alert"} className={notice.ok ? "text-sm" : "text-sm text-destructive"}>{notice.text}</p>}
    </section>
  );
}

function SettingsContent({ data, preview }: { data: Settings; preview: boolean }) {
  return (
    <div className="space-y-4">
      {preview && <Alert><AlertDescription>当前为示例配置，保存与连接测试已停用。<a className="work-link ml-2" href="/#/settings">进入本机设置</a></AlertDescription></Alert>}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <ModelForm model={data.model} models={data.models} preview={preview} />
        <section className="work-pane min-w-0 space-y-5">
          <h2 className="pane-title flex items-center gap-2"><FolderOpen className="size-5" aria-hidden="true" />本地工作区</h2>
          <dl className="space-y-4 text-sm">
            <div className="space-y-1"><dt className="text-muted-foreground">材料目录 · 只读访问</dt><dd className="wrap-anywhere rounded-lg bg-muted p-3 font-mono text-xs">{data.workspace.source_dir}</dd></div>
            <div className="space-y-1"><dt className="text-muted-foreground">应用数据目录</dt><dd className="wrap-anywhere rounded-lg bg-muted p-3 font-mono text-xs">{data.workspace.data_dir}</dd></div>
            <div className="flex flex-wrap justify-between gap-2"><dt className="text-muted-foreground">本机时区</dt><dd>{Intl.DateTimeFormat().resolvedOptions().timeZone}</dd></div>
          </dl>
          <p className="text-xs text-muted-foreground">目录由服务启动配置指定，当前页面仅供查看。更换数据目录前，请先备份现有记录与简历快照。</p>
          <a className={buttonVariants({ variant: "outline" })} href="#/documents"><FolderOpen aria-hidden="true" />管理文档资料</a>
        </section>
      </div>
      <section className="work-pane space-y-5">
        <h2 className="pane-title flex items-center gap-2"><ShieldCheck className="size-5" aria-hidden="true" />数据与权限</h2>
        <div className="grid gap-6 text-sm sm:grid-cols-2">
          <div className="space-y-2"><h3 className="flex items-center gap-2 font-medium"><Database className="size-4" aria-hidden="true" />数据留在本机</h3><p className="text-muted-foreground">原资料只读，简报历史、求职记录与简历快照保存在应用数据目录。已投递的简历快照不会随原件修改。</p></div>
          <div className="space-y-2"><h3 className="flex items-center gap-2 font-medium"><ShieldCheck className="size-4" aria-hidden="true" />按次确认外发</h3><p className="text-muted-foreground">AI 生成只发送当次确认的片段。密钥由服务端保存，页面保存的配置文件仅当前系统用户可读写，但未加密；备份时请按敏感文件保管。</p></div>
          <div className="space-y-2"><h3 className="font-medium">备份与恢复</h3><p className="text-muted-foreground">先停止服务，再复制整个应用数据目录，包含数据库、resumes 简历快照和模型配置文件。恢复时同时恢复数据库与快照，保留原目录供核对。</p></div>
          <div className="space-y-2"><h3 className="font-medium">站内提醒</h3><p className="text-muted-foreground">提醒使用本机时区，页面在前台时每分钟刷新。关闭页面后不会弹出系统通知，重新打开即可查看到期未处理事项。</p></div>
        </div>
        <p className="border-t pt-4 text-xs text-muted-foreground">当前功能范围：v0.1 资料与简报 · v0.2 求职管理与站内提醒</p>
      </section>
    </div>
  );
}

function RuntimeSettings() {
  const query = useLoad<Settings>("/api/settings");
  return <>
    {query.error && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center justify-between gap-2"><span><Unplug className="mr-1 inline size-4" aria-hidden="true" />{query.error}</span><Button variant="outline" onClick={query.refresh}><RefreshCw aria-hidden="true" />重试</Button></AlertDescription></Alert>}
    {!query.data && !query.error && <p role="status">正在读取设置…</p>}
    {query.data && <SettingsContent data={query.data} preview={false} />}
  </>;
}

export function SettingsPage({ preview = false, showCareerNav = true, onCareerNavChange }: {
  preview?: boolean;
  showCareerNav?: boolean;
  onCareerNavChange?: (visible: boolean) => void;
}) {
  return (
    <div className="space-y-4">
      <section className="work-pane space-y-3" aria-labelledby="navigation-settings-title">
        <h2 id="navigation-settings-title" className="pane-title">侧栏显示</h2>
        <div className="flex items-center justify-between gap-4">
          <div>
            <label id="career-nav-label" htmlFor="career-nav-switch" className="font-medium">显示求职入口</label>
            <p id="career-nav-help" className="text-sm text-muted-foreground">控制侧栏中的「求职管理」和「简历版本」，偏好保存在当前浏览器。</p>
          </div>
          <Switch id="career-nav-switch" checked={showCareerNav} disabled={preview}
            onCheckedChange={onCareerNavChange} aria-labelledby="career-nav-label" aria-describedby="career-nav-help" />
        </div>
      </section>
      {preview ? <SettingsContent data={example} preview /> : <RuntimeSettings />}
    </div>
  );
}
