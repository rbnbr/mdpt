// Hand-written SVG charts: sparkline, multi-line time series, scatter with Pareto front and
// the convergence chart. Marks follow one spec: 2px lines, hairline grid, 8px markers with a
// surface ring, values in tooltips and tables rather than on every point.
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { compact, DAY, fmtDay, fmtValue, startOfDay, type HistoryPoint } from "./model.ts";

export const SERIES = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)", "var(--s7)", "var(--s8)"];

export function useWidth<T extends HTMLElement>(fallback = 640): [RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setWidth(Math.max(0, Math.floor(element.clientWidth)));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function niceTicks(min: number, max: number, count = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) {
    const pad = Math.abs(min) * 0.1 || 1;
    min -= pad;
    max += pad;
  }
  const raw = (max - min) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / magnitude;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * magnitude;
  const ticks: number[] = [];
  for (let v = Math.floor(min / step) * step; v <= max + step * 0.999; v += step) ticks.push(Number(v.toPrecision(12)));
  if (ticks.at(-1)! < max) ticks.push(Number((ticks.at(-1)! + step).toPrecision(12)));
  return ticks;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Calendar-aligned ticks with at least ~64px between labels. */
export function timeTicks(t0: number, t1: number, width: number): { t: number; label: string; major?: boolean }[] {
  const pxPerDay = width / Math.max(1, (t1 - t0) / DAY);
  const ticks: { t: number; label: string; major?: boolean }[] = [];
  const start = new Date(startOfDay(t0));
  if (pxPerDay * 30 < 70) {
    const months = pxPerDay * 30 < 24 ? 3 : 1;
    const d = new Date(start.getFullYear(), start.getMonth() + 1, 1);
    while (d.getMonth() % months) d.setMonth(d.getMonth() + 1);
    for (; d.getTime() <= t1; d.setMonth(d.getMonth() + months)) {
      ticks.push({
        t: d.getTime(),
        label: d.getMonth() === 0 ? String(d.getFullYear()) : MONTHS[d.getMonth()]!,
        major: d.getMonth() === 0,
      });
    }
    return ticks;
  }
  const step = pxPerDay >= 64 ? 1 : pxPerDay >= 32 ? 2 : pxPerDay >= 9.5 ? 7 : 14;
  const d = new Date(start);
  if (step >= 7) while (d.getDay() !== 1) d.setDate(d.getDate() + 1);
  for (; d.getTime() <= t1; d.setDate(d.getDate() + step)) {
    if (d.getTime() < t0) continue;
    ticks.push({
      t: d.getTime(),
      label: `${d.getDate()} ${MONTHS[d.getMonth()]}`,
      major: d.getDate() <= step,
    });
  }
  return ticks;
}

export function Sparkline({
  values,
  width = 96,
  height = 26,
  target,
  label,
}: {
  values: number[];
  width?: number;
  height?: number;
  target?: number;
  label: string;
}) {
  if (values.length < 2) return <svg className="spark" width={width} height={height} aria-label={`${label}: not enough data`} role="img" />;
  const all = target === undefined ? values : [...values, target];
  const min = Math.min(...all);
  const max = Math.max(...all);
  const x = (i: number) => 3 + (i / (values.length - 1)) * (width - 6);
  const y = (v: number) => (max === min ? height / 2 : height - 4 - ((v - min) / (max - min)) * (height - 8));
  const path = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  return (
    <svg className="spark" width={width} height={height} role="img" aria-label={`${label}: ${values.length} points, last ${fmtValue(values.at(-1))}`}>
      {target !== undefined && <line x1={0} x2={width} y1={y(target)} y2={y(target)} className="target-line" />}
      <path d={path} fill="none" stroke="var(--ink-3)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(values.length - 1)} cy={y(values.at(-1)!)} r="3.5" fill="var(--s1)" stroke="var(--surface)" strokeWidth="1.5" />
    </svg>
  );
}

function Tooltip({ x, y, width, children }: { x: number; y: number; width: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 160, h: 40 });
  useLayoutEffect(() => {
    if (ref.current) setSize({ w: ref.current.offsetWidth, h: ref.current.offsetHeight });
  }, [children]);
  const left = x + 14 + size.w > width ? Math.max(0, x - 14 - size.w) : x + 14;
  return (
    <div ref={ref} className="tooltip" style={{ left, top: Math.max(0, y - size.h / 2) }} role="status">
      {children}
    </div>
  );
}

export interface LineSeries {
  key: string;
  label: string;
  color: string;
  points: { t: number; v: number }[];
  /** Separate runs (for example item experiments) drawn as hollow markers, not joined to the line. */
  marks?: { t: number; v: number; note?: string }[];
}

export function Legend({ entries, shape = "line" }: { entries: { key: string; label: string; color: string }[]; shape?: "line" | "rect" | "dot" }) {
  return (
    <ul className="legend">
      {entries.map((e) => (
        <li key={e.key}>
          <span className={`key key-${shape}`} style={{ background: e.color }} aria-hidden="true" />
          {e.label}
        </li>
      ))}
    </ul>
  );
}

interface LineChartProps {
  series: LineSeries[];
  yLabel: string;
  unit?: string;
  target?: number;
  height?: number;
  t0?: number;
  t1?: number;
  minWidth?: number;
  ariaLabel: string;
}

export function LineChart({ series, yLabel, unit, target, height = 240, t0, t1, minWidth = 360, ariaLabel }: LineChartProps) {
  const [ref, measuredWidth] = useWidth<HTMLDivElement>();
  const width = Math.max(minWidth, measuredWidth);
  const [hover, setHover] = useState<number | undefined>();
  const margin = { l: 46, r: target === undefined ? 18 : 64, t: 22, b: 30 };
  const all = series.flatMap((s) => [...s.points, ...(s.marks ?? [])]);
  const times = useMemo(() => [...new Set(all.map((p) => p.t))].sort((a, b) => a - b), [series]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!all.length)
    return (
      <div ref={ref} className="chart-empty">
        No measurements yet.
      </div>
    );
  const first = Math.min(...all.map((p) => p.t));
  const last = Math.max(...all.map((p) => p.t));
  // Measurements within two days get three days of axis around them, so it still shows dates.
  const pad = last - first < 2 * DAY ? (3 * DAY - (last - first)) / 2 : 0;
  const start = t0 ?? first - pad;
  const end = t1 ?? last + pad;
  const values = all.map((p) => p.v).concat(target === undefined ? [] : [target]);
  const ticks = niceTicks(Math.min(...values), Math.max(...values), 5);
  const lo = ticks[0]!;
  const hi = ticks.at(-1)!;
  const plotW = width - margin.l - margin.r;
  const plotH = height - margin.t - margin.b;
  const x = (t: number) => margin.l + (end === start ? plotW / 2 : ((t - start) / (end - start)) * plotW);
  const y = (v: number) => margin.t + plotH - ((v - lo) / (hi - lo || 1)) * plotH;
  const xTicks = timeTicks(start, end, plotW);
  const hoverT = hover === undefined ? undefined : times[hover];
  const asOf = (s: LineSeries, t: number) => {
    let found: { t: number; v: number } | undefined;
    for (const p of s.points) if (p.t <= t) found = p;
    return found;
  };
  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const t = start + ((event.clientX - box.left) / box.width) * (end - start);
    let best = 0;
    for (let i = 0; i < times.length; i++) if (Math.abs(times[i]! - t) < Math.abs(times[best]! - t)) best = i;
    setHover(best);
  };
  return (
    <div ref={ref} className="chart">
      <div className="chart-scroll">
        <svg width={width} height={height} role="img" aria-label={ariaLabel}>
          <text x={margin.l} y={12} className="axis-title">
            {yLabel}
          </text>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={margin.l} x2={width - margin.r} y1={y(v)} y2={y(v)} className="grid" />
              <text x={margin.l - 6} y={y(v) + 4} textAnchor="end" className="tick">
                {compact(v)}
              </text>
            </g>
          ))}
          {xTicks.map((tick) => (
            <text key={tick.t} x={x(tick.t)} y={height - margin.b + 16} textAnchor="middle" className="tick">
              {tick.label}
            </text>
          ))}
          <line x1={margin.l} x2={width - margin.r} y1={margin.t + plotH} y2={margin.t + plotH} className="axis" />
          <text x={width - margin.r} y={height - 2} textAnchor="end" className="axis-title">
            date
          </text>
          {target !== undefined && (
            <g>
              <line x1={margin.l} x2={width - margin.r + 4} y1={y(target)} y2={y(target)} className="target-line" />
              <text x={width - margin.r + 8} y={y(target) - 2} className="target-label">
                target
              </text>
              <text x={width - margin.r + 8} y={y(target) + 11} className="target-label">
                {fmtValue(target, unit)}
              </text>
            </g>
          )}
          {series.map((s) => (
            <g key={s.key}>
              <path
                d={s.points.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join("")}
                fill="none"
                stroke={s.color}
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {s.points.length === 1 && <circle cx={x(s.points[0]!.t)} cy={y(s.points[0]!.v)} r="4" fill={s.color} stroke="var(--surface)" strokeWidth="2" />}
              {(s.marks ?? []).map((m, i) => (
                <circle key={i} cx={x(m.t)} cy={y(m.v)} r="3.5" fill="var(--surface)" stroke={s.color} strokeWidth="2" />
              ))}
            </g>
          ))}
          {hoverT !== undefined && (
            <g pointerEvents="none">
              <line x1={x(hoverT)} x2={x(hoverT)} y1={margin.t} y2={margin.t + plotH} className="crosshair" />
              {series.map((s) => {
                const p = asOf(s, hoverT);
                return p ? <circle key={s.key} cx={x(p.t)} cy={y(p.v)} r="4" fill={s.color} stroke="var(--surface)" strokeWidth="2" /> : null;
              })}
            </g>
          )}
          <rect
            x={margin.l}
            y={margin.t}
            width={plotW}
            height={plotH}
            fill="transparent"
            onPointerMove={onMove}
            onPointerLeave={() => setHover(undefined)}
            tabIndex={0}
            onFocus={() => setHover(times.length - 1)}
            onBlur={() => setHover(undefined)}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") setHover((h) => Math.max(0, (h ?? times.length) - 1));
              if (e.key === "ArrowRight") setHover((h) => Math.min(times.length - 1, (h ?? -1) + 1));
            }}
            aria-label="Move with arrow keys to read values"
          />
        </svg>
        {hoverT !== undefined && (
          <Tooltip x={x(hoverT)} y={margin.t + 30} width={width}>
            <div className="tooltip-title">{fmtDay(hoverT, true)}</div>
            {series
              .map((s) => ({ s, p: asOf(s, hoverT) }))
              .filter((r) => r.p)
              .sort((a, b) => a.p!.v - b.p!.v)
              .slice(0, 10)
              .map(({ s, p }) => (
                <div key={s.key} className="tooltip-row">
                  <span className="key key-line" style={{ background: s.color }} />
                  <strong>{fmtValue(p!.v, unit)}</strong>
                  <span className="muted">{s.label}</span>
                  {p!.t !== hoverT && <span className="muted"> ({fmtDay(p!.t)})</span>}
                </div>
              ))}
            {series.flatMap((s) =>
              (s.marks ?? [])
                .filter((m) => m.t === hoverT)
                .map((m, i) => (
                  <div key={`${s.key}m${i}`} className="tooltip-row">
                    <span className="key key-ring" style={{ borderColor: s.color }} />
                    <strong>{fmtValue(m.v, unit)}</strong>
                    <span className="muted">
                      {s.label}
                      {m.note ? ` · ${m.note}` : ""}
                    </span>
                  </div>
                )),
            )}
          </Tooltip>
        )}
      </div>
    </div>
  );
}

export interface ScatterPoint {
  key: string;
  x: number;
  y: number;
  label: string;
  detail?: string;
  front: boolean;
}

interface ScatterProps {
  points: ScatterPoint[];
  xLabel: string;
  yLabel: string;
  xUnit?: string;
  yUnit?: string;
  betterX: "lower" | "higher" | "none";
  betterY: "lower" | "higher" | "none";
  height?: number;
  onSelect?: (point: ScatterPoint) => void;
}

export function ScatterChart({ points, xLabel, yLabel, xUnit, yUnit, betterX, betterY, height = 320, onSelect }: ScatterProps) {
  const [ref, measuredWidth] = useWidth<HTMLDivElement>();
  const width = Math.max(340, measuredWidth);
  const [hover, setHover] = useState<number | undefined>();
  if (!points.length)
    return (
      <div ref={ref} className="chart-empty">
        No subject and case has values for both metrics.
      </div>
    );
  const margin = { l: 50, r: 24, t: 24, b: 40 };
  const xs = niceTicks(Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x)), 6);
  const ys = niceTicks(Math.min(...points.map((p) => p.y)), Math.max(...points.map((p) => p.y)), 5);
  const plotW = width - margin.l - margin.r;
  const plotH = height - margin.t - margin.b;
  const x = (v: number) => margin.l + ((v - xs[0]!) / (xs.at(-1)! - xs[0]! || 1)) * plotW;
  const y = (v: number) => margin.t + plotH - ((v - ys[0]!) / (ys.at(-1)! - ys[0]! || 1)) * plotH;
  const sx = betterX === "higher" ? -1 : 1;
  const sy = betterY === "higher" ? -1 : 1;
  const front = points.filter((p) => p.front).sort((a, b) => sx * a.x - sx * b.x || sy * b.y - sy * a.y);
  let step = "";
  front.forEach((p, i) => {
    step += i === 0 ? `M${x(p.x)},${y(p.y)}` : `H${x(p.x)}V${y(p.y)}`;
  });
  const arrowX = betterX === "lower" ? "← better" : betterX === "higher" ? "better →" : "";
  const arrowY = betterY === "lower" ? "↓ better" : betterY === "higher" ? "↑ better" : "";
  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const svg = event.currentTarget.ownerSVGElement!.getBoundingClientRect();
    const px = event.clientX - svg.left;
    const py = event.clientY - svg.top;
    let bestIndex: number | undefined;
    let bestDistance = 24;
    points.forEach((p, i) => {
      const d = Math.hypot(x(p.x) - px, y(p.y) - py);
      if (d < bestDistance) {
        bestDistance = d;
        bestIndex = i;
      }
    });
    setHover(bestIndex);
  };
  const hovered = hover === undefined ? undefined : points[hover];
  const ordered = [...points.map((p, i) => ({ p, i }))].sort((a, b) => Number(a.p.front) - Number(b.p.front));
  return (
    <div ref={ref} className="chart">
      <div className="chart-scroll">
        <svg width={width} height={height} role="img" aria-label={`Scatter of ${yLabel} against ${xLabel}; ${front.length} points on the Pareto front`}>
          <text x={margin.l} y={13} className="axis-title">
            {yLabel} {arrowY && <tspan className="better-hint">{arrowY}</tspan>}
          </text>
          {ys.map((v) => (
            <g key={`y${v}`}>
              <line x1={margin.l} x2={width - margin.r} y1={y(v)} y2={y(v)} className="grid" />
              <text x={margin.l - 6} y={y(v) + 4} textAnchor="end" className="tick">
                {compact(v)}
              </text>
            </g>
          ))}
          {xs.map((v) => (
            <g key={`x${v}`}>
              <line x1={x(v)} x2={x(v)} y1={margin.t} y2={margin.t + plotH} className="grid" />
              <text x={x(v)} y={margin.t + plotH + 16} textAnchor="middle" className="tick">
                {compact(v)}
              </text>
            </g>
          ))}
          <line x1={margin.l} x2={width - margin.r} y1={margin.t + plotH} y2={margin.t + plotH} className="axis" />
          <text x={width - margin.r} y={height - 4} textAnchor="end" className="axis-title">
            {arrowX && <tspan className="better-hint">{arrowX} </tspan>}
            {xLabel}
          </text>
          {front.length > 1 && <path d={step} fill="none" stroke="var(--s1)" strokeWidth="1.5" strokeOpacity="0.55" />}
          {ordered.map(({ p, i }) => (
            <circle
              key={p.key}
              cx={x(p.x)}
              cy={y(p.y)}
              r={p.front ? 5 : 4}
              fill={p.front ? "var(--s1)" : "var(--ink-4)"}
              stroke={hover === i ? "var(--ink-1)" : "var(--surface)"}
              strokeWidth="2"
            />
          ))}
          {front.map((p) => {
            const right = x(p.x) + 8 + p.label.length * 6.2 < width - margin.r;
            return (
              <text key={`l${p.key}`} x={right ? x(p.x) + 8 : x(p.x) - 8} y={y(p.y) - 7} textAnchor={right ? "start" : "end"} className="point-label">
                {p.label}
              </text>
            );
          })}
          <rect
            x={margin.l - 12}
            y={margin.t - 12}
            width={plotW + 24}
            height={plotH + 24}
            fill="transparent"
            onPointerMove={onMove}
            onPointerLeave={() => setHover(undefined)}
            onClick={() => hovered && onSelect?.(hovered)}
            style={{ cursor: hovered && onSelect ? "pointer" : "default" }}
          />
        </svg>
        {hovered && (
          <Tooltip x={x(hovered.x)} y={y(hovered.y)} width={width}>
            <div className="tooltip-title">{hovered.label}</div>
            {hovered.detail && <div className="muted">{hovered.detail}</div>}
            <div className="tooltip-row">
              <strong>{fmtValue(hovered.y, yUnit)}</strong>
              <span className="muted">{yLabel}</span>
            </div>
            <div className="tooltip-row">
              <strong>{fmtValue(hovered.x, xUnit)}</strong>
              <span className="muted">{xLabel}</span>
            </div>
            <div className="muted">{hovered.front ? "on the Pareto front" : "dominated"}</div>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

interface Week {
  t: number;
  created: number;
  closed: number;
  open: number;
}

function weekly(history: HistoryPoint[]): Week[] {
  const weeks = new Map<number, Week>();
  for (const point of history) {
    const d = new Date(`${point.date}T00:00:00`);
    const monday = new Date(d);
    monday.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const key = monday.getTime();
    const week = weeks.get(key) ?? { t: key, created: 0, closed: 0, open: 0 };
    week.created += point.created;
    week.closed += point.closed;
    week.open = point.open;
    weeks.set(key, week);
  }
  return [...weeks.values()].sort((a, b) => a.t - b.t);
}

/** Open work over time above, created and closed per week below, on one shared time axis. */
export function ConvergenceChart({ history, height = 230 }: { history: HistoryPoint[]; height?: number }) {
  const [ref, measuredWidth] = useWidth<HTMLDivElement>();
  const width = Math.max(360, measuredWidth);
  const [hover, setHover] = useState<number | undefined>();
  const weeks = useMemo(() => weekly(history), [history]);
  if (history.length < 2)
    return (
      <div ref={ref} className="chart-empty">
        Not enough history yet.
      </div>
    );
  const margin = { l: 40, r: 14, t: 20, b: 26 };
  const gap = 26;
  const topH = Math.round((height - margin.t - margin.b - gap) * 0.58);
  const botH = height - margin.t - margin.b - gap - topH;
  const t0 = new Date(`${history[0]!.date}T00:00:00`).getTime();
  const t1 = new Date(`${history.at(-1)!.date}T00:00:00`).getTime() + DAY;
  const plotW = width - margin.l - margin.r;
  const x = (t: number) => margin.l + ((t - t0) / (t1 - t0)) * plotW;
  const openTicks = niceTicks(0, Math.max(1, ...history.map((p) => p.open)), 3);
  const yTop = (v: number) => margin.t + topH - (v / openTicks.at(-1)!) * topH;
  const maxWeek = Math.max(1, ...weeks.map((w) => Math.max(w.created, w.closed)));
  const weekTicks = niceTicks(0, maxWeek, 2);
  const wMax = weekTicks.at(-1)!;
  const baseY = margin.t + topH + gap + botH / 2;
  const yBar = (v: number) => (v / wMax) * (botH / 2);
  const area =
    `M${x(t0)},${yTop(0)}` +
    history.map((p) => `L${x(new Date(`${p.date}T00:00:00`).getTime() + DAY / 2).toFixed(1)},${yTop(p.open).toFixed(1)}`).join("") +
    `L${x(t1)},${yTop(history.at(-1)!.open)}L${x(t1)},${yTop(0)}Z`;
  const line = history.map((p, i) => `${i ? "L" : "M"}${x(new Date(`${p.date}T00:00:00`).getTime() + DAY / 2).toFixed(1)},${yTop(p.open).toFixed(1)}`).join("");
  const barW = Math.max(2, Math.min(18, (7 * DAY * plotW) / (t1 - t0) - 4));
  const xTicks = timeTicks(t0, t1, plotW);
  const hovered = hover === undefined ? undefined : weeks[hover];
  const onMove = (event: React.PointerEvent<SVGRectElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const t = t0 + ((event.clientX - box.left) / box.width) * (t1 - t0);
    let best = 0;
    weeks.forEach((w, i) => {
      if (Math.abs(w.t + 3.5 * DAY - t) < Math.abs(weeks[best]!.t + 3.5 * DAY - t)) best = i;
    });
    setHover(best);
  };
  return (
    <div ref={ref} className="chart">
      <Legend
        entries={[
          {
            key: "open",
            label: "open goals and issues",
            color: "var(--ink-2)",
          },
          { key: "created", label: "created per week", color: "var(--s1)" },
          { key: "closed", label: "closed per week", color: "var(--s2)" },
        ]}
        shape="rect"
      />
      <div className="chart-scroll">
        <svg width={width} height={height} role="img" aria-label="Open work over time with items created and closed per week">
          <text x={margin.l} y={12} className="axis-title">
            open items
          </text>
          {openTicks.map((v) => (
            <g key={`o${v}`}>
              <line x1={margin.l} x2={width - margin.r} y1={yTop(v)} y2={yTop(v)} className="grid" />
              <text x={margin.l - 6} y={yTop(v) + 4} textAnchor="end" className="tick">
                {compact(v)}
              </text>
            </g>
          ))}
          <path d={area} fill="var(--ink-2)" opacity="0.07" />
          <path d={line} fill="none" stroke="var(--ink-2)" strokeWidth="2" strokeLinejoin="round" />
          <text x={margin.l} y={margin.t + topH + gap - 6} className="axis-title">
            per week: created ▲ closed ▼
          </text>
          {[-wMax, 0, wMax].map((v) => (
            <g key={`w${v}`}>
              <line x1={margin.l} x2={width - margin.r} y1={baseY - yBar(v)} y2={baseY - yBar(v)} className={v === 0 ? "axis" : "grid"} />
              <text x={margin.l - 6} y={baseY - yBar(v) + 4} textAnchor="end" className="tick">
                {Math.abs(v)}
              </text>
            </g>
          ))}
          {weeks.map((w, i) => {
            const cx = x(w.t + 3.5 * DAY);
            const up = yBar(w.created);
            const down = yBar(w.closed);
            return (
              <g key={w.t} opacity={hover === undefined || hover === i ? 1 : 0.55}>
                {w.created > 0 && <path d={barPath(cx - barW / 2, baseY - 1, barW, up, "up")} fill="var(--s1)" />}
                {w.closed > 0 && <path d={barPath(cx - barW / 2, baseY + 1, barW, down, "down")} fill="var(--s2)" />}
              </g>
            );
          })}
          {xTicks.map((tick) => (
            <text key={tick.t} x={x(tick.t)} y={height - 8} textAnchor="middle" className="tick">
              {tick.label}
            </text>
          ))}
          {hovered && <line x1={x(hovered.t + 3.5 * DAY)} x2={x(hovered.t + 3.5 * DAY)} y1={margin.t} y2={baseY + botH / 2} className="crosshair" />}
          <rect
            x={margin.l}
            y={margin.t}
            width={plotW}
            height={height - margin.t - margin.b}
            fill="transparent"
            onPointerMove={onMove}
            onPointerLeave={() => setHover(undefined)}
          />
        </svg>
        {hovered && (
          <Tooltip x={x(hovered.t + 3.5 * DAY)} y={margin.t + topH} width={width}>
            <div className="tooltip-title">Week of {fmtDay(hovered.t, true)}</div>
            <div className="tooltip-row">
              <span className="key key-rect" style={{ background: "var(--ink-2)" }} />
              <strong>{hovered.open}</strong> <span className="muted">open at week end</span>
            </div>
            <div className="tooltip-row">
              <span className="key key-rect" style={{ background: "var(--s1)" }} />
              <strong>{hovered.created}</strong> <span className="muted">created</span>
            </div>
            <div className="tooltip-row">
              <span className="key key-rect" style={{ background: "var(--s2)" }} />
              <strong>{hovered.closed}</strong> <span className="muted">closed</span>
            </div>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

/** Bar with a 4px rounded data end and a square base. */
function barPath(x: number, base: number, width: number, length: number, direction: "up" | "down" | "right"): string {
  const r = Math.min(4, width / 2, length);
  if (direction === "up") {
    const top = base - length;
    return `M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + width - r}Q${x + width},${top} ${x + width},${top + r}V${base}Z`;
  }
  if (direction === "down") {
    const bottom = base + length;
    return `M${x},${base}V${bottom - r}Q${x},${bottom} ${x + r},${bottom}H${x + width - r}Q${x + width},${bottom} ${x + width},${bottom - r}V${base}Z`;
  }
  const end = x + length;
  return `M${x},${base}H${end - r}Q${end},${base} ${end},${base + r}V${base + width - r}Q${end},${base + width} ${end - r},${base + width}H${x}Z`;
}
