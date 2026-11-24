import { expect, test } from "vitest";
import { readTaskEvents } from "./taskStream";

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
  const stream = body(
    'event: started\r\ndata: {"id":"a"}\r\n\r\n' +
    'event: step_started\r\ndata: {"id":"s1","step_index":1}\r\n\r\n' +
    'event: delta\ndata: {"text":"中文步骤输出"}\n\n' +
    'event: step_completed\ndata: {"id":"s1","step_index":1}\n\n' +
    'event: completed\ndata: {"id":"a"}\n\n',
    true,
  );
  const events = [];
  for await (const event of readTaskEvents(stream)) events.push(event);
  expect(events).toEqual([
    { type: "started", id: "a" },
    { type: "step_started", id: "s1", step_index: 1 },
    { type: "delta", text: "中文步骤输出" },
    { type: "step_completed", id: "s1", step_index: 1 },
    { type: "completed", id: "a" },
  ]);
});

test("EOF without terminal event reports failure", async () => {
  const consume = async () => {
    for await (const event of readTaskEvents(body('event: started\ndata: {"id":"a"}\n\n'))) void event;
  };
  await expect(consume()).rejects.toThrow("中断");
});

test("error is terminal and malformed events are rejected", async () => {
  const events = [];
  for await (const event of readTaskEvents(body(
    'event: error\ndata: {"id":"a","code":"model_error","message":"失败"}\n\nevent: delta\ndata: {"text":"多余"}\n\n',
  ))) events.push(event);
  expect(events).toEqual([{ type: "error", id: "a", code: "model_error", message: "失败" }]);
  const malformed = async () => {
    for await (const event of readTaskEvents(body('event: step_started\ndata: {"id":"s1"}\n\n'))) void event;
  };
  await expect(malformed()).rejects.toThrow("格式");
});
