import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { type Brief } from "@/features/workspace/examples";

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
            <TableCell><span className="work-tag">{brief.example ? "示例" : "已生成"}</span></TableCell>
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
