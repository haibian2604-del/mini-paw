// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import path from "node:path";
// 经 fileURLToPath 定位 index.css：Vite 会改写 new URL(静态串, import.meta.url) 的资源解析。
import { fileURLToPath } from "node:url";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SettingsPage, type Settings } from "./SettingsPage";

const settings: Settings = {
  model: { base_url: "https://api.example.com/v1", model_id: "示例模型", key_configured: true, supports_reasoning: false },
  models: [{ id: "deepseek", base_url: "https://api.deepseek.com", model_id: "deepseek-chat", key_configured: true, supports_reasoning: false }],
  routing: { global_profile: "default", assistant_profile: "global" },
  workspace: { source_dir: "材料目录", data_dir: "应用数据目录" },
};

let host: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(async (input, init) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url === "/api/settings") return Response.json(settings);
    if (url === "/api/settings/model") return Response.json({ ...settings, model: { ...body, key_configured: true } });
    if (url === "/api/settings/models") return Response.json({ id: "created", ...body });
    if (url === "/api/settings/models/deepseek") return Response.json({ id: "deepseek", ...body });
    return Response.json({});
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function button(label: string) {
  const found = [...host.querySelectorAll("button")].find((element) => element.textContent?.includes(label));
  if (!found) throw new Error(`找不到按钮 ${label}`);
  return found;
}
const reasoningSwitch = () => host.querySelector<HTMLElement>("form [role=\"switch\"]");

async function click(label: string) {
  await act(async () => button(label).click());
}
async function toggle() {
  // Base UI 的 span 根节点转发点击到隐藏 checkbox；happy-dom 无法合成该转发，直接点击同一目标
  await act(async () => host.querySelector<HTMLInputElement>("form input[type=\"checkbox\"]")!.click());
}
async function input(name: string, value: string) {
  const field = host.querySelector<HTMLInputElement>(`[name="${name}"]`);
  if (!field) throw new Error(`找不到输入框 ${name}`);
  await act(async () => {
    // 用原型上的原生 setter 绕过 React 的 value tracker，否则 onChange 不会触发
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function payload(url: string, method: string) {
  const call = fetchMock.mock.calls.find(([requested, init]) => requested === url && init?.method === method);
  if (!call) throw new Error(`未捕获 ${method} ${url}`);
  return JSON.parse(String(call[1]!.body));
}

test("preview settings are visibly disabled and never read real configuration", () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    const html = renderToStaticMarkup(<SettingsPage preview />);
    expect(html).toContain("示例配置");
    expect(html).toContain('type="password"');
    expect(html).toContain('disabled=""');
    expect(html).toContain("保存配置");
    expect(html).toContain("测试连接");
    expect(html).toContain("备份");
    expect(fetch).not.toHaveBeenCalled();
  } finally { fetch.mockRestore(); }
});

test("service presets only offer OpenAI-compatible endpoints", () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    const html = renderToStaticMarkup(<SettingsPage preview />);
    expect(html.match(/Anthropic/g)).toBeNull();
    expect(html).not.toContain("https://api.deepseek.com/anthropic");
    expect(fetch).not.toHaveBeenCalled();
  } finally { fetch.mockRestore(); }
});

test("the reasoning support toggle renders with label and help text", () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    const html = renderToStaticMarkup(<SettingsPage preview />);
    expect(html).toContain("支持思考模式");
    expect(html).toContain("开启后可在 Chat 与任务中选择思考程度");
    expect(fetch).not.toHaveBeenCalled();
  } finally { fetch.mockRestore(); }
});

test("a known reasoning combo prefills the toggle and a manual override survives save", async () => {
  await act(async () => root.render(<SettingsPage />));
  await click("deepseek-chat");
  expect(reasoningSwitch()?.getAttribute("aria-checked")).toBe("false");
  await input("model_id", "deepseek-flash");
  expect(reasoningSwitch()?.getAttribute("aria-checked")).toBe("true");
  await toggle();
  expect(reasoningSwitch()?.getAttribute("aria-checked")).toBe("false");
  await click("保存配置");
  expect(payload("/api/settings/models/deepseek", "PUT")).toEqual(expect.objectContaining({ supports_reasoning: false }));
});

test("unknown combos keep the toggle off across the default and new-model save branches", async () => {
  await act(async () => root.render(<SettingsPage />));
  await input("base_url", "https://api.example.com/v1");
  await input("model_id", "unknown-model");
  expect(reasoningSwitch()?.getAttribute("aria-checked")).toBe("false");
  await click("保存配置");
  expect(payload("/api/settings/model", "PUT")).toEqual(expect.objectContaining({ supports_reasoning: false }));
  await click("新增模型");
  await input("api_key", "sk-test");
  await input("base_url", "https://api.unknown.dev/v1");
  await input("model_id", "mystery");
  await click("保存配置");
  expect(payload("/api/settings/models", "POST")).toEqual(expect.objectContaining({ supports_reasoning: false }));
});

test("navigation display switches are removed from the settings page", () => {
  const html = renderToStaticMarkup(<SettingsPage preview />);
  expect(html).not.toContain("career-nav-switch");
  expect(html).not.toContain("activity-nav-switch");
  expect(html).not.toContain("侧边栏与界面偏好");
});

test("the cloud model view is the default section and switching keeps the unsaved draft", async () => {
  await act(async () => root.render(<SettingsPage />));
  const view = (id: string) => host.querySelector<HTMLElement>(`[data-settings-view="${id}"]`)!;
  expect(view("models").hidden).toBe(false);
  expect(view("routing").hidden).toBe(true);
  expect(view("workspace").hidden).toBe(true);
  expect(view("data").hidden).toBe(true);
  await input("base_url", "https://api.draft.test/v1");
  await click("本地工作区");
  expect(view("models").hidden).toBe(true);
  expect(view("workspace").hidden).toBe(false);
  expect(view("workspace").textContent).toContain(Intl.DateTimeFormat().resolvedOptions().timeZone);
  await click("模型与接口");
  expect(view("models").hidden).toBe(false);
  expect(host.querySelector<HTMLInputElement>('[name="base_url"]')!.value).toBe("https://api.draft.test/v1");
  await input("model_id", "draft-model");
  await click("保存配置");
  expect(payload("/api/settings/model", "PUT"))
    .toEqual(expect.objectContaining({ base_url: "https://api.draft.test/v1", model_id: "draft-model" }));
});

test("the form order is preset/name, address, key, model id, then reasoning and actions in the footer", () => {
  const html = renderToStaticMarkup(<SettingsPage preview />);
  const order = ["服务预设", "配置名称", "API 地址", "API Key", "模型 ID", "获取模型列表", "支持思考模式", "测试连接", "保存配置"];
  const positions = order.map((label) => html.indexOf(label));
  for (const [index, position] of positions.entries()) {
    expect(position, `找不到「${order[index]}」`).toBeGreaterThan(-1);
  }
  expect(positions, `表单顺序不符合 ${order.join(" → ")}`).toEqual([...positions].sort((a, b) => a - b));
});

test("distinguishes a configured key from an actual successful connection", async () => {
  await act(async () => root.render(<SettingsPage />));
  const header = () => host.querySelector('[aria-labelledby="model-settings-title"] > header')!.textContent ?? "";
  expect(header()).toContain("密钥已配置");
  expect(header()).not.toContain("测试已连接");
  await click("测试连接");
  expect(header()).toContain("密钥已配置");
  expect(header()).toContain("测试已连接");
});

test("backup requires confirmation and downloads from the backup endpoint with the real timezone shown", async () => {
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = vi.fn(() => "blob:mock");
  URL.revokeObjectURL = vi.fn();
  try {
    await act(async () => root.render(<SettingsPage />));
    await click("本地工作区");
    const pane = () => host.querySelector('[data-settings-view="workspace"]')!.textContent ?? "";
    expect(pane()).toContain(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/settings/workspace/backup")).toHaveLength(0);
    await click("导出备份快照");
    expect(pane()).toContain("确认下载");
    const callsBefore = fetchMock.mock.calls.length;
    await click("确认下载");
    expect(fetchMock.mock.calls.slice(callsBefore).some(([url, init]) => url === "/api/settings/workspace/backup" && init?.method === "POST")).toBe(true);
    expect(pane()).toContain("备份快照已下载");
  } finally {
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
  }
});

test("the privacy rule renders as a fixed read-only switch that cannot be turned off", () => {
  const html = renderToStaticMarkup(<SettingsPage preview />);
  expect(html).toContain("按次确认外发");
  expect(html).toContain("固定规则");
  expect(html).toContain("不可关闭");
  expect(html).toContain('data-disabled=""');
});

const flush = () => act(async () => {
  // 让 React 调度器（宏任务）和刷新链路（GET /api/settings → 路由同步）跑完。
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
});
const routingPane = () => host.querySelector<HTMLElement>('[data-settings-view="routing"]')!;
// Select 选项挂在 portal 里，点开触发器后才能从 DOM 读到 profiles 列表。
async function openRoutingOptions(label: string) {
  const trigger = routingPane().querySelector<HTMLElement>(`button[aria-label="${label}"]`);
  if (!trigger) throw new Error(`找不到下拉 ${label}`);
  await act(async () => trigger.click());
}

test("a newly saved model appears in the scenario routing card without a page reload", async () => {
  await act(async () => root.render(<SettingsPage />));
  await click("新增模型");
  await input("api_key", "sk-test");
  await input("base_url", "https://api.example.com/v1");
  await input("model_id", "brand-new");
  await click("保存配置");
  expect(payload("/api/settings/models", "POST")).toEqual(expect.objectContaining({ model_id: "brand-new" }));
  await click("场景默认分配");
  await openRoutingOptions("全局默认模型");
  expect(document.body.textContent).toContain("brand-new");
  expect(document.body.textContent).toContain("deepseek-chat");
});

test("deleting a model removes it from routing options and adopts the server-side routing reset", async () => {
  let serverRouting = { global_profile: "default", assistant_profile: "deepseek" };
  let releaseDelete: (() => void) | null = null;
  fetchMock.mockReset().mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/settings") return Response.json({ ...settings, routing: serverRouting });
    if (url === "/api/settings/models/deepseek" && init?.method === "DELETE") {
      serverRouting = { global_profile: "default", assistant_profile: "global" };
      return new Promise<Response>((resolve) => { releaseDelete = () => resolve(Response.json({})); });
    }
    return Response.json({});
  });
  await act(async () => root.render(<SettingsPage />));
  await click("场景默认分配");
  expect(routingPane().textContent).toContain("deepseek-chat");
  await click("模型与接口");
  await click("deepseek-chat");
  await click("删除此模型");
  await click("确认删除");
  // 删除请求进行中：确认按钮显示删除中，保存按钮不得误显「保存中」。
  expect(button("保存配置").textContent).toBe("保存配置");
  expect(button("删除中…")).toBeTruthy();
  releaseDelete!();
  await flush();
  expect(routingPane().textContent).toContain("跟随全局默认");
  await openRoutingOptions("AI 助手默认模型");
  expect(document.body.textContent).toContain("跟随全局默认");
  expect(document.body.textContent).not.toContain("deepseek-chat");
});

// 合并保留：子页焦点与 690px 输入字号规则来自 main 的审计修复，设置页仍在 settings-surface 下。
test("settings inputs share the notes-page focus and 690px input rules", () => {
  const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/index.css"), "utf8");
  expect(css).toMatch(
    /\.work-shell :is\(\.notes-surface, \.settings-surface, \.documents-surface\) :is\(input:not\(\[type="checkbox"\], \[type="radio"\], \[type="range"\]\), textarea\):focus-visible[\s\S]{0,80}{[^}]*outline: 2px solid var\(--ring\)/,
  );
  expect(css).toMatch(/@media \(max-width: 690px\)[^{]*{[^}]*\.settings-surface :is\(input, textarea, \.field\)[^}]*font-size: 16px/);
  expect(css).toMatch(/@media \(forced-colors: active\)[^{]*{[^}]*\.work-shell :is\(\.notes-surface, \.settings-surface, \.documents-surface\)[^}]*Highlight/);
});
