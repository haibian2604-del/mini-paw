import { expect, test } from "vitest";
import { reasoningOptions } from "./reasoning";
import type { ModelSettings } from "@/features/settings/SettingsPage";

const base: ModelSettings = {
  model: { base_url: "https://api.example.com/v1", model_id: "示例模型", key_configured: true, supports_reasoning: false },
  models: [
    { id: "deepseek", base_url: "https://api.deepseek.com", model_id: "deepseek-flash", key_configured: true, supports_reasoning: true },
    { id: "glm", base_url: "https://open.bigmodel.cn/api/paas/v4", model_id: "glm-5.2", key_configured: true, supports_reasoning: false },
    { id: "legacy", base_url: "https://legacy.example.com/v1", model_id: "旧模型", key_configured: true, supports_reasoning: undefined as unknown as boolean },
  ],
  routing: { global_profile: "glm", assistant_profile: "global" },
};

test("a profile whose model supports reasoning offers all five efforts", () => {
  expect(reasoningOptions(base, "deepseek")).toEqual(["default", "off", "low", "high", "max"]);
});

test("flag false or missing degrades to default only, host whitelist no longer decides", () => {
  expect(reasoningOptions(base, "glm")).toEqual(["default"]);
  expect(reasoningOptions(base, "legacy")).toEqual(["default"]);
  expect(reasoningOptions({ ...base, model: { ...base.model, base_url: "https://api.deepseek.com", model_id: "deepseek-flash" } })).toEqual(["default"]);
});

test("assistant_profile=global follows the global profile and its flag", () => {
  expect(reasoningOptions(base)).toEqual(["default"]);
  expect(reasoningOptions({ ...base, routing: { global_profile: "deepseek", assistant_profile: "global" } })).toEqual(["default", "off", "low", "high", "max"]);
  expect(reasoningOptions({ ...base, routing: { global_profile: "deepseek", assistant_profile: "deepseek" } }, "deepseek")).toEqual(["default", "off", "low", "high", "max"]);
});
