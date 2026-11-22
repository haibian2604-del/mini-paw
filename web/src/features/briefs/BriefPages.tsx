import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ConfirmedSource } from "@/features/documents/SourcePicker";
import { briefMarkdown, type Brief } from "@/features/workspace/examples";

export function BriefList({ briefs }: { briefs: Brief[] }) {
  if (!briefs.length) return <p className="text-muted-foreground">暂无已完成的简报。</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow><TableHead>名称</TableHead><TableHead>状态</TableHead>
          <TableHead className="hidden sm:table-cell">时间</TableHead><TableHead>来源</TableHead></TableRow>
      </TableHeader>
      <TableBody>
        {briefs.map((brief) => (
          <TableRow key={brief.id}>
            <TableCell className="whitespace-normal wrap-anywhere">
              <a className="work-link" href={`#/briefs/${brief.id}`}>{brief.title}</a>
            </TableCell>
            <TableCell><span className="work-tag">示例</span></TableCell>
            <TableCell className="hidden sm:table-cell">
              <time dateTime={brief.date}>{new Date(brief.date).toLocaleDateString("zh-CN")}</time>
            </TableCell>
            <TableCell>{brief.sources.length} 份</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function BriefComposer({ sources, preview, onComplete }: {
  sources: ConfirmedSource[];
  preview: boolean;
  onComplete: (brief: Brief) => void;
}) {
  const [topic, setTopic] = useState("");
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearInterval(timer.current), []);

  function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || !topic.trim() || !sources.length || running) return;
    const brief = {
      id: crypto.randomUUID(),
      title: topic.trim(),
      date: new Date().toISOString(),
      sources: sources.map(({ source_id, name }) => ({ source_id, name })),
      markdown: `## 示例简报\n\n以下片段用于检查前端展示。\n\n${sources.map(
        ({ source_id, text }) => `${Array.from(text.trim()).slice(0, 160).join("")} [${source_id}]`,
      ).join("\n\n")}`,
    };
    setOutput("");
    setCancelled(false);
    setRunning(true);
    let end = 0;
    timer.current = window.setInterval(() => {
      end += Math.max(1, Math.ceil(brief.markdown.length / 8));
      setOutput(brief.markdown.slice(0, end));
      if (end >= brief.markdown.length) {
        window.clearInterval(timer.current);
        setRunning(false);
        onComplete(brief);
      }
    }, 250);
  }

  function cancel() {
    window.clearInterval(timer.current);
    setRunning(false);
    setOutput("");
    setCancelled(true);
  }

  return (
    <div className="work-grid">
      <form className="work-pane space-y-5" onSubmit={start}>
        <label className="grid gap-2 font-medium">
          简报主题
          <input className="rounded-lg border px-3 py-2.5 font-normal" value={topic}
            onChange={(event) => setTopic(event.target.value)} maxLength={200}
            placeholder="例如：个人工作站需求整理" required disabled={running} />
        </label>
        <div className="rounded-lg bg-accent px-4 py-3 text-sm text-accent-foreground">
          {preview ? "示例生成在浏览器内运行。" : "模型生成将在下一阶段接入。"}
        </div>
        <section className="space-y-3" aria-label="已确认片段">
          {sources.length ? sources.map(({ source_id, name, text }) => (
            <details key={source_id} className="rounded-lg border p-3" open>
              <summary className="cursor-pointer wrap-anywhere font-medium">{source_id} · {name}</summary>
              <p className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap wrap-anywhere text-sm text-muted-foreground">{text}</p>
            </details>
          )) : <a className="work-link" href="#/documents">前往资料页选择并确认片段</a>}
        </section>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={!preview || !topic.trim() || !sources.length || running}>开始生成</Button>
          {running && <Button type="button" variant="outline" onClick={cancel}>停止生成</Button>}
        </div>
      </form>
      <section className="work-pane space-y-4" aria-label="简报预览">
        <h2 className="pane-title">简报预览</h2>
        <p role="status" className="text-muted-foreground">
          {running ? "正在生成示例…" : cancelled ? "已停止，可重新发起。" : "等待生成。"}
        </p>
        {output && <p className="whitespace-pre-wrap wrap-anywhere">{output}</p>}
      </section>
    </div>
  );
}

export function BriefResult({ brief }: { brief: Brief }) {
  function download() {
    const url = URL.createObjectURL(new Blob([briefMarkdown(brief)], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${brief.id}.md`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="work-grid">
      <article className="work-pane space-y-4">
        <h2 className="pane-title">简报</h2>
        {brief.markdown.split("\n\n").map((paragraph, index) => (
          paragraph.startsWith("## ")
            ? <h3 className="font-semibold wrap-anywhere" key={index}>{paragraph.slice(3)}</h3>
            : <p className="whitespace-pre-wrap wrap-anywhere" key={index}>
                {paragraph.split(/(\[S[1-4]\])/).map((part, partIndex) => {
                  const id = part.slice(1, -1);
                  return brief.sources.some(({ source_id }) => part === `[${source_id}]`)
                    ? <button className="work-link" key={partIndex} type="button"
                        onClick={() => document.getElementById(`source-${id}`)?.focus()}>{part}</button>
                    : part;
                })}
              </p>
        ))}
      </article>
      <aside className="work-pane space-y-4">
        <h2 className="pane-title">来源索引</h2>
        <ul className="divide-y">
          {brief.sources.map(({ source_id, name }) => (
            <li id={`source-${source_id}`} tabIndex={-1} key={source_id}
              className="flex items-start gap-3 rounded py-3 wrap-anywhere focus:outline-2 focus:outline-ring">
              <span className="work-tag">{source_id}</span> {name}
            </li>
          ))}
        </ul>
        <Button onClick={download}>下载 Markdown</Button>
      </aside>
    </div>
  );
}
