import { ChoiceSelect } from "@/components/ui/choice-select";
import type { ModelSettings } from "@/features/settings/SettingsPage";

export type ReasoningEffort = "default" | "off" | "low" | "high" | "max";
export const reasoningLabels: Record<ReasoningEffort, string> = {
  default: "模型默认", off: "关闭思考", low: "轻度", high: "增强", max: "深度",
};

export function reasoningOptions(settings?: ModelSettings, profile = "default"): ReasoningEffort[] {
  const routing = settings?.routing;
  const id = profile !== "default" ? profile
    : routing?.assistant_profile && routing.assistant_profile !== "global" ? routing.assistant_profile
    : routing?.global_profile ?? "default";
  const model = id === "default" ? settings?.model : settings?.models.find((item) => item.id === id);
  if (!model) return ["default"];
  let host: string;
  try { host = new URL(model.base_url).hostname; } catch { return ["default"]; }
  const name = model.model_id.toLowerCase();
  if (host === "api.deepseek.com" && ["deepseek-flash", "deepseek-v4-pro"].includes(name)) return ["default", "off", "low", "high", "max"];
  if (host === "open.bigmodel.cn") {
    if (["glm-5.3", "glm-5.3-flash", "glm-5.3-flashx"].includes(name)) return ["default", "low", "high", "max"];
    if (name === "glm-5.2") return ["default", "off", "high", "max"];
  }
  return ["default"];
}

export function ReasoningSelect({ settings, profile, value, onChange, disabled }: {
  settings?: ModelSettings; profile: string; value: ReasoningEffort;
  onChange: (value: ReasoningEffort) => void; disabled?: boolean;
}) {
  const options = reasoningOptions(settings, profile);
  return <div className="flex items-center gap-2 text-xs text-muted-foreground">
    <span>思考程度</span>
    <ChoiceSelect aria-label="思考程度" className="w-28" value={options.includes(value) ? value : "default"}
      disabled={disabled || options.length === 1}
      items={options.map((value) => ({ value, label: reasoningLabels[value] }))}
      onValueChange={(value) => onChange(value as ReasoningEffort)} />
    {options.length === 1 && <span className="sr-only">该模型的思考参数尚未适配，使用服务默认设置。</span>}
  </div>;
}
