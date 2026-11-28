import { Popover } from "@base-ui/react/popover";
import { Slider } from "@base-ui/react/slider";
import { RotateCcw, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ModelSettings } from "@/features/settings/SettingsPage";

export type ReasoningEffort = "default" | "off" | "low" | "high" | "max";
export const reasoningLabels: Record<ReasoningEffort, string> = {
  default: "模型默认", off: "关闭思考", low: "轻度", high: "增强", max: "深度",
};

export function assistantModel(settings?: ModelSettings, profile = "default") {
  const routing = settings?.routing;
  const id = profile !== "default" ? profile
    : routing?.assistant_profile && routing.assistant_profile !== "global" ? routing.assistant_profile
    : routing?.global_profile ?? "default";
  return id === "default" ? settings?.model : settings?.models.find((item) => item.id === id);
}

export function reasoningOptions(settings?: ModelSettings, profile = "default"): ReasoningEffort[] {
  const model = assistantModel(settings, profile);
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

export function guessReasoningSupport(base_url: string, model_id: string): boolean {
  let host: string;
  try { host = new URL(base_url).hostname; } catch { return false; }
  const name = model_id.toLowerCase();
  if (host === "api.deepseek.com" && ["deepseek-flash", "deepseek-v4-pro"].includes(name)) return true;
  if (host === "open.bigmodel.cn" && (["glm-5.3", "glm-5.3-flash", "glm-5.3-flashx"].includes(name) || name === "glm-5.2")) return true;
  return false;
}

export function ReasoningSelect({ settings, profile, value, onChange, disabled }: {
  settings?: ModelSettings; profile: string; value: ReasoningEffort;
  onChange: (value: ReasoningEffort) => void; disabled?: boolean;
}) {
  const options = reasoningOptions(settings, profile);
  const selected = options.includes(value) ? value : "default";
  const index = options.indexOf(selected);
  const modelName = assistantModel(settings, profile)?.model_id;

  return <Popover.Root>
    <Popover.Trigger render={<Button type="button" variant="ghost" size="sm"
      className="h-7 rounded-full bg-[#F4F1EA] px-3 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-primary"
      disabled={disabled} data-active={selected !== "default" || undefined} aria-label="思考程度" />}>
      <Zap className="size-3.5" />{selected === "default" ? "思考：默认" : selected === "max" ? "深度思考" : selected === "off" ? "思考：关闭" : `思考：${reasoningLabels[selected]}`}
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Positioner side="top" align="end" sideOffset={10} className="z-50 outline-none">
        <Popover.Popup className="w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-[#E8E4DC] bg-[#FAF9F6] p-4 text-sm text-foreground shadow-lg outline-none">
          <div className="relative flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 text-center">
              <Popover.Title className="font-semibold text-primary">{reasoningLabels[selected]}</Popover.Title>
              <Popover.Description className="mt-1 truncate text-xs text-muted-foreground">{modelName || "按模型默认配置"}</Popover.Description>
            </div>
            <Button type="button" size="icon-sm" variant="ghost" className="absolute right-0 top-0" aria-label="恢复模型默认"
              disabled={disabled || selected === "default"} onClick={() => onChange("default")}><RotateCcw className="size-4" /></Button>
          </div>
          {options.length > 1 ? <>
            <Slider.Root aria-label="思考强度" min={0} max={options.length - 1} step={1} value={index}
              onValueChange={(next) => onChange(options[next])} disabled={disabled} className="mt-4">
              <Slider.Control className="relative flex h-8 w-full cursor-pointer touch-none items-center">
                <Slider.Track className="relative h-2 w-full rounded-full bg-[#E8E4DC]">
                  <Slider.Indicator className="rounded-full bg-primary/40" />
                  <Slider.Thumb aria-label="思考强度" getAriaValueText={(_, position) => reasoningLabels[options[position]]}
                    className="size-5 rounded-full border border-[#E8E4DC] bg-white shadow-sm outline-none focus-within:ring-2 focus-within:ring-primary" />
                </Slider.Track>
              </Slider.Control>
            </Slider.Root>
            <div className="mt-1 flex justify-between gap-1">
              {options.map((option) => <button type="button" key={option} disabled={disabled}
                className={`rounded px-1 py-1 text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-primary ${option === selected ? "font-semibold text-primary" : "text-muted-foreground hover:text-foreground"}`}
                aria-pressed={option === selected} onClick={() => onChange(option)}>
                {option === "default" ? "默认" : option === "off" ? "关闭" : reasoningLabels[option]}
              </button>)}
            </div>
          </> : <p className="mt-3 text-xs leading-relaxed text-muted-foreground">当前模型使用默认思考设置，暂未适配程度调节。</p>}
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
