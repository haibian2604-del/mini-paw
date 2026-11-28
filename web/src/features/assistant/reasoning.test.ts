import { expect, test } from "vitest";
import { reasoningOptions } from "./reasoning";
import type { ModelSettings } from "@/features/settings/SettingsPage";

test("default routing and model switching constrain the thinking options", () => {
  const settings: ModelSettings = {
    model: { base_url: "https://open.bigmodel.cn/api/paas/v4", model_id: "glm-5.3", key_configured: true, supports_reasoning: false },
    models: [{ id: "deepseek", base_url: "https://api.deepseek.com", model_id: "deepseek-flash", key_configured: true, supports_reasoning: false }],
    routing: { global_profile: "deepseek", assistant_profile: "global" },
  };
  expect(reasoningOptions(settings)).toEqual(["default", "off", "low", "high", "max"]);
  expect(reasoningOptions({ ...settings, routing: undefined })).not.toContain("off");
  expect(reasoningOptions({ ...settings, model: { ...settings.model, model_id: "unknown" }, routing: undefined })).toEqual(["default"]);
});
