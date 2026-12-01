// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CHAT_DRAFT_KEY } from "@/features/chat/api";
import { CHAT_HANDOFF_KEY } from "@/features/prompts/api";
import { Dashboard } from "./Dashboard";

let root: Root;
let host: HTMLDivElement;
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(async () => Response.json({ items: [] }));
  location.hash = "/";
  sessionStorage.clear();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function render(preview = false) {
  await act(async () => root.render(<Dashboard briefs={[]} preview={preview} />));
}

function action(label: string) {
  const tile = [...host.querySelectorAll<HTMLElement>(".dashboard-quick-grid > *")].find(
    (element) => element.textContent?.trim() === label,
  );
  if (!tile) throw new Error(`找不到快捷操作 ${label}`);
  return act(async () => tile.click());
}

test("the quick-record shortcut opens the shared editor", async () => {
  await render();
  await action("快速记录");
  expect(document.querySelector('[role="dialog"] form[aria-label="新建随记"] textarea')).not.toBeNull();
});

test("the import shortcut clicks the input and the selected file is imported", async () => {
  await render();
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const openChooser = vi.spyOn(input, "click").mockImplementation(() => {});
  await action("导入资料");
  expect(openChooser).toHaveBeenCalledOnce();

  const picked = new DataTransfer();
  picked.items.add(new File(["# 快捷导入样例"], "upload.md", { type: "text/markdown" }));
  Object.defineProperty(input, "files", { value: picked.files });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  expect(fetchMock).toHaveBeenCalledWith("/api/sources/import?name=upload.md", expect.objectContaining({
    method: "POST",
    body: picked.files[0],
  }));
  expect(host.textContent).toContain("upload.md 已导入");
});

test("the agent shortcut goes to the task route", async () => {
  await render();
  const tile = [...host.querySelectorAll<HTMLAnchorElement>(".dashboard-quick-grid > a")].find(
    (element) => element.textContent?.trim() === "开始 Agent",
  )!;
  expect(tile.getAttribute("href")).toBe("#/task");
});

test("the chat shortcut hands off the current command as a chat draft", async () => {
  await render();
  const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="AI 快捷指令"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "  整理本周工作  ");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await action("开始 Chat");
  expect(location.hash).toBe("#/chat");
  expect(sessionStorage.getItem(CHAT_DRAFT_KEY)).toBe("整理本周工作");
  expect(sessionStorage.getItem(CHAT_HANDOFF_KEY)).toBe("1");
});

test("preview mount and shortcuts make zero requests", async () => {
  await render(true);
  await action("快速记录");
  const form = document.querySelector<HTMLFormElement>('form[aria-label="新建随记"]')!;
  expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);

  const close = [...form.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "关闭")!;
  await act(async () => close.click());
  const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const openChooser = vi.spyOn(fileInput, "click").mockImplementation(() => {});
  await action("导入资料");
  expect(openChooser).not.toHaveBeenCalled();
  await action("开始 Chat");
  expect(sessionStorage.getItem(CHAT_DRAFT_KEY)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("live mount fires no reminders, todos, jobs or github requests", async () => {
  await render(false);
  const urls = fetchMock.mock.calls.map(([url]) => String(url));
  for (const removed of ["/api/reminders", "/api/daily-todos", "/api/jobs", "/api/github"]) {
    expect(urls.some((url) => url.startsWith(removed))).toBe(false);
  }
});
