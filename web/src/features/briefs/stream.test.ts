import { expect, test } from "vitest";
import { readBriefEvents } from "./stream";

function body(text: string, split = false) {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      if (split) for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      else controller.enqueue(bytes);
      controller.close();
    },
  });
}

test("reassembles split UTF-8 and SSE frames", async () => {
  const stream = body('event: started\r\ndata: {"id":"a"}\r\n\r\nevent: delta\ndata: {"text":"中文正文"}\n\nevent: completed\ndata: {"id":"a"}\n\n', true);
  const events = [];
  for await (const event of readBriefEvents(stream)) events.push(event);
  expect(events).toEqual([
    { type: "started", id: "a" }, { type: "delta", text: "中文正文" },
    { type: "completed", id: "a" },
  ]);
});

test("EOF without terminal event reports failure", async () => {
  const consume = async () => {
    for await (const event of readBriefEvents(body('event: started\ndata: {"id":"a"}\n\n'))) void event;
  };
  await expect(consume()).rejects.toThrow("中断");
});

test("malformed event is rejected", async () => {
  const consume = async () => {
    for await (const event of readBriefEvents(body('event: delta\ndata: {"text":42}\n\n'))) void event;
  };
  await expect(consume()).rejects.toThrow();
});

test("suggestion completion preserves the editable result", async () => {
  const events = [];
  for await (const event of readBriefEvents(body('event: completed\ndata: {"id":"s","result_markdown":"# New resume"}\n\n'))) events.push(event);
  expect(events).toEqual([{ type: "completed", id: "s", result_markdown: "# New resume" }]);
});
