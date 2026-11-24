import { expect, test } from "vitest";
import { DailyError, type DailyArchiveEntry, type DailyReport } from "./api";
import { createDailyView, type DailyDeps } from "./dailyView";

function report(date: string): DailyReport {
  return {
    date,
    generatedAt: `${date}T09:00:00+08:00`,
    lead: null,
    sections: [],
    flashes: [],
    links: { aihot: "https://aihot.news/" },
  };
}

const archiveEntries: DailyArchiveEntry[] = [
  { date: "2026-11-21", leadTitle: "上周头条", leadParagraph: null, links: { aihot: "https://aihot.news/" } },
];

function deps(overrides: Partial<DailyDeps> = {}): DailyDeps {
  return {
    latest: async () => report("2026-11-24"),
    archive: async () => archiveEntries,
    issue: async (date) => report(date),
    ...overrides,
  };
}

test("load lands on latest and today decides the isLatest marker", async () => {
  const daily = createDailyView(deps({ today: "2026-11-25" }), () => {});
  expect(daily.view().today).toBe("2026-11-25");
  await daily.load();
  const stale = daily.view();
  expect(stale.mode).toBe("latest");
  expect(stale.report?.date).toBe("2026-11-24");
  expect(stale.report!.date === stale.today).toBe(false);
  const current = createDailyView(deps({ today: "2026-11-24" }), () => {});
  await current.load();
  expect(current.view().report!.date === current.view().today).toBe(true);
});

test("openArchive installs entries and openDate fetches that issue", async () => {
  const asked: string[] = [];
  const daily = createDailyView(deps({
    issue: async (date) => { asked.push(date); return report(date); },
  }), () => {});
  await daily.load();
  await daily.openArchive();
  expect(daily.view().mode).toBe("archive");
  expect(daily.view().entries).toEqual(archiveEntries);
  await daily.openDate("2026-11-20");
  expect(asked).toEqual(["2026-11-20"]);
  expect(daily.view().mode).toBe("issue");
  expect(daily.view().report?.date).toBe("2026-11-20");
});

test("retry replays the failed action and clears the error", async () => {
  let failing = true;
  const daily = createDailyView(deps({
    latest: async () => {
      if (failing) {
        failing = false;
        throw new DailyError("上游暂不可用", 30);
      }
      return report("2026-11-24");
    },
  }), () => {});
  await daily.load();
  expect(daily.view().error).toEqual({ message: "上游暂不可用", retryAfter: 30 });
  expect(daily.view().loading).toBe(false);
  await daily.retry();
  const state = daily.view();
  expect(state.error).toBeUndefined();
  expect(state.report?.date).toBe("2026-11-24");
});

test("plain failures surface the upstream message without retryAfter", async () => {
  const daily = createDailyView(deps({
    archive: async () => { throw new Error("没有该期"); },
  }), () => {});
  await daily.load();
  await daily.openArchive();
  expect(daily.view().error).toEqual({ message: "没有该期" });
});

test("loading covers the action and clears when it settles", async () => {
  let during: boolean | undefined;
  const daily = createDailyView(deps({
    latest: async () => { during = daily.view().loading; return report("2026-11-24"); },
  }), () => {});
  expect(daily.view().loading).toBe(false);
  await daily.load();
  expect(during).toBe(true);
  expect(daily.view().loading).toBe(false);
});

test("a late response cannot replace a newer issue and failed dates clear old content", async () => {
  let release!: (value: DailyReport) => void;
  const daily = createDailyView(deps({
    latest: () => new Promise((resolve) => { release = resolve; }),
    issue: async (date) => {
      if (date === "2026-11-19") throw Error("没有该期");
      return report(date);
    },
  }), () => {});
  const first = daily.load();
  await daily.openDate("2026-11-21");
  release(report("2026-11-24"));
  await first;
  expect(daily.view().report?.date).toBe("2026-11-21");
  await daily.openDate("2026-11-19");
  expect(daily.view().report).toBeUndefined();
  expect(daily.view().error?.message).toBe("没有该期");
});
