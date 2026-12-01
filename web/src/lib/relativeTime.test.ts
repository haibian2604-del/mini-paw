import { expect, test } from "vitest";
import { formatRelative } from "./relativeTime";

const NOW = Date.parse("2026-11-26T12:00:00Z");

test("formatRelative renders coarse relative labels and falls back to a date", () => {
  expect(formatRelative(null, NOW)).toBe("尚未更新");
  expect(formatRelative("2026-11-26T11:59:40Z", NOW)).toBe("刚刚");
  expect(formatRelative("2026-11-26T11:30:00Z", NOW)).toBe("30 分钟前");
  expect(formatRelative("2026-11-26T06:00:00Z", NOW)).toBe("6 小时前");
  expect(formatRelative("2026-11-20T12:00:00Z", NOW)).toBe("6 天前");
  expect(formatRelative("2026-10-01T12:00:00Z", NOW)).toMatch(/^2026\//);
  expect(formatRelative("垃圾", NOW)).toBe("—");
});
