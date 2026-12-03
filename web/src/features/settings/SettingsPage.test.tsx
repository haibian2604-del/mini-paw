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

test("model form inputs use the shared field language", () => {
  const html = renderToStaticMarkup(<SettingsPage preview />);
  expect(html.match(/class="[^"]*\bfield\b/g)?.length).toBeGreaterThanOrEqual(3);
});

test("layout columns are min-width-safe and collapse below xl", () => {
  const html = renderToStaticMarkup(<SettingsPage preview />);
  expect(html).toContain("xl:grid-cols-[minmax(0,2fr)_minmax(16rem,1fr)]");
  expect(html).toContain('class="work-pane min-w-0 space-y-5"');
});

test("settings inputs share the notes-page focus and 690px input rules", () => {
  const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../src/index.css"), "utf8");
  // 与 NotesPage 的审计同形：焦点规则必须带 .work-shell 前缀，特异性 (0,4,1) 才能压过全局 :focus 规则。
  // 三 surface 组：随记/设置/文档资料（briefs 详情随 notes-surface）。
  expect(css).toMatch(
    /\.work-shell :is\(\.notes-surface, \.settings-surface, \.documents-surface\) :is\(input:not\(\[type="checkbox"\], \[type="radio"\], \[type="range"\]\), textarea\):focus-visible[\s\S]{0,80}{[^}]*outline: 2px solid var\(--ring\)/,
  );
  expect(css).toMatch(/@media \(max-width: 690px\)[^{]*{[^}]*\.settings-surface :is\(input, textarea, \.field\)[^}]*font-size: 16px/);
  expect(css).toMatch(/@media \(forced-colors: active\)[^{]*{[^}]*\.work-shell :is\(\.notes-surface, \.settings-surface, \.documents-surface\)[^}]*Highlight/);
});

test("a successful save confirms with a status announcement", async () => {
  await act(async () => root.render(<SettingsPage />));
  await click("保存配置");
  const status = host.querySelector('p[role="status"]');
  expect(status?.textContent).toContain("配置已保存");
});

test("a failed save surfaces the error with role alert", async () => {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/settings") return Response.json(settings);
    if (url === "/api/settings/model") return Response.json({ error: { message: "密钥无效，保存被拒绝。" } }, { status: 400 });
    return Response.json({});
  });
  await act(async () => root.render(<SettingsPage />));
  await click("保存配置");
  expect(host.querySelector('p[role="alert"]')?.textContent).toContain("密钥无效，保存被拒绝。");
});

test("a failed backup is announced as an alert instead of a neutral status", async () => {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === "/api/settings") return Response.json(settings);
    if (url === "/api/settings/workspace/backup") return Response.json({ error: { message: "备份写入失败。" } }, { status: 500 });
    return Response.json({});
  });
  await act(async () => root.render(<SettingsPage />));
  await click("导出备份快照");
  await click("确认下载");
  expect(host.querySelector('p[role="alert"]')?.textContent).toContain("备份写入失败。");
});


test("failed model save keeps the edited model and reports the error", async () => {
  fetchMock.mockImplementation(async (request) => String(request) === "/api/settings/model"
    ? Response.json({ error: { message: "保存暂不可用" } }, { status: 503 })
    : Response.json(settings));
  await act(async () => root.render(<SettingsPage />));
  await input("model_id", "draft-model");
  await click("保存配置");
  expect(host.querySelector<HTMLInputElement>('[name="model_id"]')?.value).toBe("draft-model");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("保存暂不可用");
});
