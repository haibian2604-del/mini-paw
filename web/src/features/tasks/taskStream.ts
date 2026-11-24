export type TaskEvent =
  | { type: "started" | "completed"; id: string }
  | { type: "delta"; text: string }
  | { type: "step_started" | "step_completed"; id: string; step_index: number }
  | { type: "error"; id: string; code: string; message: string };

function parseEvent(frame: string): TaskEvent | null {
  const lines = frame.split(/\r?\n/);
  const name = lines.find((line) => line.startsWith("event:"))?.slice(6).trim();
  const data = lines.filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
  if (!data) return null;
  const payload: unknown = JSON.parse(data);
  if (typeof payload !== "object" || payload === null) throw new Error("任务事件格式错误。");
  const fields = payload as Record<string, unknown>;
  if (name === "delta" && typeof fields.text === "string") return { type: "delta", text: fields.text };
  if ((name === "started" || name === "completed") && typeof fields.id === "string") return { type: name, id: fields.id };
  if ((name === "step_started" || name === "step_completed") &&
      typeof fields.id === "string" && typeof fields.step_index === "number") {
    return { type: name, id: fields.id, step_index: fields.step_index };
  }
  if (name === "error" && typeof fields.id === "string" &&
      typeof fields.code === "string" && typeof fields.message === "string") {
    return { type: "error", id: fields.id, code: fields.code, message: fields.message };
  }
  throw new Error("任务事件格式错误。");
}

export async function* readTaskEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<TaskEvent> {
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
      if (done) throw new Error("任务连接已中断，请回查任务状态。");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
