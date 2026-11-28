import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { SettingsPage } from "./SettingsPage";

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
