import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select";

type ChoiceSelectProps = {
  items: { value: string; label: string; disabled?: boolean }[];
  name?: string;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  disabled?: boolean;
  required?: boolean;
  className?: string;
  "aria-label"?: string;
};

export function ChoiceSelect({ items, value, defaultValue = "", onValueChange, className, "aria-label": ariaLabel, ...props }: ChoiceSelectProps) {
  const [selected, setSelected] = useState(defaultValue);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = input.current?.form;
    if (!form || value !== undefined) return;
    function reset(event: Event) {
      // Match native form reset without notifying change handlers or overriding cancellation.
      queueMicrotask(() => { if (!event.defaultPrevented) setSelected(defaultValue); });
    }
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [defaultValue, value]);

  return (
    <Select<string> {...props} inputRef={input} items={items} value={value ?? selected}
      onValueChange={(next) => { setSelected(next ?? ""); onValueChange?.(next ?? ""); }}>
      <SelectTrigger aria-label={ariaLabel} className={cn("w-full min-w-0 max-w-full", className)}>
        <SelectValue className="min-w-0 truncate" />
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false} className="max-w-[calc(100vw-2rem)] p-1">
        {items.map((item) => <SelectItem key={item.value} value={item.value} disabled={item.disabled}>{item.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
