import { expect, test, vi } from "vitest";
import { createSession } from "./api";

test("new session sends the JSON body required by the backend", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ id: "new", title: "新对话" }), { status: 200 }));
  try {
    await createSession();
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("/api/chat/sessions");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toEqual({});
  } finally { fetch.mockRestore(); }
});
