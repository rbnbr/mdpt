// KPIs: metric picker with headline numbers, time series per subject with target, a
// subject × case comparison table, a two-metric scatter with its Pareto front, and the
// changes attributed to items.
import { Fragment, useMemo } from "react";
import { Legend, LineChart, ScatterChart, SERIES, Sparkline, type LineSeries, type ScatterPoint } from "../charts.tsx";
import { groupMetrics } from "../../core/types.ts";
import {
  ago,
  fmtDay,
  fmtValue,
  headlineStats,
  isBetter,
  measured,
  paretoFront,
  time,
  uniqueSorted,
  type Metric,
  type Model,
  type Observation,
} from "../model.ts";
import type { Route } from "../route.ts";
import { Card, Delta, Empty, ItemLink, More, useNav } from "../ui.tsx";

const NO_CASE = "—";

function betterText(metric: Metric): string {
  return metric.better === "lower" ? "lower is better ↓" : metric.better === "higher" ? "higher is better ↑" : "no preferred direction";
}

function latestBy(rows: (Observation & { value: number })[]): Map<string, Observation & { value: number }> {
  const out = new Map<string, Observation & { value: number }>();
  for (const row of rows) out.set(`${row.subject ?? ""}\u0000${row.case ?? ""}`, row);
  return out;
}

export function Kpis({ model, route, setRoute }: { model: Model; route: Route; setRoute: (patch: Route, push?: boolean) => void }) {
  const metrics = model.snap.metrics;
  const observations = model.snap.observations;
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const o of observations) if (typeof o.value === "number") map.set(o.metric, (map.get(o.metric) ?? 0) + 1);
    return map;
  }, [observations]);
  if (!metrics.length) {
    return (
      <Card title="KPIs" id="kpis-empty">
        <Empty>
          No KPIs are defined yet. Define one with <code>mdpt kpi define</code> and record measurements with <code>mdpt kpi add</code>.
        </Empty>
      </Card>
    );
  }
  const selected =
    model.metrics.get(route.m ?? "") ?? metrics.find((m) => m.headline && counts.get(m.id)) ?? metrics.find((m) => counts.get(m.id)) ?? metrics[0]!;
  return (
    <div className="kpis">
      <MetricPicker
        model={model}
        selected={selected}
        counts={counts}
        group={route.g}
        onSelect={(m) => setRoute({ m }, false)}
        onGroup={(g) => setRoute({ g }, false)}
      />
      <MetricDetail model={model} metric={selected} route={route} setRoute={setRoute} />
      <ScatterPanel model={model} selected={selected} route={route} setRoute={setRoute} counts={counts} />
      <DeltaList model={model} metric={selected} />
    </div>
  );
}

const UNGROUPED = "ungrouped";

function MetricPicker({
  model,
  selected,
  counts,
  group,
  onSelect,
  onGroup,
}: {
  model: Model;
  selected: Metric;
  counts: Map<string, number>;
  group?: string;
  onSelect: (id: string) => void;
  onGroup: (group: string | undefined) => void;
}) {
  // Metrics of one track sit under its heading; the chips narrow the table to one group.
  const groups = groupMetrics(model.snap.metrics).map(([name, members]) => [name || UNGROUPED, members] as const);
  const headed = groups.length > 1 || groups[0]![0] !== UNGROUPED;
  const shown = groups.filter(([name]) => !group || name === group);
  return (
    <Card
      title="Metrics"
      count={shown.reduce((n, [, members]) => n + members.length, 0)}
      id="metric-picker"
      actions={
        headed && (
          <div className="inline-controls" role="group" aria-label="Metric groups">
            {groups.map(([name, members]) => (
              <button
                key={name}
                type="button"
                className={`chip-toggle${group === name ? " on" : ""}`}
                aria-pressed={group === name}
                onClick={() => onGroup(group === name ? undefined : name)}
              >
                {name} <span className="count">{members.length}</span>
              </button>
            ))}
          </div>
        )
      }
    >
      <div className="table-scroll">
        <table className="table picker" aria-label="Metrics">
          <thead>
            <tr>
              <th>metric</th>
              <th>direction</th>
              <th className="num">best</th>
              <th className="num">latest</th>
              <th className="num">target</th>
              <th>best so far</th>
              <th className="num">n</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(([name, members]) => (
              <Fragment key={name}>
                {headed && (
                  <tr className="group-row">
                    <th colSpan={7} scope="colgroup">
                      {name}
                    </th>
                  </tr>
                )}
                {members.map((m) => {
                  const stats = headlineStats(m, model.snap.observations, model.now);
                  return (
                    <tr key={m.id} className={m.id === selected.id ? "selected" : ""} onClick={() => onSelect(m.id)}>
                      <td>
                        <button type="button" className="link" onClick={() => onSelect(m.id)} aria-pressed={m.id === selected.id}>
                          {m.name}
                        </button>
                        {m.headline && <span className="badge">headline</span>}
                      </td>
                      <td className="muted small">{betterText(m)}</td>
                      <td className="num">{fmtValue(stats.best, m.unit)}</td>
                      <td className="num">{fmtValue(stats.latest?.value, m.unit)}</td>
                      <td className="num">{fmtValue(m.target, m.unit)}</td>
                      <td>
                        <Sparkline
                          values={stats.progress.slice(-24).map((d) => d.value)}
                          target={m.target}
                          width={90}
                          height={22}
                          label={`${m.name} best so far`}
                        />
                      </td>
                      <td className="num muted">{counts.get(m.id) ?? 0}</td>
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function MetricDetail({ model, metric, route, setRoute }: { model: Model; metric: Metric; route: Route; setRoute: (patch: Route, push?: boolean) => void }) {
  const rows = useMemo(() => measured(model.snap.observations, metric.id), [model, metric]);
  const subjects = useMemo(() => uniqueSorted(rows.map((r) => r.subject ?? NO_CASE)), [rows]);
  const cases = useMemo(() => uniqueSorted(rows.map((r) => r.case ?? NO_CASE)), [rows]);
  const caseCounts = new Map<string, number>();
  for (const r of rows) caseCounts.set(r.case ?? NO_CASE, (caseCounts.get(r.case ?? NO_CASE) ?? 0) + 1);
  const activeCase = route.c && cases.includes(route.c) ? route.c : ([...caseCounts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? NO_CASE);
  // Colour follows the subject (alphabetical slot), never its rank; past eight, the rest is grey.
  const color = (subject: string) => {
    const index = subjects.indexOf(subject);
    return index >= 0 && index < (subjects.length > 8 ? 7 : 8) ? SERIES[index]! : "var(--ink-4)";
  };
  // Regular measurements form the line; runs tagged with an item are markers unless they are
  // all there is.
  const series: LineSeries[] = subjects
    .map((subject) => {
      const own = rows.filter((r) => (r.subject ?? NO_CASE) === subject && (r.case ?? NO_CASE) === activeCase);
      const regular = own.filter((r) => !r.item);
      const lined = regular.length >= 2 ? regular : own;
      return {
        key: subject,
        label: subject === NO_CASE ? metric.name : subject,
        color: color(subject),
        points: lined.map((r) => ({ t: time(r.t) ?? 0, v: r.value })),
        marks:
          lined === own
            ? []
            : own
                .filter((r) => r.item)
                .map((r) => ({
                  t: time(r.t) ?? 0,
                  v: r.value,
                  note: model.byId.get(r.item!)?.title ?? r.item,
                })),
      };
    })
    .filter((s) => s.points.length);
  const hasMarks = series.some((s) => s.marks?.length);
  const latest = latestBy(rows);
  const bestPerCase = new Map<string, number>();
  for (const c of cases) {
    for (const s of subjects) {
      const row = latest.get(`${s === NO_CASE ? "" : s}\u0000${c === NO_CASE ? "" : c}`);
      if (!row) continue;
      const current = bestPerCase.get(c);
      if (current === undefined || isBetter(metric, row.value, current)) bestPerCase.set(c, row.value);
    }
  }
  const stats = headlineStats(metric, model.snap.observations, model.now);
  return (
    <Card
      title={
        <>
          {metric.name}
          {metric.unit && <span className="muted"> ({metric.unit})</span>}
        </>
      }
      id="metric-detail"
      actions={
        cases.length > 1 ? (
          <label className="inline-select">
            case{" "}
            <select value={activeCase} onChange={(e) => setRoute({ c: e.target.value }, false)} aria-label="Case shown in the chart">
              {cases.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        ) : undefined
      }
    >
      <p className="metric-facts small">
        <span className="better-hint">{betterText(metric)}</span>
        {metric.target !== undefined && <> · target {fmtValue(metric.target, metric.unit)}</>} · best {fmtValue(stats.best, metric.unit)}
        {stats.bestRow && (
          <span className="muted">
            {" "}
            ({[stats.bestRow.subject, stats.bestRow.case].filter(Boolean).join(" · ")}, {fmtDay(stats.bestRow.t)})
          </span>
        )}{" "}
        · latest {fmtValue(stats.latest?.value, metric.unit)} <span className="muted">{stats.latest ? ago(stats.latest.t, model.now) : ""}</span>
        {metric.protocol && <span className="muted"> · protocol: {metric.protocol}</span>}
      </p>
      {series.length > 1 && (
        <Legend
          entries={series.map((s) => ({
            key: s.key,
            label: s.label,
            color: s.color,
          }))}
        />
      )}
      {hasMarks && (
        <p className="muted small">
          <span className="key key-ring" style={{ borderColor: "var(--ink-3)" }} /> runs tagged with an item (experiments); lines join the regular measurements.
        </p>
      )}
      <LineChart
        series={series}
        unit={metric.unit}
        target={metric.target}
        yLabel={`${metric.name}${metric.unit ? ` (${metric.unit})` : ""}${activeCase !== NO_CASE ? ` · case ${activeCase}` : ""} · ${betterText(metric)}`}
        ariaLabel={`${metric.name} over time per subject`}
      />
      <h3 className="sub-title">Latest value per subject and case</h3>
      <div className="table-scroll">
        <table className="table compare" aria-label="Latest value per subject and case">
          <thead>
            <tr>
              <th>subject</th>
              {cases.map((c) => (
                <th key={c} className="num">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {subjects.map((s) => (
              <tr key={s}>
                <td>
                  <span className="key key-line" style={{ background: color(s) }} aria-hidden="true" /> {s}
                </td>
                {cases.map((c) => {
                  const row = latest.get(`${s === NO_CASE ? "" : s}\u0000${c === NO_CASE ? "" : c}`);
                  const isBest = row && metric.better !== "none" && bestPerCase.get(c) === row.value;
                  return (
                    <td
                      key={c}
                      className={`num${isBest ? " best" : ""}`}
                      title={row ? `${fmtDay(row.t, true)}${row.item ? ` · item ${row.item}` : ""}` : undefined}
                    >
                      {row ? fmtValue(row.value, metric.unit) : <span className="muted">—</span>}
                      {isBest && (
                        <span className="best-mark" aria-label="best in this case">
                          {" "}
                          ★
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">★ best latest value per case ({betterText(metric)}). Hover a cell for its date.</p>
    </Card>
  );
}

function ScatterPanel({
  model,
  selected,
  route,
  setRoute,
  counts,
}: {
  model: Model;
  selected: Metric;
  route: Route;
  setRoute: (patch: Route, push?: boolean) => void;
  counts: Map<string, number>;
}) {
  const metrics = model.snap.metrics.filter((m) => counts.get(m.id));
  const latestByMetric = useMemo(() => new Map(metrics.map((m) => [m.id, latestBy(measured(model.snap.observations, m.id))])), [model]); // eslint-disable-line react-hooks/exhaustive-deps
  const pairs = (a: string, b: string) => {
    const left = latestByMetric.get(a);
    const right = latestByMetric.get(b);
    if (!left || !right) return 0;
    let n = 0;
    for (const key of left.keys()) if (right.has(key)) n++;
    return n;
  };
  if (metrics.length < 2) return null;
  const yId = route.y && latestByMetric.has(route.y) ? route.y : latestByMetric.has(selected.id) ? selected.id : metrics[0]!.id;
  const partner = metrics.filter((m) => m.id !== yId).sort((a, b) => pairs(yId, b.id) - pairs(yId, a.id))[0]!;
  const xId = route.x && latestByMetric.has(route.x) && route.x !== yId ? route.x : partner.id;
  const mx = model.metrics.get(xId)!;
  const my = model.metrics.get(yId)!;
  const xs = latestByMetric.get(xId)!;
  const ys = latestByMetric.get(yId)!;
  const cases = uniqueSorted([...xs.values()].map((r) => r.case));
  const caseFilter = route.c && cases.includes(route.c) ? route.c : "";
  const raw: Omit<ScatterPoint, "front">[] = [];
  for (const [key, xr] of xs) {
    const yr = ys.get(key);
    if (!yr || (caseFilter && xr.case !== caseFilter)) continue;
    raw.push({
      key,
      x: xr.value,
      y: yr.value,
      label: [xr.subject, caseFilter ? undefined : xr.case].filter(Boolean).join(" · ") || "(all)",
      detail: `latest ${fmtDay(xr.t)} / ${fmtDay(yr.t)}`,
    });
  }
  const front = paretoFront(raw, mx.better, my.better);
  const points: ScatterPoint[] = raw.map((p, i) => ({
    ...p,
    front: front.has(i),
  }));
  return (
    <Card
      title="Trade-off"
      id="scatter"
      actions={
        <div className="inline-controls">
          <label className="inline-select">
            y{" "}
            <select value={yId} onChange={(e) => setRoute({ y: e.target.value }, false)} aria-label="Y metric">
              {metrics.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-select">
            x{" "}
            <select value={xId} onChange={(e) => setRoute({ x: e.target.value }, false)} aria-label="X metric">
              {metrics
                .filter((m) => m.id !== yId)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
            </select>
          </label>
          {cases.length > 1 && (
            <label className="inline-select">
              case{" "}
              <select value={caseFilter} onChange={(e) => setRoute({ c: e.target.value }, false)} aria-label="Case filter">
                <option value="">all cases</option>
                {cases.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      }
    >
      <p className="muted small">
        Latest value per subject and case for both metrics. <span className="key key-dot" style={{ background: "var(--s1)" }} /> Pareto front (no other point is
        better on both), <span className="key key-dot" style={{ background: "var(--ink-4)" }} /> dominated.
        {mx.better === "none" || my.better === "none" ? " One metric has no preferred direction, so there is no front." : ""}
      </p>
      <ScatterChart
        points={points}
        xLabel={`${mx.name}${mx.unit ? ` (${mx.unit})` : ""}`}
        yLabel={`${my.name}${my.unit ? ` (${my.unit})` : ""}`}
        xUnit={mx.unit}
        yUnit={my.unit}
        betterX={mx.better}
        betterY={my.better}
      />
      {points.some((p) => p.front) && (
        <div className="table-scroll">
          <table className="table compact" aria-label="Pareto front">
            <thead>
              <tr>
                <th>on the front</th>
                <th className="num">{my.name}</th>
                <th className="num">{mx.name}</th>
              </tr>
            </thead>
            <tbody>
              {points
                .filter((p) => p.front)
                .sort((a, b) => a.x - b.x)
                .map((p) => (
                  <tr key={p.key}>
                    <td>{p.label}</td>
                    <td className="num">{fmtValue(p.y, my.unit)}</td>
                    <td className="num">{fmtValue(p.x, mx.unit)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function DeltaList({ model, metric }: { model: Model; metric: Metric }) {
  const { open } = useNav();
  const rows = model.snap.items
    .flatMap((item) => item.deltas.filter((d) => d.metric === metric.id).map((d) => ({ item, d })))
    .sort((a, b) => (b.item.closed ?? b.item.updated).localeCompare(a.item.closed ?? a.item.updated));
  return (
    <Card title={`Changes attributed to items · ${metric.name}`} count={rows.length} id="deltas">
      {rows.length === 0 ? (
        <Empty>No item-tagged measurements for this metric. Tag runs with the item ID (`mdpt kpi add … --item ID`) to see their effect.</Empty>
      ) : (
        <div className="table-scroll">
          <table className="table" aria-label="Changes attributed to items">
            <thead>
              <tr>
                <th>item</th>
                <th>subject · case</th>
                <th className="num">before</th>
                <th className="num">after</th>
                <th>change</th>
              </tr>
            </thead>
            <tbody>
              <More
                items={rows}
                limit={12}
                row
                render={({ item, d }, i) => (
                  <tr key={`${item.id}${i}`} onClick={() => open(item.id)} className="clickable">
                    <td>
                      <ItemLink item={item} />
                    </td>
                    <td className="muted">{[d.subject, d.case].filter(Boolean).join(" · ") || "—"}</td>
                    <td className="num">{fmtValue(d.baseline, metric.unit)}</td>
                    <td className="num">{fmtValue(d.latest, metric.unit)}</td>
                    <td>
                      {d.baseline !== undefined && d.baseline !== null && d.latest !== null ? (
                        <Delta change={d.latest - d.baseline} better={metric.better} unit={metric.unit} />
                      ) : (
                        <span className="muted">no baseline</span>
                      )}
                    </td>
                  </tr>
                )}
              />
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
