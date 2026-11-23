import { expect, test } from "vitest";
import { changedFields } from "./api";

test("editing a note does not send stale status from another tab", () => {
  expect(changedFields({ status: "to_apply", notes: "" }, { status: "to_apply", notes: "follow up" })).toEqual({ notes: "follow up" });
});

test("relinking preserves concurrent tag edits and unchanged saves are empty", () => {
  const original = { relative_path: "old.md", tags: ["CV"] };
  expect(changedFields(original, { relative_path: "new.md", tags: ["CV"] })).toEqual({ relative_path: "new.md" });
  expect(changedFields(original, { relative_path: "old.md", tags: ["CV"] })).toEqual({});
});

test("unchanged comma-containing tags stay intact when relinking", async () => {
  const { tagsFromInput } = await import("./api");
  const initial = { relative_path: "old.md", tags: ["研发，上海"] };
  const values = { relative_path: "new.md", tags: tagsFromInput("研发，上海", initial.tags) };
  expect(changedFields(initial, values)).toEqual({ relative_path: "new.md" });
});

test("refresh updates clean fields while retaining unsaved sibling edits", async () => {
  const { mergePristineFields } = await import("./api");
  const before = { status: "to_apply", notes: "" };
  const edited = { status: "to_apply", notes: "unsaved note" };
  expect(mergePristineFields(before, edited, { status: "applied", notes: "" }))
    .toEqual({ status: "applied", notes: "unsaved note" });
});
