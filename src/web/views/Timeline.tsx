// Zoomable, pannable timeline generated from the items: one lane per top-level goal or
// direction and one for the milestones, bars from created (light) and started (solid) to closed
// or today, questions and rules as diamonds, an optional KPI lane, and the convergence chart below.
import { useEffect, useMemo, useRef, useState } from "react";
import { ConvergenceChart, timeTicks, useWidth } from "../charts.tsx";
import { inline } from "../markdown.tsx";
import {
  DAY,
  fmtDay,
  fmtTime,
  fmtValue,
  isDirection,
  isLive,
  isMilestone,
  isResolved,
  isWork,
  matchesText,
  measured,
  isBetter,
  startOfDay,
  statusLabel,
  time,
  tone,
  type ItemView,
  type Model,
} from "../model.ts";
import { Card, Empty, StatusIcon, useNav } from "../ui.tsx";

const ROW = 18;
const BAR = 10;
const LANE_PAD = 6;

interface Bar {
  item: ItemView;
  start: number;
  started?: number;
  end: number;
  open: boolean;
  row: number;
  label: string;
  /** Labels sit right of the bar, inside its start (long bars at the right edge) or left of it. */
  place: "right" | "inside" | "left";
}

function shortTitle(title: string): string {
  return title.length > 32 ? `${title.slice(0, 31)}…` : title;
}

interface Lane {
  key: string;
  root?: ItemView;
  title: string;
  items: ItemView[];
  live: number;
  done: number;
  start: number;
}

function laneOf(model: Model, item: ItemView): ItemView | undefined {
  const root = model.root(item);
  return root.id === item.id && item.type === "issue" ? undefined : root;
}

function pack(items: ItemView[], now: number, x: (t: number) => number, plotW: number, labels: boolean): { bars: Bar[]; rows: number } {
  const ends: number[] = [];
  const bars: Bar[] = [];
  const sorted = [...items].sort((a, b) => (time(a.created) ?? 0) - (time(b.created) ?? 0));
  for (const item of sorted) {
    const start = time(item.created) ?? now;
    const closed = item.closed ? time(item.closed) : undefined;
    const end = Math.max(start + DAY, closed !== undefined ? closed + DAY : now);
    const started = item.started ? time(item.started) : undefined;
    const label = shortTitle(item.title);
    const labelW = labels ? label.length * 6 + 10 : 4;
    const barLeft = x(start);
    const barRight = x(end);
    let place: Bar["place"] = "right";
    let left = barLeft;
    let right = barRight + labelW;
    if (labels && right > plotW) {
      if (barRight - barLeft >= labelW + 6) {
        place = "inside";
        right = barRight;
      } else if (barLeft - labelW >= 0) {
        place = "left";
        left = barLeft - labelW;
        right = barRight;
      }
    }
    let row = ends.findIndex((e) => e + 3 <= left);
    if (row < 0) {
      row = ends.length;
      ends.push(right);
    } else ends[row] = right;
    bars.push({
      item,
      start,
      started,
      end,
      open: closed === undefined,
      row,
      label,
      place,
    });
  }
  return { bars, rows: Math.max(1, ends.length) };
}

interface Hover {
  x: number;
  y: number;
  item: ItemView;
}

export function Timeline({ model }: { model: Model }) {
  const { open, selected } = useNav();
  const [scrollRef, viewWidth] = useWidth<HTMLDivElement>(900);
  // Narrow screens start zoomed in at the recent weeks; wide ones fit the whole span.
  const [zoom, setZoom] = useState<number | "fit">(() => (typeof window !== "undefined" && window.innerWidth < 700 ? 7 : "fit"));
  const [labels, setLabels] = useState(true);
  const [liveOnly, setLiveOnly] = useState(false);
  const [text, setText] = useState("");
  const [kpi, setKpi] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string> | undefined>();
  const [hover, setHover] = useState<Hover | undefined>();
  const drag = useRef<{ x: number; left: number } | undefined>(undefined);
  const now = model.now.getTime();
  const labelW = viewWidth < 560 ? 116 : 210;

  const work = model.snap.items.filter((i) => isWork(i) || isDirection(i));
  // Questions sit where they were answered (or asked, while open), rules where they were set.
  const decisions = model.snap.items.filter((i) => i.lifecycle === "question" || i.lifecycle === "rule");
  const t0 = startOfDay(Math.min(now - 14 * DAY, ...model.snap.items.map((i) => time(i.created) ?? now))) - 2 * DAY;
  const t1 = startOfDay(now) + 8 * DAY;
  const days = (t1 - t0) / DAY;
  const fit = Math.max(1.5, (viewWidth - labelW - 8) / days);
  const pxPerDay = zoom === "fit" ? fit : zoom;
  const plotW = Math.ceil(days * pxPerDay);
  const x = (t: number) => ((t - t0) / DAY) * pxPerDay;

  const lanes = useMemo(() => {
    const byKey = new Map<string, Lane>();
    for (const item of work) {
      const milestone = isMilestone(item) && !item.parent;
      const root = milestone ? undefined : laneOf(model, item);
      const key = milestone ? "__milestones" : (root?.id ?? "__loose");
      if (!byKey.has(key))
        byKey.set(key, {
          key,
          root,
          title: milestone ? "Milestones" : (root?.title ?? "Issues without a goal"),
          items: [],
          live: 0,
          done: 0,
          start: time(root?.created) ?? now,
        });
      const lane = byKey.get(key)!;
      if (item.id !== root?.id || item.type === "goal") {
        lane.items.push(item);
        if (isLive(item)) lane.live++;
        else if (item.status === "done") lane.done++;
      }
      lane.start = Math.min(lane.start, time(item.created) ?? now);
    }
    return [...byKey.values()].sort((a, b) => Number(a.key === "__loose") - Number(b.key === "__loose") || a.start - b.start);
  }, [model]); // eslint-disable-line react-hooks/exhaustive-deps

  const isCollapsed = (lane: Lane) => (collapsed ? collapsed.has(lane.key) : lane.live === 0 && lane.items.length > 3);
  const toggleLane = (lane: Lane) =>
    setCollapsed((current) => {
      const next = new Set(current ?? lanes.filter(isCollapsed).map((l) => l.key));
      if (next.has(lane.key)) next.delete(lane.key);
      else next.add(lane.key);
      return next;
    });

  // Ctrl/⌘ + wheel zooms around the pointer; plain wheel scrolls.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const pointer = event.clientX - box.left - labelW + element.scrollLeft;
      const factor = event.deltaY < 0 ? 1.25 : 0.8;
      const next = Math.min(80, Math.max(1, pxPerDay * factor));
      setZoom(next);
      requestAnimationFrame(() => {
        element.scrollLeft = (pointer / pxPerDay) * next - (event.clientX - box.left - labelW);
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [pxPerDay, labelW, scrollRef]);

  const zoomBy = (factor: number) => {
    const element = scrollRef.current;
    const centre = element ? element.scrollLeft + (element.clientWidth - labelW) / 2 : 0;
    const next = Math.min(80, Math.max(1, pxPerDay * factor));
    setZoom(next);
    requestAnimationFrame(() => {
      if (element) element.scrollLeft = (centre / pxPerDay) * next - (element.clientWidth - labelW) / 2;
    });
  };
  const scrollToToday = () => {
    const element = scrollRef.current;
    if (element) element.scrollLeft = x(now) - (element.clientWidth - labelW) * 0.75;
  };
  useEffect(() => {
    if (zoom !== "fit") requestAnimationFrame(scrollToToday);
  }, [zoom === "fit"]); // eslint-disable-line react-hooks/exhaustive-deps

  const ticks = timeTicks(t0, t1, plotW);
  const query = text.trim();
  const dim = (item: ItemView) => (query ? !matchesText(item, query) : false);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest(".bar, .lane-label, button")) return;
    drag.current = { x: event.clientX, left: event.currentTarget.scrollLeft };
  };
  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    event.currentTarget.scrollLeft = drag.current.left - (event.clientX - drag.current.x);
  };
  const endDrag = () => (drag.current = undefined);

  const grid = (height: number) => (
    <g className="tl-grid" aria-hidden="true">
      {ticks.map((tick) => (
        <line key={tick.t} x1={x(tick.t)} x2={x(tick.t)} y1={0} y2={height} className={tick.major ? "grid major" : "grid"} />
      ))}
      <line x1={x(now)} x2={x(now)} y1={0} y2={height} className="today" />
    </g>
  );

  const metric = kpi ? model.metrics.get(kpi) : undefined;
  const kpiLane = (() => {
    if (!metric) return null;
    const rows = measured(model.snap.observations, metric.id);
    if (!rows.length) return null;
    const height = 64;
    const values = rows.map((r) => r.value);
    const lo = Math.min(...values, metric.target ?? Infinity);
    const hi = Math.max(...values, metric.target ?? -Infinity);
    const y = (v: number) => 8 + (1 - (v - lo) / (hi - lo || 1)) * (height - 16);
    let bestSoFar: number | undefined;
    const steps: string[] = [];
    for (const row of rows) {
      if (bestSoFar === undefined || isBetter(metric, row.value, bestSoFar)) {
        const px = x(time(row.t) ?? now);
        steps.push(bestSoFar === undefined ? `M${px},${y(row.value)}` : `H${px}V${y(row.value)}`);
        bestSoFar = row.value;
      }
    }
    if (bestSoFar !== undefined) steps.push(`H${x(now)}`);
    return (
      <div className="tl-lane kpi-lane">
        <div className="lane-label" style={{ width: labelW }}>
          <span className="lane-title">
            <span className="lane-title-text">{metric.name}</span>
          </span>
          <span className="muted small">
            best so far · {fmtValue(lo, metric.unit)}–{fmtValue(hi, metric.unit)}
          </span>
        </div>
        <svg width={plotW} height={height} role="img" aria-label={`${metric.name}: best value so far over time`}>
          {grid(height)}
          {metric.target !== undefined && <line x1={0} x2={plotW} y1={y(metric.target)} y2={y(metric.target)} className="target-line" />}
          {rows.map((r, i) => (
            <circle key={i} cx={x(time(r.t) ?? now)} cy={y(r.value)} r="1.6" fill="var(--ink-4)" />
          ))}
          {metric.better !== "none" && <path d={steps.join("")} fill="none" stroke="var(--s1)" strokeWidth="2" />}
          <text x={4} y={y(hi) + 3} className="tick">
            {fmtValue(hi, metric.unit)}
          </text>
          <text x={4} y={y(lo) + 3} className="tick">
            {fmtValue(lo, metric.unit)}
          </text>
        </svg>
      </div>
    );
  })();

  const decisionLane = decisions.length > 0 && (
    <div className="tl-lane">
      <div className="lane-label" style={{ width: labelW }}>
        <div className="lane-text">
          <span className="lane-title">
            <span className="lane-title-text">Decisions</span>
          </span>
          <span className="muted small">
            {decisions.filter((d) => d.status === "active").length} in force · {decisions.filter((d) => d.status === "proposed").length} open
          </span>
        </div>
      </div>
      <svg width={plotW} height={ROW + LANE_PAD * 2} role="img" aria-label="Questions and rules over time">
        {grid(ROW + LANE_PAD * 2)}
        {decisions.map((d) => {
          const cx = x(time(d.lifecycle === "question" ? (d.closed ?? d.created) : d.created) ?? now);
          const cy = LANE_PAD + ROW / 2;
          const t = tone(d);
          return (
            <g
              key={d.id}
              className={`bar${dim(d) ? " dim" : ""}${selected === d.id ? " selected" : ""}`}
              onClick={() => open(d.id)}
              onPointerMove={(e) => setHover({ x: e.clientX, y: e.clientY, item: d })}
              onPointerLeave={() => setHover(undefined)}
            >
              <rect x={cx - 9} y={cy - 9} width={18} height={18} fill="transparent" />
              <path
                d={`M${cx},${cy - 6}L${cx + 6},${cy}L${cx},${cy + 6}L${cx - 6},${cy}Z`}
                fill={`var(--tone-${t})`}
                stroke="var(--surface)"
                strokeWidth="1.5"
              />
            </g>
          );
        })}
      </svg>
    </div>
  );

  return (
    <div className="timeline">
      <div className="toolbar">
        <div className="button-group" role="group" aria-label="Zoom">
          <button type="button" className="button" onClick={() => zoomBy(0.66)} aria-label="Zoom out">
            −
          </button>
          <button type="button" className="button" onClick={() => setZoom("fit")} aria-pressed={zoom === "fit"}>
            Fit
          </button>
          <button type="button" className="button" onClick={() => zoomBy(1.5)} aria-label="Zoom in">
            +
          </button>
        </div>
        <button type="button" className="button" onClick={scrollToToday}>
          Today
        </button>
        <input type="search" placeholder="Highlight text" value={text} onChange={(e) => setText(e.target.value)} aria-label="Highlight items matching text" />
        <label className="check">
          <input type="checkbox" checked={liveOnly} onChange={(e) => setLiveOnly(e.target.checked)} /> live only
        </label>
        <label className="check">
          <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} /> labels
        </label>
        {model.snap.metrics.length > 0 && (
          <select value={kpi} onChange={(e) => setKpi(e.target.value)} aria-label="KPI lane">
            <option value="">no KPI lane</option>
            {model.snap.metrics.map((m) => (
              <option key={m.id} value={m.id}>
                KPI lane: {m.name}
              </option>
            ))}
          </select>
        )}
        <span className="legend-inline small" aria-label="Legend">
          {(["active", "open", "blocked", "paused", "done", "dropped"] as const).map((t) => (
            <span key={t}>
              <StatusIcon tone={t} /> {t}
            </span>
          ))}
          <span className="muted">light = waiting to start · ctrl+wheel zooms · drag pans</span>
        </span>
      </div>
      <div
        className="tl-scroll"
        ref={scrollRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
        onPointerCancel={endDrag}
      >
        <div className="tl-inner" style={{ width: labelW + plotW }}>
          <div className="tl-axis">
            <div className="lane-label corner" style={{ width: labelW }}>
              <span className="muted small">
                {fmtDay(t0, true)} – {fmtDay(now, true)}
              </span>
            </div>
            <svg width={plotW} height={34} aria-hidden="true">
              {ticks.map((tick) => (
                <text key={tick.t} x={x(tick.t) + 3} y={27} className={tick.major ? "tick major" : "tick"}>
                  {tick.label}
                </text>
              ))}
              <text x={x(now)} y={11} textAnchor="middle" className="today-label">
                today
              </text>
              <line x1={x(now)} x2={x(now)} y1={14} y2={34} className="today" />
            </svg>
          </div>
          {kpiLane}
          {decisionLane}
          {lanes.map((lane) => {
            const items = liveOnly ? lane.items.filter((i) => !isResolved(i)) : lane.items;
            if (!items.length) return null;
            const folded = isCollapsed(lane);
            const { bars, rows } = folded
              ? {
                  bars: pack(items, now, x, plotW, false).bars.map((b) => ({
                    ...b,
                    row: 0,
                  })),
                  rows: 1,
                }
              : pack(items, now, x, plotW, labels);
            const height = rows * ROW + LANE_PAD * 2;
            const rootTone = lane.root ? tone(lane.root) : "open";
            return (
              <div key={lane.key} className={`tl-lane${folded ? " folded" : ""}`}>
                <div className="lane-label" style={{ width: labelW }}>
                  <button
                    type="button"
                    className="caret"
                    onClick={() => toggleLane(lane)}
                    aria-expanded={!folded}
                    aria-label={`${folded ? "Expand" : "Collapse"} lane ${lane.title}`}
                  >
                    {folded ? "▸" : "▾"}
                  </button>
                  <div className="lane-text">
                    {lane.root ? (
                      <button type="button" className="lane-title link" onClick={() => open(lane.root!.id)} title={lane.title}>
                        <StatusIcon tone={rootTone} />
                        <span className="lane-title-text">{lane.title}</span>
                      </button>
                    ) : (
                      <span className="lane-title">
                        <span className="lane-title-text">{lane.title}</span>
                      </span>
                    )}
                    <span className="muted small">
                      {lane.live} live · {lane.done} done
                    </span>
                  </div>
                </div>
                <svg width={plotW} height={height} role="img" aria-label={`${lane.title}: ${items.length} items`}>
                  {grid(height)}
                  {bars.map((bar) => {
                    const t = tone(bar.item);
                    const y = LANE_PAD + bar.row * ROW + (ROW - BAR) / 2;
                    const x0 = x(bar.start);
                    const xs = bar.started !== undefined ? Math.max(x0, x(bar.started)) : undefined;
                    const x1 = Math.max(x0 + 3, x(bar.end));
                    const solidFrom = xs ?? (t === "done" || t === "dropped" ? x0 : undefined);
                    const isRoot = bar.item.id === lane.root?.id;
                    return (
                      <g
                        key={bar.item.id}
                        className={`bar tone-bar-${t}${dim(bar.item) ? " dim" : ""}${selected === bar.item.id ? " selected" : ""}`}
                        onClick={() => open(bar.item.id)}
                        onPointerMove={(e) =>
                          setHover({
                            x: e.clientX,
                            y: e.clientY,
                            item: bar.item,
                          })
                        }
                        onPointerLeave={() => setHover(undefined)}
                      >
                        <rect x={x0 - 2} y={y - 4} width={x1 - x0 + 4} height={BAR + 8} fill="transparent" />
                        <rect x={x0} y={y} width={x1 - x0} height={BAR} rx={3} className={`bar-wait${isRoot ? " root" : ""}`} />
                        {solidFrom !== undefined && <rect x={solidFrom} y={y} width={Math.max(3, x1 - solidFrom)} height={BAR} rx={3} className="bar-solid" />}
                        {bar.open && t !== "paused" && <line x1={x1} x2={x1} y1={y - 2} y2={y + BAR + 2} className="bar-end" />}
                        {labels && !folded && bar.place === "inside" && (
                          <rect x={x0 + 2} y={y - 2} width={bar.label.length * 6 + 6} height={BAR + 4} rx={3} className="label-chip" />
                        )}
                        {labels && !folded && (
                          <text
                            x={bar.place === "right" ? x1 + 5 : bar.place === "inside" ? x0 + 5 : x0 - 5}
                            y={y + BAR - 1}
                            textAnchor={bar.place === "left" ? "end" : "start"}
                            className={`bar-label${isRoot ? " root" : ""}${bar.place === "inside" ? " inside" : ""}`}
                          >
                            {bar.label}
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>
              </div>
            );
          })}
        </div>
      </div>
      {!lanes.some((lane) => lane.items.some((i) => !liveOnly || !isResolved(i))) && (
        <Empty>{liveOnly && work.length ? "No live goals or issues." : "No goals or issues yet."}</Empty>
      )}
      {hover && (
        <div
          className="tooltip fixed"
          style={{
            left: Math.min(hover.x + 14, window.innerWidth - 300),
            top: hover.y + 14,
          }}
          role="status"
        >
          <div className="tooltip-title">
            <StatusIcon tone={tone(hover.item)} /> {hover.item.title}
          </div>
          <div className="muted">
            {hover.item.type}
            {hover.item.kind ? ` · ${hover.item.kind}` : ""} · {statusLabel(hover.item)} · {fmtTime(hover.item.created, false, model.zone)}
            {hover.item.started ? ` → started ${fmtTime(hover.item.started, false, model.zone)}` : ""}
            {hover.item.closed ? ` → closed ${fmtTime(hover.item.closed, false, model.zone)}` : ""}
          </div>
          {hover.item.summary && <div className="tooltip-summary">{inline(hover.item.summary, undefined, "t", true)}</div>}
        </div>
      )}
      <Card title="Convergence" id="convergence">
        <ConvergenceChart history={model.snap.history} />
      </Card>
    </div>
  );
}
