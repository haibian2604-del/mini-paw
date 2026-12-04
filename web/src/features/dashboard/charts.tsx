import { CHART_COLORS, type OverviewSlice } from "./dashboardData";

// 资料库 sparkline 与概览 donut：纯 SVG，数据全部来自 dashboardData 的真实推导。

/** 近 7 天文件时间分布的平滑面积 sparkline。distribution 为 null 表示资料完全没有文件时间记录。 */
export function LibrarySparkline({ distribution }: { distribution: number[] | null }) {
  if (!distribution) {
    return <p className="dashboard-spark-empty">缺少文件时间记录，暂无法绘制近 7 天分布</p>;
  }
  const width = 120;
  const height = 34;
  const peak = Math.max(1, ...distribution);
  const step = width / Math.max(1, distribution.length - 1);
  const points = distribution.map((value, index) => ({ x: index * step, y: height - 3 - (height - 8) * (value / peak) }));
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(" ");
  const area = `${path} L ${width} ${height - 2} L 0 ${height - 2} Z`;
  return (
    <svg className="dashboard-spark" viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label={`近 7 天文件时间分布：合计约 ${distribution.reduce((sum, value) => sum + value, 0)} 份（按文件时间估算）`}>
      <path d={area} fill={CHART_COLORS.mid} opacity={0.12} />
      <path d={path} fill="none" stroke={CHART_COLORS.mid} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** 概览 donut：三项互斥（Markdown / PDF 已归档格式 + 待归档），零值切片不绘制，总数为零时给出空态。 */
export function OverviewDonut({ slices, archived, loading, error }: {
  slices: OverviewSlice[];
  archived: number;
  loading?: boolean;
  error?: string;
}) {
  const total = slices.reduce((sum, slice) => sum + slice.count, 0);
  if (loading) return <p className="dashboard-donut-note">正在读取归档索引…</p>;
  if (error) return <p className="dashboard-donut-note">索引状态不可用，暂无法区分归档状态</p>;
  if (!total) return <p className="dashboard-donut-note">暂无资料，导入后可见格式分布</p>;
  const size = 84;
  const center = size / 2;
  const radius = 32;
  const circumference = 2 * Math.PI * radius;
  const gap = 2.5;
  let offset = circumference * 0.25;
  return (
    <div className="dashboard-donut">
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`资料格式分布：已归档 ${archived} 份，待归档 ${total - archived} 份`}>
        {slices.filter((slice) => slice.count > 0).map((slice) => {
          const length = Math.max(0, (slice.count / total) * circumference - gap);
          const segment = <circle
            key={slice.id}
            cx={center} cy={center} r={radius} fill="none"
            stroke={slice.color} strokeWidth={13}
            strokeDasharray={`${length} ${circumference - length}`}
            strokeDashoffset={offset}
            strokeLinecap="butt"
          />;
          offset -= (slice.count / total) * circumference;
          return segment;
        })}
        <text x={center} y={center - 1} textAnchor="middle" className="dashboard-donut-value">{archived}</text>
        <text x={center} y={center + 14} textAnchor="middle" className="dashboard-donut-label">已归档</text>
      </svg>
      <ul className="dashboard-donut-legend">
        {slices.map((slice) => <li key={slice.id}>
          <span className="dashboard-swatch" style={{ background: slice.color }} />
          <span className="min-w-0 flex-1 truncate">{slice.label}</span>
          <strong>{slice.count}</strong>
        </li>)}
      </ul>
    </div>
  );
}
