import { expect, test } from "vitest";
import type { TrendingFeed, TrendingPeriod } from "./api";
import { createTrendingView, type TrendingDeps } from "./trendingView";

function feed(since: TrendingPeriod): TrendingFeed {
  const full_name = `${since}-owner/${since}-repo`;
  return {
    since, fetched_at: "2026-11-25T01:00:00+00:00", stale: false,
    items: [{ full_name, url: `https://github.com/${full_name}`, description: "", language: "Rust", stars: 100, stars_gained: 10 }],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test("load reads the daily feed by default", async () => {
  const asked: TrendingPeriod[] = [];
  const trending = createTrendingView({
    getTrending: async (since) => { asked.push(since); return feed(since); },
  }, () => {});
  expect(trending.view().loading).toBe(false);
  await trending.load();
  expect(asked).toEqual(["daily"]);
  expect(trending.view().since).toBe("daily");
  expect(trending.view().feed?.items[0].full_name).toBe("daily-owner/daily-repo");
  expect(trending.view().loading).toBe(false);
});

test("switch names the new period and keeps the old list off screen until its feed lands", async () => {
  const weekly = deferred<TrendingFeed>();
  const trending = createTrendingView({
    getTrending: (since) => since === "weekly" ? weekly.promise : Promise.resolve(feed(since)),
  }, () => {});
  await trending.load();
  const pending = trending.switch("weekly");
  expect(trending.view().since).toBe("weekly");
  expect(trending.view().loading).toBe(true);
  expect(trending.view().feed).toBeUndefined();
  weekly.resolve(feed("weekly"));
  await pending;
  expect(trending.view().loading).toBe(false);
  expect(trending.view().feed?.since).toBe("weekly");
});

test("a late daily response cannot overwrite the weekly view", async () => {
  const daily = deferred<TrendingFeed>();
  const trending = createTrendingView({
    getTrending: (since) => since === "daily" ? daily.promise : Promise.resolve(feed(since)),
  }, () => {});
  const first = trending.load();
  await trending.switch("weekly");
  daily.resolve(feed("daily"));
  await first;
  expect(trending.view()).toEqual({ since: "weekly", feed: feed("weekly"), loading: false });
});

test("switching aborts the previous request and the abort surfaces no error", async () => {
  const signals: AbortSignal[] = [];
  const trending = createTrendingView({
    getTrending: (since, signal) => {
      signals.push(signal!);
      return new Promise<TrendingFeed>((_, reject) => {
        signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    },
  }, () => {});
  const first = trending.load();
  void trending.switch("monthly");
  expect(signals[0].aborted).toBe(true);
  expect(signals[1].aborted).toBe(false);
  await first;
  expect(trending.view().error).toBeUndefined();
  expect(trending.view().loading).toBe(true);
});

test("failure surfaces the message and retry reloads the current period", async () => {
  const asked: TrendingPeriod[] = [];
  const trending = createTrendingView({
    getTrending: async (since) => {
      asked.push(since);
      if (since === "monthly" && asked.length === 2) throw new Error("上游榜单暂不可用");
      return feed(since);
    },
  }, () => {});
  await trending.load();
  await trending.switch("monthly");
  expect(trending.view().error).toBe("上游榜单暂不可用");
  expect(trending.view().loading).toBe(false);
  await trending.retry();
  expect(asked).toEqual(["daily", "monthly", "monthly"]);
  expect(trending.view().error).toBeUndefined();
  expect(trending.view().feed?.since).toBe("monthly");
});

test("a response for another period is discarded and reported", async () => {
  const trending = createTrendingView({ getTrending: async () => feed("monthly") }, () => {});
  await trending.load();
  expect(trending.view().feed).toBeUndefined();
  expect(trending.view().loading).toBe(false);
  expect(trending.view().error).toBe("榜单周期不匹配，请重试。");
});

test("an unparseable 200 body surfaces an error instead of sticking on loading", async () => {
  const trending = createTrendingView({ getTrending: async () => null as unknown as TrendingFeed }, () => {});
  await trending.load();
  expect(trending.view().loading).toBe(false);
  expect(trending.view().feed).toBeUndefined();
  expect(trending.view().error).toBeTruthy();
});
