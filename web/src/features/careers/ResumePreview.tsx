import Markdown from "react-markdown";
import { useEffect, useRef, useState } from "react";
import { Copy, ExternalLink, Printer, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { useLoad, type Job, type ResumeVersion } from "./api";

export async function copyResume(version: ResumeVersion) {
  const response = await fetch(`/api/resume-versions/${version.id}/inline`);
  if (!response.ok) throw Error("无法读取简历");
  await navigator.clipboard.writeText(await response.text());
}

export function ResumePreview({ version }: { version: ResumeVersion }) {
  const url = `/api/resume-versions/${version.id}`;
  const info = useLoad<{ bytes: number; pages: number | null }>(version.format === "pdf" ? `${url}/info` : undefined);
  const [text, setText] = useState<string>();
  const [source, setSource] = useState(false);
  const [match, setMatch] = useState(false);
  const [job, setJob] = useState("");
  const [notice, setNotice] = useState("");
  const frame = useRef<HTMLIFrameElement>(null);
  const jobs = useLoad<{ items: Job[] }>(match ? "/api/jobs" : undefined);

  useEffect(() => {
    if (version.format !== "md") return;
    const controller = new AbortController();
    void fetch(`${url}/inline`, { signal: controller.signal }).then(async (result) => {
      if (!result.ok) throw Error("无法读取简历");
      setText(await result.text());
    }).catch(() => { if (!controller.signal.aborted) setNotice("无法读取简历"); });
    return () => controller.abort();
  }, [url, version.format]);

  async function print() {
    if (version.format === "md") { window.print(); return; }
    try {
      const popup = frame.current?.contentWindow;
      if (!popup) throw Error("请等待预览加载");
      popup.focus();
      popup.print();
    } catch { setNotice("无法打开打印窗口，请重试。"); }
  }

  return <section className="space-y-3" aria-label="简历预览">
    <div className="pane-heading"><h2 className="pane-title wrap-anywhere">{version.label}</h2><span className="work-tag">{version.format.toUpperCase()}</span></div>
    {version.format === "pdf" ? <>
      <p className="text-xs text-muted-foreground">{info.error ? "快照不可读" : info.data
        ? `${info.data.pages ?? "未知"} 页 · ${(info.data.bytes / 1024).toFixed(1)} KiB · 快照可读`
        : "正在读取文档信息…"}</p>
      {!info.error && <iframe title="PDF 简历预览" src={`${url}/inline`} className="h-[420px] w-full rounded-xl border bg-muted" />}
      <a className="work-link text-sm" href={version.file_url}>下载 PDF <ExternalLink className="inline size-3" /></a>
    </> : <>
      {version.format === "md" && <div className="flex gap-2" role="group" aria-label="Markdown 显示方式">
        <Button size="sm" variant={!source ? "default" : "outline"} aria-pressed={!source} onClick={() => setSource(false)}>排版预览</Button>
        <Button size="sm" variant={source ? "default" : "outline"} aria-pressed={source} onClick={() => setSource(true)}>Markdown 源码</Button>
      </div>}
      {version.format === "md" ? (source ? <pre className="max-h-96 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-xl border p-3 text-xs">{text ?? "正在读取源码…"}</pre> :
        <article className="resume-print brief-markdown max-h-[420px] overflow-auto rounded-xl border bg-white p-4 text-sm">
          {text === undefined ? <p role="status">正在读取 Markdown…</p> : <Markdown skipHtml components={{ img: ({ alt }) => <span>{alt}</span>, a: ({ children, href }) => <a href={href} target="_blank" rel="noreferrer">{children}</a> }}>{text}</Markdown>}
        </article>) :
        <iframe ref={frame} title="简历排版预览" sandbox="allow-same-origin allow-modals" src={`${url}/print-view`} className="h-[420px] w-full rounded-xl border bg-white" />}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={async () => {
          try { await copyResume(version); setNotice("已复制全文。"); }
          catch { setNotice("复制失败，请下载原件后复制。"); }
        }}><Copy />一键复制全文</Button>
        <Button size="sm" variant="outline" disabled={source || (version.format === "md" && text === undefined)} onClick={() => void print()}><Printer />打印 / 导出 PDF</Button>
      </div>
    </>}
    <div className="sticky bottom-0 space-y-2 border-t bg-white pb-1 pt-3">
      <Button aria-expanded={match} onClick={() => setMatch(!match)}><Sparkles />用此简历跑 JD 匹配</Button>
      {match && <>
        <ChoiceSelect aria-label="匹配岗位" value={job} onValueChange={setJob} items={(jobs.data?.items ?? []).map((item) => ({
          value: item.id, label: `${item.company} · ${item.title}`,
        }))} />
        {jobs.error && <p role="alert">{jobs.error} <Button variant="ghost" onClick={jobs.refresh}>重试</Button></p>}
        {jobs.data?.items.length === 0 && <a className="work-link text-sm" href="#/jobs">先登记一个目标岗位 →</a>}
        <Button size="sm" variant="outline" disabled={!job} onClick={() => {
          try {
            sessionStorage.setItem(`mini-paw:resume-match:${job}`, version.id);
            location.hash = `/jobs/${job}`;
          } catch { setNotice("无法带入简历，请在岗位页选择此版本。"); }
        }}>打开岗位并核对匹配资料</Button>
      </>}
    </div>
    {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
  </section>;
}
