export type TrendingPeriod = "daily" | "weekly" | "monthly";
export type TrendingRepo = {
  full_name: string;
  url: string;
  description: string;
  language: string;
  stars: number;
  stars_gained: number;
};
export type TrendingFeed = { since: TrendingPeriod; fetched_at: string; stale: boolean; items: TrendingRepo[] };

export const periodLabels: Record<TrendingPeriod, string> = { daily: "日榜", weekly: "周榜", monthly: "月榜" };

export async function getTrending(since: TrendingPeriod, signal?: AbortSignal, refresh = false): Promise<TrendingFeed> {
  const response = await fetch(`/api/github-trending?since=${since}${refresh ? "&refresh=true" : ""}`, { signal });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error?.message ?? "热榜暂时不可用，请稍后重试。");
  return payload as TrendingFeed;
}
