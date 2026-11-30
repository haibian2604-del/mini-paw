import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";
import { exampleTrendingFeed } from "@/features/workspace/examples";
import type { TrendingFeed } from "./api";
import { TrendingList, TrendingPage, TrendingPanel } from "./TrendingPage";
import { createTrendingView } from "./trendingView";

// SSR 不跑 useEffect 但会跑 useMemo：预览零请求只能靠「控制器是否被构建」来证明，fetch spy 永远不会被触发。
vi.mock("./trendingView", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./trendingView")>();
  return { ...actual, createTrendingView: vi.fn(actual.createTrendingView) };
});

const createView = vi.mocked(createTrendingView);
// 用块体：箭头函数简写会返回 mock 本身，Vitest 5 会把它当成每个用例后的清理函数再调一次。
beforeEach(() => { createView.mockClear(); });

const hrefs = (html: string) => [...html.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map((match) => match[1]);
const pressedButtons = (html: string) => [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)]
  .filter((match) => match[1].includes('aria-pressed="true"')).map((match) => match[2]);

test("preview renders the daily example and never builds the live view", () => {
  const html = renderToStaticMarkup(<TrendingPage preview />);
  expect(createView).not.toHaveBeenCalled();
  expect(html).toContain("GitHub 热榜");
  expect(pressedButtons(html)).toContain("日榜");
  expect(html).toContain(exampleTrendingFeed.items[0].full_name);
  expect(hrefs(html).length).toBe(exampleTrendingFeed.items.length);
  expect(hrefs(html).every((href) => href.startsWith("https://github.com/"))).toBe(true);
});

test("live page starts on the daily period before the first response", () => {
  const html = renderToStaticMarkup(<TrendingPage preview={false} />);
  expect(createView).toHaveBeenCalledTimes(1);
  expect(html).toContain("GitHub 热榜");
  expect(html).toContain("正在读取日榜");
  expect(html).not.toContain("重试");
});

test("panel names the period while loading", () => {
  const html = renderToStaticMarkup(<TrendingPanel view={{ since: "weekly", loading: true }} preview={false}
    onSwitch={() => {}} onRetry={() => {}} />);
  expect(html).toContain("GitHub 热榜");
  expect(html).toMatch(/role="status"[^>]*>正在读取周榜/);
  expect(pressedButtons(html)).toContain("周榜");
  expect(html).not.toContain("重试");
});

test("panel shows the failure with a retry button", () => {
  const html = renderToStaticMarkup(<TrendingPanel view={{ since: "monthly", loading: false, error: "上游榜单暂不可用" }}
    preview={false} onSwitch={() => {}} onRetry={() => {}} />);
  expect(html).toMatch(/role="alert"[^>]*>.*上游榜单暂不可用/);
  expect(html).toMatch(/<button[^>]*>重试<\/button>/);
  expect(html).not.toContain("正在读取");
});

test("TrendingList ranks rows, shows stars and links only GitHub urls", () => {
  const daily = exampleTrendingFeed;
  const html = renderToStaticMarkup(<TrendingList feed={daily} />);
  expect(html).toContain("更新于");
  expect(html).toContain(`<time dateTime="${daily.fetched_at}">`);
  expect(html).not.toContain("缓存");
  expect(html).toContain("<ol");
  expect(html).toContain("★ 12,840");
  expect(html).toContain("+1,243");
  expect(hrefs(html)).toEqual(daily.items.map((item) => item.url));
  expect(hrefs(html).every((href) => href.startsWith("https://github.com/"))).toBe(true);
  expect(html).toContain('target="_blank"');
  expect(html).toContain('rel="noreferrer"');
});

test("TrendingList marks a cached feed as stale", () => {
  const html = renderToStaticMarkup(<TrendingList feed={{ ...exampleTrendingFeed, stale: true }} />);
  expect(html).toContain(">缓存<");
  expect(html).toContain("上游暂不可用，显示最近一次成功获取的榜单。");
  expect(html).toContain(`<time dateTime="${exampleTrendingFeed.fetched_at}">`);
});

test("TrendingList renders an empty feed", () => {
  const html = renderToStaticMarkup(<TrendingList feed={{ ...exampleTrendingFeed, items: [] }} />);
  expect(html).toContain("上游暂无可用榜单");
  expect(hrefs(html)).toEqual([]);
});

test("language icons use local assets and unknown languages remain readable", () => {
  const items = [
    { ...exampleTrendingFeed.items[0], language: "Python" },
    { ...exampleTrendingFeed.items[1], language: "__proto__" },
  ];
  const html = renderToStaticMarkup(<TrendingList feed={{ ...exampleTrendingFeed, items }} />);
  expect(html).toContain('/lang-python.svg');
  expect(html).toContain('__proto__');
  expect(html).not.toContain('/lang-__proto__');
});

test("TrendingList renders non-GitHub urls as plain text and escapes markup", () => {
  const items: TrendingFeed["items"] = [
    { full_name: "owner/ok", url: "https://github.com/owner/ok", description: "<script>alert(1)</script>", language: "<b>Go</b>", stars: 1, stars_gained: 0 },
    { full_name: "owner/offsite", url: "https://evil.example/owner/offsite", description: "", language: "", stars: 2, stars_gained: 3 },
    { full_name: "owner/javascript", url: "javascript:alert(1)", description: "", language: "", stars: 3, stars_gained: -5 },
  ];
  const html = renderToStaticMarkup(<TrendingList feed={{ ...exampleTrendingFeed, items }} />);
  expect(hrefs(html)).toEqual(["https://github.com/owner/ok"]);
  expect(html).toContain("owner/offsite");
  expect(html).toContain("owner/javascript");
  expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  expect(html).toContain("&lt;b&gt;Go&lt;/b&gt;");
  expect(html).not.toContain("<script>");
  expect(html).not.toContain("<b>");
  expect(html).toContain(">+3<");
  expect(html).toContain(">-5<");
  expect(html).not.toContain("+-");
});
