// 从下线的 github/githubView 中迁出的相对时间格式化（随记列表等保留页共用）。
const dateOnly = new Intl.DateTimeFormat("zh-CN", { dateStyle: "short" });

export function formatRelative(at: string | null | undefined, now: number): string {
  if (!at) return "尚未更新";
  const parsed = Date.parse(at);
  if (Number.isNaN(parsed)) return "—";
  const seconds = Math.round((now - parsed) / 1000);
  if (seconds < 60) return "刚刚";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  if (seconds < 30 * 86400) return `${Math.floor(seconds / 86400)} 天前`;
  return dateOnly.format(new Date(parsed));
}
