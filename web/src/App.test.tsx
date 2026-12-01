// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import App from "./App";

test("the app shell never polls collections for a nav badge", async () => {
  const fetchSpy = vi.fn<typeof fetch>(async (input) => Response.json(String(input).includes("/api/briefs") ? { items: [] } : {}));
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(async () => root.render(<App />));
    const requested = fetchSpy.mock.calls.map(([input]) => String(input));
    expect(requested).not.toContain("/api/collections");
    expect(fetchSpy.mock.calls.some(([input]) => String(input).includes("collections"))).toBe(false);
    expect(host.querySelector("form[role='search']")).toBeNull();
    expect(host.querySelector("a[aria-label='通知']")).toBeNull();
    const railLinks = [...host.querySelectorAll("nav[aria-label='工作台导航'] a")].map((a) => a.getAttribute("href"));
    expect(railLinks).toEqual(["#/", "#/chat", "#/documents", "#/notes", "#/settings"]);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
