import { afterEach, expect, test, vi } from "vitest";
import { formatCareerTime, localTimeZone } from "./time";

afterEach(() => vi.unstubAllEnvs());

test("shows the system time zone and the local offset for each instant", () => {
  vi.stubEnv("TZ", "America/New_York");

  expect(localTimeZone()).toBe("America/New_York");
  const winter = formatCareerTime("2026-01-15T12:00:00Z");
  const summer = formatCareerTime("2026-07-15T12:00:00Z");
  expect(winter).toContain("07:00:00");
  expect(winter).toContain("GMT-5");
  expect(summer).toContain("08:00:00");
  expect(summer).toContain("GMT-4");
});
