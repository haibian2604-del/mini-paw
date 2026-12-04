import { useMemo, useRef, useState } from "react";
import { CHART_COLORS, needsSchematic, niceMax, type DayPoint, type SourceItem } from "./dashboardData";
import type { Brief } from "@/features/workspace/examples";
import { activitySeries } from "./dashboardData";

// 主活跃度图：纯 SVG + HTML tooltip，零额外请求。
// 柱＝当日文件时间记录数（按文件时间估算），平滑折线＋圆点＝当日完成简报（真实日期）。
// 缺少文件时间记录的日子不作断言：仅在覆盖稀疏时叠加一条明确标注的「示意」虚线，tooltip 不显示伪造计数。

const W = 640;
const H = 216;
const MARGIN = { left: 36, right: 14, top: 16, bottom: 26 };
const PLOT_W = W - MARGIN.left - MARGIN.right;
const PLOT_H = H - MARGIN.top - MARGIN.bottom;

type Point2D = { x: number; y: number };

/** Catmull-Rom 转三次贝塞尔的平滑折线路径。 */
export function smoothPath(points: Point2D[]) {
  if (points.length === 0) return "";
  if (points.length === 1) return `M ${points[0]!.x} ${points[0]!.y}`;
  const path = [`M ${points[0]!.x} ${points[0]!.y}`];
  for (let i = 0; i < points.length - 1; i++) {
    const previous = points[Math.max(0, i - 1)]!;
    const current = points[i]!;
    const next = points[i + 1]!;
    const after = points[Math.min(points.length - 1, i + 2)]!;
    const control1 = { x: current.x + (next.x - previous.x) / 6, y: current.y + (next.y - previous.y) / 6 };
    const control2 = { x: next.x - (after.x - current.x) / 6, y: next.y - (after.y - current.y) / 6 };
    path.push(`C ${control1.x} ${control1.y} ${control2.x} ${control2.y} ${next.x} ${next.y}`);
  }
  return path.join(" ");
}

/** 柱形：顶部 4px 圆角、底部方角，从基线生长。 */
function barPath(x: number, width: number, y: number, baseline: number) {
  const radius = Math.min(4, width / 2, Math.max(0, baseline - y));
  return `M ${x} ${baseline} L ${x} ${y + radius} Q ${x} ${y} ${x + radius} ${y} L ${x + width - radius} ${y} Q ${x + width} ${y} ${x + width} ${y + radius} L ${x + width} ${baseline} Z`;
}

/** 示意线：对缺少记录的日子做邻域插值，仅用于示意形状，不进入 tooltip 数值。 */
function schematicValues(series: DayPoint[]) {
  const known = series.map((point) => point.files);
  return series.map((point, index) => {
    if (point.files !== null) return point.files;
    for (let offset = 1; offset < series.length; offset++) {
      const before = known[index - offset];
      const after = known[index + offset];
      if (before !== null && after !== undefined && after !== null) return (before + after) / 2;
      if (before !== null && before !== undefined) return before;
      if (after !== null && after !== undefined) return after;
    }
    return 0;
  });
}

const RANGE_OPTIONS = [
  { days: 7, label: "近7天" },
  { days: 14, label: "近14天" },
] as const;

export function ActivityTrend({ sources, briefs, today }: {
  sources: SourceItem[];
  briefs: Brief[];
  today: Date;
}) {
  const [rangeDays, setRangeDays] = useState(7);
  const [active, setActive] = useState<number | null>(null);
  const activeFromKeyboard = useRef(false);
  const frame = useRef<HTMLDivElement>(null);

  const series = useMemo(() => activitySeries(sources, briefs, rangeDays, today), [sources, briefs, rangeDays, today]);
  const schematic = useMemo(() => (needsSchematic(series) ? schematicValues(series) : null), [series]);
  const peak = Math.max(1, ...series.map((point) => Math.max(point.files ?? 0, point.briefs)));
  const max = niceMax(peak);
  const step = PLOT_W / series.length;
  const baseline = H - MARGIN.bottom;
  const xFor = (index: number) => MARGIN.left + step * index + step / 2;
  const yFor = (value: number) => MARGIN.top + PLOT_H * (1 - value / max);
  const barWidth = Math.min(24, Math.max(8, step * 0.42));

  const briefPoints = series.map((point, index) => ({ x: xFor(index), y: yFor(point.briefs) }));
  const ticks = [...new Set([max, Math.round(max / 2), 0])];
  const gridY = ticks.map((value) => yFor(value));

  const activePoint = active !== null ? series[active] : undefined;
  const schematicLine = schematic ? smoothPath(schematic.map((value, index) => ({ x: xFor(index), y: yFor(value) }))) : "";

  function indexFromPointer(event: React.PointerEvent) {
    const rect = frame.current?.getBoundingClientRect();
    if (!rect || !rect.width) return null;
    const x = ((event.clientX - rect.left) / rect.width) * W;
    const index = Math.round((x - MARGIN.left - step / 2) / step);
    return Math.max(0, Math.min(series.length - 1, index));
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const current = active ?? series.length - 1;
    const keys: Record<string, number> = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: series.length - 1 };
    if (event.key in keys) {
      event.preventDefault();
      activeFromKeyboard.current = true;
      setActive(Math.max(0, Math.min(series.length - 1, keys[event.key]!)));
    }
  }

  const liveText = activePoint
    ? activePoint.files === null
      ? `${activePoint.key}：缺少文件时间记录${activePoint.briefs ? `，完成简报 ${activePoint.briefs} 份` : "，无完成的简报"}`
      : `${activePoint.key}：资料文件约 ${activePoint.files} 份（按文件时间估算），完成简报 ${activePoint.briefs} 份`
    : "";

  return (
    <div className="dashboard-trend-chart">
      <div className="dashboard-trend-toolbar">
        <div className="dashboard-legend" aria-hidden="true">
          <span className="dashboard-legend-item"><span className="dashboard-swatch" style={{ background: CHART_COLORS.mid }} />资料文件 · 按文件时间估算</span>
          <span className="dashboard-legend-item"><span className="dashboard-swatch dashboard-swatch-line" style={{ background: CHART_COLORS.ink }} />完成简报</span>
          {schematic && <span className="dashboard-legend-item"><span className="dashboard-swatch dashboard-swatch-dashed" style={{ background: CHART_COLORS.soft }} />缺少历史 · 示意</span>}
        </div>
        <div className="dashboard-range" role="group" aria-label="活跃度时间范围">
          {RANGE_OPTIONS.map(({ days, label }) => (
            <button key={days} type="button" aria-pressed={rangeDays === days} onClick={() => { setRangeDays(days); setActive(null); }}>{label}</button>
          ))}
        </div>
      </div>
      <div
        ref={frame}
        className="dashboard-trend-frame"
        tabIndex={0}
        role="application"
        aria-label={`活跃度趋势，最近 ${rangeDays} 天。柱形为按文件时间估算的资料文件数，折线为完成简报数；用左右方向键逐日查看。`}
        onKeyDown={onKeyDown}
        onBlur={() => setActive(null)}
        onPointerMove={(event) => { activeFromKeyboard.current = false; setActive(indexFromPointer(event)); }}
        onPointerLeave={() => { if (!activeFromKeyboard.current) setActive(null); }}
      >
        <svg viewBox={`0 0 ${W} ${H}`} className="dashboard-trend-svg" role="img"
          aria-label={`最近 ${rangeDays} 天：资料文件合计 ${series.reduce((sum, point) => sum + (point.files ?? 0), 0)} 份（按文件时间估算），完成简报 ${series.reduce((sum, point) => sum + point.briefs, 0)} 份。`}>
          {gridY.map((y, index) => <g key={index}>
            <line x1={MARGIN.left} x2={W - MARGIN.right} y1={y} y2={y} stroke={CHART_COLORS.faint} strokeDasharray="3 4" strokeWidth={1} />
            <text x={MARGIN.left - 8} y={y + 4} textAnchor="end" className="dashboard-axis-text">{ticks[index]}</text>
          </g>)}
          {series.map((point, index) => (index % (rangeDays > 7 ? 2 : 1) === 0 || index === series.length - 1) &&
            <text key={point.key} x={xFor(index)} y={H - 8} textAnchor="middle" className="dashboard-axis-text">{point.label}</text>)}
          {series.map((point, index) => point.files !== null &&
            <path key={`bar-${point.key}`} d={barPath(xFor(index) - barWidth / 2, barWidth, yFor(point.files), baseline)} fill={CHART_COLORS.mid} />)}
          {schematicLine && <path d={schematicLine} fill="none" stroke={CHART_COLORS.soft} strokeWidth={2} strokeDasharray="5 4" strokeLinecap="round" aria-hidden="true" />}
          <path d={smoothPath(briefPoints)} fill="none" stroke={CHART_COLORS.ink} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          {series.map((point, index) => point.briefs > 0 &&
            <circle key={`dot-${point.key}`} cx={xFor(index)} cy={yFor(point.briefs)} r={4} fill={CHART_COLORS.ink} stroke="#fff" strokeWidth={2} />)}
          {active !== null && <line x1={xFor(active)} x2={xFor(active)} y1={MARGIN.top} y2={baseline} stroke={CHART_COLORS.soft} strokeWidth={1} />}
        </svg>
        {activePoint && active !== null &&
          <div className="dashboard-tooltip" role="presentation" style={{ left: `${(xFor(active) / W) * 100}%` }}>
            <p className="dashboard-tooltip-date">{activePoint.key}</p>
            <p className="dashboard-tooltip-row">
              <span className="dashboard-tooltip-key" style={{ background: CHART_COLORS.mid }} />
              <strong>{activePoint.files ?? "—"}</strong>资料文件
              <small>{activePoint.files === null ? "缺少文件时间记录" : "按文件时间估算"}</small>
            </p>
            <p className="dashboard-tooltip-row">
              <span className="dashboard-tooltip-key" style={{ background: CHART_COLORS.ink }} />
              <strong>{activePoint.briefs}</strong>完成简报
            </p>
          </div>}
        <p role="status" className="sr-only">{liveText}</p>
      </div>
    </div>
  );
}
