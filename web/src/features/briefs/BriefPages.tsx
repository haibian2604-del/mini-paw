import { Download } from "lucide-react";
import Markdown from "react-markdown";
import { sourceReferences } from "./references";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type Brief } from "@/features/workspace/examples";

const statusLabels = { running: "生成中", completed: "已完成", failed: "失败", cancelled: "已停止" };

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
            <TableCell><span className="work-tag">{brief.example ? "示例" : statusLabels[brief.status ?? "completed"]}</span></TableCell>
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

export function BriefResult({ brief }: { brief: Brief }) {
  function download() {
    const url = URL.createObjectURL(new Blob([brief.markdown], { type: "text/markdown;charset=utf-8" }));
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
        <div className="brief-markdown">
          {brief.status && brief.status !== "completed" ? (
            <p role="status">
              {brief.status === "running" ? "简报正在生成。" : brief.status === "cancelled" ? "本次生成已停止。" : "本次生成失败，请重新选择资料后重试。"}
              <a className="work-link ml-2" href="#/documents">选择资料</a>
            </p>
          ) : (
            <Markdown skipHtml remarkPlugins={[[sourceReferences, brief.sources]]} components={{
              img: ({ alt }) => <span>{alt ? `[图片：${alt}]` : "[图片]"}</span>,
              a: ({ children, href }) => {
                const source = brief.sources.find(({ source_id }) => href === `#source-${source_id}`);
                if (source) return <Button type="button" variant="link" className="h-auto p-0 align-baseline text-inherit"
                  onClick={() => document.getElementById(`source-${source.source_id}`)?.focus()}>{children}</Button>;
                return href ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : <span>{children}</span>;
              },
            }}>{brief.markdown}</Markdown>
          )}
        </div>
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
        <Button onClick={download} disabled={brief.status !== undefined && brief.status !== "completed"}><Download aria-hidden="true" />下载 Markdown</Button>
      </aside>
    </div>
  );
}
