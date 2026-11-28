// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { CHAT_DRAFT_KEY } from "@/features/chat/api";
import { CHAT_HANDOFF_KEY } from "@/features/prompts/api";
import { FeedPage } from "@/features/feed/FeedPage";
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

test("the note shortcut opens the shared editor", async () => {
  await render();
  await action("记随记");
  expect(document.querySelector('[role="dialog"] form[aria-label="新建随记"] textarea')).not.toBeNull();
});

test("the upload shortcut clicks the input and the selected file is imported", async () => {
  await render();
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const openChooser = vi.spyOn(input, "click").mockImplementation(() => {});
  await action("传资料");
  expect(openChooser).toHaveBeenCalledOnce();

  const picked = new DataTransfer();
  picked.items.add(new File(["# 快捷上传样例"], "upload.md", { type: "text/markdown" }));
  Object.defineProperty(input, "files", { value: picked.files });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  expect(fetchMock).toHaveBeenCalledWith("/api/sources/import?name=upload.md", expect.objectContaining({
    method: "POST",
    body: picked.files[0],
  }));
  expect(host.textContent).toContain("upload.md 已导入");
});

test("the brief shortcut goes to the brief composer route", async () => {
  await render();
  await action("新简报");
  expect(location.hash).toBe("#/briefs/new");
});

test("the AI shortcut hands off the current command as a chat draft", async () => {
  await render();
  const input = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="AI 快捷指令"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "  整理本周工作  ");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await action("问 AI");
  expect(location.hash).toBe("#/chat");
  expect(sessionStorage.getItem(CHAT_DRAFT_KEY)).toBe("整理本周工作");
  expect(sessionStorage.getItem(CHAT_HANDOFF_KEY)).toBe("1");
});

test("preview mount and shortcuts make zero requests", async () => {
  await render(true);
  await action("记随记");
  const form = document.querySelector<HTMLFormElement>('form[aria-label="新建随记"]')!;
  expect(form.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);

  const close = [...form.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "关闭")!;
  await act(async () => close.click());
  const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  const openChooser = vi.spyOn(fileInput, "click").mockImplementation(() => {});
  await action("传资料");
  expect(openChooser).not.toHaveBeenCalled();
  await action("新简报");
  await action("问 AI");
  expect(sessionStorage.getItem(CHAT_DRAFT_KEY)).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a workspace reminder created in the feed can be completed from the dashboard", async () => {
  let reminder: { id: string; title: string; due_at: string; completed_at: string | null } | undefined;
  const title = "回查本周简报";
  fetchMock.mockImplementation(async (url, init) => {
    if (url === "/api/reminders" && init?.method === "POST") {
      reminder = { ...JSON.parse(String(init.body)), id: "workspace-1", completed_at: null };
      return Response.json(reminder);
    }
    if (url === "/api/reminders/workspace-1" && init?.method === "PATCH" && reminder && JSON.parse(String(init.body)).completed === true) {
      reminder.completed_at = new Date().toISOString();
      return Response.json({ status: "ok" });
    }
    if (init?.method === "PATCH") return Response.json({ error: { message: "找不到待办" } }, { status: 404 });
    if (url === "/api/reminders?include_completed=true" || url === "/api/reminders") {
      const visible = reminder && (url !== "/api/reminders" || !reminder.completed_at);
      return Response.json({ items: visible ? [{ ...reminder, job_id: "", company: "工作区", is_due: false }] : [] });
    }
    return Response.json({ items: [], failed: [] });
  });

  await act(async () => root.render(<FeedPage preview={false} />));
  const form = host.querySelector<HTMLFormElement>("form")!;
  form.querySelector<HTMLInputElement>('input[name="title"]')!.value = title;
  form.querySelector<HTMLInputElement>('input[name="due"]')!.value = "2099-01-01T09:00";
  await act(async () => form.requestSubmit());
  expect(host.querySelector(`[aria-label="完成 ${title}"]`)).not.toBeNull();

  await render();
  const checkbox = host.querySelector<HTMLElement>(`[role="checkbox"][aria-label="完成 工作区 ${title}"]`)!;
  expect(checkbox).not.toBeNull();
  const href = checkbox.closest("li")?.querySelector("a")?.getAttribute("href");
  await act(async () => checkbox.click());
  expect(fetchMock).toHaveBeenCalledWith("/api/reminders/workspace-1", expect.objectContaining({ method: "PATCH" }));
  expect(href).toBe("#/connections/activity");
  expect(host.textContent).not.toContain(title);

  await act(async () => root.render(<FeedPage preview={false} />));
  expect(host.querySelector(`[role="checkbox"][aria-label="已完成 ${title}"][aria-checked="true"]`)).not.toBeNull();
});
