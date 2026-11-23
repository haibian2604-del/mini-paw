import { expect, test } from "vitest";
import { classifyReminders, localDate, localDueTime } from "./time";

process.env.TZ = "Asia/Shanghai";

test("today follows local midnight rather than the UTC date", () => {
  const now = new Date("2026-11-23T00:30:00+08:00");
  const reminders = [
    { id: "today", kind: "follow_up", is_due: false, due_at: "2026-11-22T17:00:00Z" },
    { id: "yesterday", kind: "interview", is_due: true, due_at: "2026-11-22T15:59:00Z" },
  ];
  const groups = classifyReminders(reminders, now);
  expect(groups.today.map(({ id }) => id)).toEqual(["today"]);
  expect(groups.overdue.map(({ id }) => id)).toEqual(["yesterday"]);
  expect(localDate(now)).toBe("2026-11-23");
});

test("seven day interviews handle month change and exact boundary", () => {
  const now = new Date("2026-11-28T12:00:00+08:00");
  const groups = classifyReminders([
    { id: "inside", kind: "interview", is_due: false, due_at: "2026-12-05T12:00:00+08:00" },
    { id: "outside", kind: "interview", is_due: false, due_at: "2026-12-05T12:00:01+08:00" },
    { id: "follow", kind: "follow_up", is_due: false, due_at: "2026-11-29T12:00:00+08:00" },
  ], now);
  expect(groups.upcoming.map(({ id }) => id)).toEqual(["inside"]);
  expect(localDueTime("2026-11-28", "12:30")).toBe("2026-11-28T04:30:00.000Z");
});

test("nonexistent daylight saving local time is rejected", () => {
  process.env.TZ = "America/New_York";
  try {
    expect(() => localDueTime("2026-03-08", "02:30")).toThrow();
  } finally { process.env.TZ = "Asia/Shanghai"; }
});

test("due labels and groups share the server due decision", () => {
  const groups = classifyReminders([
    { id: "due", kind: "interview", is_due: true, due_at: "2026-11-23T10:00:00+08:00" },
    { id: "not-due", kind: "follow_up", is_due: false, due_at: "2026-11-23T09:59:59+08:00" },
  ], new Date("2026-11-23T10:00:01+08:00"));
  expect(groups.overdue.map(({ id }) => id)).toEqual(["due"]);
  expect(groups.today.map(({ id }) => id)).toEqual(["not-due"]);
});
