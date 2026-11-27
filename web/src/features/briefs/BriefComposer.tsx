import { Sparkles, Square } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { SourcePickerModal } from "@/features/assistant/Controls";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import { briefMarkdown, type Brief } from "@/features/workspace/examples";
import { getBrief } from "./api";
import { useHashLeaveGuard } from "@/lib/useHashLeaveGuard";
import { readBriefEvents } from "./stream";

export function BriefComposer({ sources: initialSources, preview, onComplete, onRefresh }: {
  sources: ConfirmedSource[];
  preview: boolean;
  onComplete: (brief: Brief) => void;
  onRefresh: () => void;
}) {
  const [sources, setSources] = useState(initialSources);
  const [topic, setTopic] = useState("");
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState("");
  const [message, setMessage] = useState("等待生成。");
  const active = useRef<AbortController | null>(null);
  const completed = useRef(false);
  const allowLeave = useCallback(() => completed.current, []);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => {
    window.clearInterval(timer.current);
    active.current?.abort();
  }, []);

  useHashLeaveGuard(running, "简报仍在生成，离开会停止生成。确定离开吗？", allowLeave);

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!topic.trim() || !sources.length || running) return;
    completed.current = false;
    if (!preview) {
      void generate();
      return;
    }
    const brief: Brief = {
      id: crypto.randomUUID(),
      title: topic.trim(),
      date: new Date().toISOString(),
      sources: sources.map(({ source_id, name, text }) => ({ source_id, name, excerpt: Array.from(text).slice(0, 240).join("") })),
      example: true,
      markdown: `## 示例简报\n\n以下片段用于检查前端展示。\n\n${sources.map(
        ({ source_id, text }) => `${Array.from(text.trim()).slice(0, 160).join("")} [${source_id}]`,
      ).join("\n\n")}`,
    };
    brief.markdown = briefMarkdown(brief);
    setOutput("");
    setMessage("正在生成示例…");
    setRunning(true);
    let end = 0;
    timer.current = window.setInterval(() => {
      end += Math.max(1, Math.ceil(brief.markdown.length / 8));
      setOutput(brief.markdown.slice(0, end));
      if (end >= brief.markdown.length) {
        window.clearInterval(timer.current);
        setRunning(false);
        completed.current = true;
        onComplete(brief);
      }
    }, 250);
  }

  function cancel() {
    window.clearInterval(timer.current);
    setRunning(false);
    setOutput("");
    active.current?.abort();
    active.current = null;
    setMessage("已停止，可重新发起。");
    if (!preview) onRefresh();
  }

  async function generate() {
    const controller = new AbortController();
    active.current = controller;
    setOutput("");
    setRunning(true);
    setMessage("正在生成…");
    try {
      const response = await fetch("/api/briefs/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic, sources }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error?.message ?? "无法开始生成，请重试。");
      }
      if (!response.body) throw new Error("浏览器未收到生成内容，请重试。");
      for await (const event of readBriefEvents(response.body)) {
        if (active.current !== controller) return;
        if (event.type === "started") onRefresh();
        if (event.type === "delta") setOutput((previous) => previous + event.text);
        if (event.type === "error") throw new Error(event.message);
        if (event.type === "completed") {
          const result = await getBrief(event.id, controller.signal);
          if (active.current !== controller) return;
          setRunning(false);
          completed.current = true;
          onComplete(result);
        }
      }
    } catch (error) {
      if (active.current === controller && !controller.signal.aborted) {
        setMessage(error instanceof Error ? error.message : "生成失败，请重试。");
        onRefresh();
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setRunning(false);
      }
    }
  }

  return (
    <div className="space-y-4">
      {running && <p className="col-span-full text-sm text-muted-foreground">离开此页面会停止本次生成。</p>}
      <h2 className="pane-title">新建简报</h2>
      <form className="space-y-4" onSubmit={start}>
        <label className="grid gap-2 font-medium">
          简报主题
          <Input className="h-10 font-normal" value={topic}
            onChange={(event) => setTopic(event.target.value)} maxLength={200}
            placeholder="例如：个人工作站需求整理" required disabled={running} />
        </label>
        <div className="rounded-lg bg-accent px-4 py-3 text-sm text-accent-foreground">
          {preview ? "示例生成在浏览器内运行。" : "点击开始生成后，主题和已确认片段将发送给云模型。每份来源的前 240 字会随简报保存在本机，供日后核对。"}
        </div>
        <section className="space-y-3" aria-label="已确认片段">
          <div className="flex flex-wrap items-center gap-2">
            <SourcePickerModal sources={sources} preview={preview} disabled={running} onConfirm={setSources} />
            {!running && <a className="work-link text-sm" href="#/documents">打开文档资料</a>}
          </div>
          {sources.length ? sources.map(({ source_id, name, text }) => (
            <details key={source_id} className="rounded-lg border p-3" open>
              <summary className="cursor-pointer wrap-anywhere font-medium">{source_id} · {name}</summary>
              <p className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere text-sm text-muted-foreground">{text}</p>
            </details>
          )) : <p className="text-sm text-muted-foreground">选择资料并核对片段后，即可生成。</p>}
        </section>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={!topic.trim() || !sources.length || running}><Sparkles aria-hidden="true" />开始生成</Button>
          {running && <Button type="button" variant="outline" onClick={cancel}><Square aria-hidden="true" />停止生成</Button>}
        </div>
      </form>
      <section className="space-y-2 border-t pt-4" aria-label="简报预览">
        <h2 className="pane-title">简报预览</h2>
        <p role="status" className="text-muted-foreground">
          {message}
        </p>
        {output && <p className="whitespace-pre-wrap wrap-anywhere">{output}</p>}
      </section>
    </div>
  );
}
