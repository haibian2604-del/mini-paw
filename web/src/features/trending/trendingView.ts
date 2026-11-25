import type { TrendingFeed, TrendingPeriod } from "./api";

export type TrendingDeps = {
  getTrending(since: TrendingPeriod, signal?: AbortSignal, refresh?: boolean): Promise<TrendingFeed>;
};

export type TrendingView = {
  since: TrendingPeriod;
  feed?: TrendingFeed;
  loading: boolean;
  error?: string;
};

export function createTrendingView(deps: TrendingDeps, notify: () => void) {
  let since: TrendingPeriod = "daily";
  let feed: TrendingFeed | undefined;
  let loading = false;
  let error: string | undefined;
  let sequence = 0;
  let controller: AbortController | undefined;

  function view(): TrendingView {
    return { since, feed, loading, error };
  }

  function load(next: TrendingPeriod = since, refresh = false) {
    // 新请求立即作废上一轮：序号递增在前，旧请求的晚到结果（含 abort 拒绝）一律丢弃。
    const request = ++sequence;
    controller?.abort();
    controller = new AbortController();
    since = next;
    feed = undefined;
    error = undefined;
    loading = true;
    notify();
    return (refresh ? deps.getTrending(next, controller.signal, true) : deps.getTrending(next, controller.signal)).then((incoming) => {
      if (request !== sequence) return;
      if (incoming.since !== since) {
        error = "榜单周期不匹配，请重试。";
      } else {
        feed = incoming;
      }
      loading = false;
      notify();
    }).catch((err: unknown) => {  // catch 而非第二参数：success 自身抛错（如 200 但正文为 null）也要落到失败态
      if (request !== sequence) return;
      error = err instanceof Error ? err.message : "热榜暂时不可用，请稍后重试。";
      loading = false;
      notify();
    });
  }

  return { view, load, switch: (next: TrendingPeriod) => load(next), retry: () => load(since, true) };
}
