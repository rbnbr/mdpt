import path from "node:path";
import YAML from "yaml";
import { appendOwn, listOwn, readOwn, Refused, symlinkOn, writeAtomic } from "./fsutil.ts";
import type { Project } from "./project.ts";
import type { Item, Metric, Observation } from "./types.ts";
import { isoTime, now, UserError } from "./util.ts";

function metricsFile(project: Project): string {
  return path.join(project.workDir, "metrics.yaml");
}

function observationsDir(project: Project): string {
  return path.join(project.workDir, "observations");
}

export function loadMetrics(project: Project): Metric[] {
  const file = metricsFile(project);
  const text = readOwn(project.root, file);
  if (text === undefined) return [];
  const raw = YAML.parse(text) ?? [];
  if (!Array.isArray(raw)) throw new UserError(`${project.relative(file)} must be a list of metrics.`);
  return raw.map((entry: Record<string, unknown>) => ({
    id: String(entry.id),
    name: String(entry.name ?? entry.id),
    unit: entry.unit === undefined ? undefined : String(entry.unit),
    better: entry.better === "higher" ? "higher" : entry.better === "none" ? "none" : "lower",
    scope: entry.scope === undefined ? undefined : String(entry.scope),
    headline: entry.headline === true,
    target: entry.target === undefined ? undefined : Number(entry.target),
    protocol: entry.protocol === undefined ? undefined : String(entry.protocol),
    group: entry.group === undefined ? undefined : String(entry.group),
  }));
}

function saveMetrics(project: Project, metrics: Metric[]): void {
  const clean = metrics.map((m) => Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined && v !== false)));
  writeAtomic(project.root, metricsFile(project), YAML.stringify(clean, { lineWidth: 0 }));
}

export function defineMetric(project: Project, metric: Metric): Metric {
  return project.lock(() => {
    const metrics = loadMetrics(project);
    const index = metrics.findIndex((m) => m.id === metric.id);
    if (index >= 0) metrics[index] = { ...metrics[index]!, ...metric };
    else metrics.push(metric);
    saveMetrics(project, metrics);
    project.refreshViews();
    return metrics.find((m) => m.id === metric.id)!;
  });
}

export interface ObservationProblem {
  file: string;
  line: number;
  message: string;
}

export function loadObservations(project: Project, problems: ObservationProblem[] = []): Observation[] {
  const dir = observationsDir(project);
  const out: Observation[] = [];
  const link = symlinkOn(project.root, dir);
  if (link) problems.push({ file: project.relative(link), line: 0, message: "a symlink; mdpt reads no KPI log through one" });
  for (const name of listOwn(project.root, dir)) {
    if (!name.endsWith(".jsonl")) continue;
    const file = path.join(dir, name);
    let text: string;
    try {
      text = readOwn(project.root, file) ?? "";
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      problems.push({ file: project.relative(file), line: 0, message: error.message });
      continue;
    }
    text.split("\n").forEach((line, index) => {
      if (!line.trim()) return;
      try {
        const obs = JSON.parse(line) as Observation;
        if (!obs.metric || !obs.t) throw new Error("needs metric and t");
        out.push(obs);
      } catch (error) {
        problems.push({ file: project.relative(file), line: index + 1, message: (error as Error).message });
      }
    });
  }
  return out.sort((a, b) => a.t.localeCompare(b.t));
}

/** Appends one observation line; month files merge with Git's union driver. */
export function appendObservation(project: Project, observation: Omit<Observation, "t"> & { t?: string }): Observation {
  const metrics = loadMetrics(project);
  if (!metrics.some((m) => m.id === observation.metric)) {
    throw new UserError(`Unknown metric "${observation.metric}". Define it with \`mdpt kpi define\`.`);
  }
  const obs = { ...observation, t: observation.t ?? isoTime() } as Observation;
  const clean = Object.fromEntries(Object.entries(obs).filter(([, v]) => v !== undefined && v !== ""));
  const month = /^\d{4}-\d{2}/.test(obs.t) ? obs.t.slice(0, 7) : isoTime(now()).slice(0, 7);
  appendOwn(project.root, path.join(observationsDir(project), `${month}.jsonl`), `${JSON.stringify(clean)}\n`);
  project.lock(() => project.refreshViews());
  return obs;
}

export function isBetter(metric: Metric, a: number, b: number): boolean {
  if (metric.better === "higher") return a > b;
  if (metric.better === "lower") return a < b;
  return false;
}

export interface MetricStats {
  metric: Metric;
  count: number;
  latest?: Observation;
  best?: Observation;
  first?: Observation;
  subjects: string[];
  values: number[];
}

export function metricStats(metric: Metric, observations: Observation[], filter: { subject?: string; case?: string } = {}): MetricStats {
  const rows = observations.filter(
    (o) => o.metric === metric.id && (filter.subject === undefined || o.subject === filter.subject) && (filter.case === undefined || o.case === filter.case),
  );
  const measured = rows.filter((o) => typeof o.value === "number" && Number.isFinite(o.value));
  let best: Observation | undefined;
  for (const o of measured) if (!best || isBetter(metric, o.value!, best.value!)) best = o;
  return {
    metric,
    count: rows.length,
    latest: measured.at(-1),
    best: metric.better === "none" ? undefined : best,
    first: measured[0],
    subjects: [...new Set(rows.map((o) => o.subject ?? ""))].filter(Boolean),
    values: measured.map((o) => o.value!),
  };
}

const BARS = "▁▂▃▄▅▆▇█";

export function sparkline(values: number[], width = 12): string {
  const tail = values.slice(-width);
  if (tail.length < 2) return "";
  const min = Math.min(...tail);
  const max = Math.max(...tail);
  return tail.map((v) => BARS[max === min ? 3 : Math.round(((v - min) / (max - min)) * (BARS.length - 1))]).join("");
}

export function formatValue(value: number | null | undefined, unit?: string): string {
  if (value === null || value === undefined) return "—";
  const abs = Math.abs(value);
  const text = abs !== 0 && (abs < 0.001 || abs >= 1e6) ? value.toExponential(2) : Number(value.toPrecision(4)).toString();
  return unit ? `${text} ${unit}` : text;
}

export interface Delta {
  metric: Metric;
  subject?: string;
  case?: string;
  baseline?: Observation;
  latest: Observation;
  improved?: boolean;
}

/**
 * KPI changes attributed to an item: its latest tagged observation per metric, subject and
 * case, against the latest untagged observation of the same series before the item started.
 */
export function itemDeltas(item: Item, metrics: Metric[], observations: Observation[]): Delta[] {
  const tagged = observations.filter((o) => o.item === item.id && typeof o.value === "number");
  const groups = new Map<string, Observation[]>();
  for (const o of tagged) {
    const key = `${o.metric}\u0000${o.subject ?? ""}\u0000${o.case ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  const deltas: Delta[] = [];
  for (const rows of groups.values()) {
    const latest = rows.at(-1)!;
    const metric = metrics.find((m) => m.id === latest.metric);
    if (!metric) continue;
    const start = item.started ?? rows[0]!.t;
    const baseline = observations
      .filter(
        (o) =>
          o.metric === latest.metric &&
          (o.subject ?? "") === (latest.subject ?? "") &&
          (o.case ?? "") === (latest.case ?? "") &&
          o.item !== item.id &&
          typeof o.value === "number" &&
          o.t < start,
      )
      .at(-1);
    deltas.push({
      metric,
      subject: latest.subject,
      case: latest.case,
      baseline,
      latest,
      improved: baseline ? isBetter(metric, latest.value!, baseline.value!) : undefined,
    });
  }
  return deltas;
}

/** Reads a JSON pointer (`/a/0/b`) or dotted path (`a.0.b`) from parsed JSON. */
export function pick(data: unknown, pointer: string): unknown {
  const parts = pointer.startsWith("/")
    ? pointer
        .slice(1)
        .split("/")
        .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"))
    : pointer.split(".");
  let current: unknown = data;
  for (const part of parts) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}
