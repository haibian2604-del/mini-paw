import type { Note, NoteSummary } from "./api";

export const exampleNotes: Note[] = [
  {
    id: "note-sample-1", tags: ["工作站", "验收"], title: "工作站验收清单",
    body: "# 工作站验收清单\n\n- 片段先确认再发送\n- 简报带来源，可从浏览器回查\n\n> 下周补上窄屏与键盘走查。",
    created_at: "2026-11-26T09:00:00", updated_at: "2026-11-26T09:10:00",
  },
  {
    id: "note-sample-2", tags: ["Markdown"], title: null,
    body: "随记标题可以留空，正文首行会作为摘要。\n\n支持 **Markdown**，远程图片以替代文字呈现。",
    created_at: "2026-11-26T10:00:00", updated_at: "2026-11-26T10:05:00",
  },
];

// 摘要取正文首个非空行的前 80 字符。
export const exampleNoteSummaries: NoteSummary[] = exampleNotes.map(({ id, title, body, updated_at, tags }) => ({
  id, title, updated_at, tags,
  excerpt: body.split("\n").map((line) => line.trim()).find(Boolean)?.slice(0, 80) ?? "",
}));
