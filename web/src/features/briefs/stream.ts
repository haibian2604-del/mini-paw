export type BriefEvent =
  | { type: "started"; id: string }
  | { type: "delta"; text: string }
  | { type: "completed"; id: string; result_markdown?: string }
  | { type: "error"; id: string; code: string; message: string };

function parseEvent(frame: string): BriefEvent | null {
  const lines = frame.split(/\r?\n/);
  const name = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
  const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
  if (!data) return null;
  const payload: unknown = JSON.parse(data);
  if (typeof payload !== "object" || payload === null) throw new Error("生成事件格式错误。");
  const fields = payload as Record<string, unknown>;
  if (name === "delta" && typeof fields.text === "string") return { type: name, text: fields.text };
  if (name === "completed" && fields.result_markdown !== undefined) {
    if (typeof fields.id !== "string" || typeof fields.result_markdown !== "string") {
      throw new Error("生成事件格式错误。");
    }
    return { type: "completed", id: fields.id, result_markdown: fields.result_markdown };
  }
  if ((name === "started" || name === "completed") && typeof fields.id === "string") {
    return { type: name, id: fields.id };
  }
  if (name === "error" && typeof fields.id === "string" &&
      typeof fields.code === "string" && typeof fields.message === "string") {
    return { type: name, id: fields.id, code: fields.code, message: fields.message };
  }
  throw new Error("生成事件格式错误。");
}

export async function* readBriefEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<BriefEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let boundary = /\r?\n\r?\n/.exec(buffer);
      while (boundary) {
        const event = parseEvent(buffer.slice(0, boundary.index));
        buffer = buffer.slice(boundary.index + boundary[0].length);
        if (event) {
          yield event;
          if (event.type === "completed" || event.type === "error") return;
        }
        boundary = /\r?\n\r?\n/.exec(buffer);
      }
      if (done) throw new Error("生成连接已中断，请重试。");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
