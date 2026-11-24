import { ArrowLeft, Check, X } from "lucide-react";
import { Textarea } from "@/components/ui/textarea";
import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter,
  DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export type ConfirmedSource = { source_id: string; name: string; text: string };
type Source = { name: string; format: "pdf" | "md" };
type ExampleSource = Source & { text: string };
type SourceExcerpt = ConfirmedSource & { truncated: boolean };
type LoadState<T> = { status: "loading" } | { status: "ready"; items: T[] }
  | { status: "failed"; message: string };

async function getItems<T>(url: string, options: RequestInit, fallback: string): Promise<T[]> {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data?.items)) {
    throw new Error(data?.error?.message ?? fallback);
  }
  return data.items;
}

function SourcePreview({ names, examples, onConfirm }: {
  names: string[];
  examples?: readonly ExampleSource[];
  onConfirm: (sources: ConfirmedSource[]) => void;
}) {
  const [result, setResult] = useState<LoadState<SourceExcerpt>>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    const fallback = "无法预览资料，请重试。";
    const load = examples
      ? Promise.resolve(names.map((name, index) => {
          const text = examples.find((item) => item.name === name)?.text ?? "";
          const characters = Array.from(text);
          return { name, source_id: `S${index + 1}`, text: characters.slice(0, 4000).join(""), truncated: characters.length > 4000 };
        }))
      : getItems<SourceExcerpt>("/api/sources/preview", {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ names }),
        }, fallback);
    void load.then(
      (items) => { if (!controller.signal.aborted) setResult({ status: "ready", items }); },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setResult({ status: "failed", message: error instanceof Error ? error.message : fallback });
        }
      },
    );
    return () => controller.abort();
  }, [examples, names]);

  function edit(sourceId: string, text: string) {
    setResult((current) => current.status === "ready"
      ? { status: "ready", items: current.items.map((item) =>
          item.source_id === sourceId ? { ...item, text } : item) }
      : current);
  }

  function remove(sourceId: string) {
    setResult((current) => current.status === "ready"
      ? { status: "ready", items: current.items.filter((item) => item.source_id !== sourceId) }
      : current);
  }

  const items = result.status === "ready" ? result.items : [];
  const canConfirm = items.length > 0 && items.every(
    ({ text }) => text.trim() !== "" && Array.from(text).length <= 4000,
  );

  return (
    <>
      <DialogHeader>
        <DialogTitle>确认资料片段</DialogTitle>
        <DialogDescription>后续生成时将使用这里确认的文字。你可以编辑或移除任意片段。</DialogDescription>
      </DialogHeader>
      <div className="max-h-[55dvh] space-y-4 overflow-y-auto p-1">
        {result.status === "loading" && <p role="status">正在提取片段…</p>}
        {result.status === "failed" && (
          <Alert variant="destructive"><AlertDescription>{result.message}</AlertDescription></Alert>
        )}
        {result.status === "ready" && items.length === 0 && <p>本次没有保留片段。</p>}
        {items.map(({ source_id, name, text, truncated }) => {
          const length = Array.from(text).length;
          return (
            <div className="space-y-2 rounded-lg border p-3" key={source_id}>
              <div className="flex items-start justify-between gap-3">
                <label className="min-w-0 break-all font-medium" htmlFor={source_id}>
                  {source_id} · {name}
                </label>
                <Button variant="ghost" size="sm" onClick={() => remove(source_id)}
                  aria-label={`移除 ${name}`}><X aria-hidden="true" />移除</Button>
              </div>
              <Textarea
                id={source_id}
                className="min-h-24 resize-y"
                value={text}
                aria-describedby={`${source_id}-length`}
                aria-invalid={length > 4000}
                onChange={(event) => edit(source_id, event.target.value)}
              />
              <p id={`${source_id}-length`} className={length > 4000 ? "text-destructive" : "text-muted-foreground"}>
                {length} / 4,000 字符{truncated && " · 原文预览已截取"}
              </p>
            </div>
          );
        })}
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}><ArrowLeft aria-hidden="true" />返回</DialogClose>
        <Button disabled={!canConfirm} onClick={() => {
          onConfirm(items.map(({ source_id, name, text }) => ({ source_id, name, text })));
        }}><Check aria-hidden="true" />确认片段</Button>
      </DialogFooter>
    </>
  );
}

export function SourcePicker({ examples, initialSelected = [], onConfirm }: {
  examples?: readonly ExampleSource[];
  initialSelected?: string[];
  onConfirm: (sources: ConfirmedSource[]) => void;
}) {
  const [list, setList] = useState<LoadState<Source>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState(initialSelected);
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const fallback = "无法读取资料列表，请重试。";
    const load = examples
      ? Promise.resolve(examples.map(({ name, format }) => ({ name, format })))
      : getItems<Source>("/api/sources", { signal: controller.signal }, fallback);
    void load.then(
      (items) => { if (!controller.signal.aborted) setList({ status: "ready", items }); },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setList({ status: "failed", message: error instanceof Error ? error.message : fallback });
        }
      },
    );
    return () => controller.abort();
  }, [attempt, examples]);

  function select(name: string, checked: boolean) {
    setSelected((current) => checked ? [...current, name] : current.filter((item) => item !== name));
    onConfirm([]);
  }

  return (
    <div className="work-grid">
      <section aria-labelledby="source-heading" className="work-pane space-y-4">
        <h2 id="source-heading" className="pane-title">本机资料</h2>
        {list.status === "loading" && <p role="status">正在读取资料目录…</p>}
        {list.status === "failed" && (
          <>
            <Alert variant="destructive"><AlertDescription>{list.message}</AlertDescription></Alert>
            <Button variant="outline" onClick={() => {
              setList({ status: "loading" });
              setAttempt((previous) => previous + 1);
            }}>重新读取</Button>
          </>
        )}
        {list.status === "ready" && (list.items.length === 0
          ? <p className="text-muted-foreground">资料目录中没有可读取的 PDF 或 Markdown 文件。</p>
          : (
            <>
              <div className="rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-16">选择</TableHead>
                      <TableHead>文件</TableHead>
                      <TableHead className="w-20">格式</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {list.items.map(({ name, format }, index) => {
                      const checked = selected.includes(name);
                      return (
                        <TableRow key={name} data-state={checked ? "selected" : undefined}>
                          <TableCell>
                            <Checkbox checked={checked} disabled={!checked && selected.length >= 4}
                              aria-labelledby={`source-name-${index}`} onCheckedChange={(value) => select(name, value)} />
                          </TableCell>
                          <TableCell id={`source-name-${index}`} className="whitespace-normal break-all">{name}</TableCell>
                          <TableCell>{format === "pdf" ? "PDF" : "MD"}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </>
          ))}
      </section>
      <section className="work-pane space-y-4" aria-labelledby="selection-heading">
        <div className="flex items-center justify-between gap-3">
          <h2 id="selection-heading" className="pane-title">本轮选材</h2>
          <span className="work-tag" aria-label={`已选 ${selected.length} 份，最多 4 份`}>{selected.length} / 4</span>
        </div>
        {selected.length ? (
          <ul className="divide-y">
            {selected.map((name) => <li key={name} className="py-3 wrap-anywhere">{name}</li>)}
          </ul>
        ) : <p className="text-muted-foreground">请选择本轮要使用的文件。</p>}
        <div>
          <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogTrigger render={<Button disabled={selected.length === 0} />}>
              查看待发送片段
            </DialogTrigger>
            <DialogContent className="sm:max-w-2xl" showCloseButton={false}>
              {isOpen && (
                <SourcePreview names={selected} examples={examples} onConfirm={(sources) => {
                  onConfirm(sources);
                  setIsOpen(false);
                }} />
              )}
            </DialogContent>
          </Dialog>
        </div>
      </section>
    </div>
  );
}
