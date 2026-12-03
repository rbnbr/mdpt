// Derived, view-independent helpers over a Snapshot. Pure functions; no DOM access.
import type { HistoryPoint, ItemView, PortfolioEntry, Snapshot } from "../core/snapshot.ts";
import { hasTime, partsIn } from "../core/time.ts";
import { RESOLVED, TERMINAL, type Finding, type Metric, type Observation } from "../core/types.ts";

export type { HistoryPoint, ItemView, PortfolioEntry, Snapshot, Finding, Metric, Observation };

export const DAY = 86_400_000;

/** Goals, milestones and issues: items that end when their work is done. Directions and notes are not work. */
export function isWork(item: ItemView): boolean {
  return item.type !== "note" && item.lifecycle !== "ongoing";
}

export function isDirection(item: ItemView): boolean {
  return item.type === "goal" && item.lifecycle === "ongoing";
}

export function isMilestone(item: ItemView): boolean {
  return item.lifecycle === "milestone";
}

export function isLive(item: ItemView): boolean {
  return !TERMINAL.has(item.status);
}

export function isResolved(item: ItemView): boolean {
  return RESOLVED.has(item.status);
}

export function parseDate(value: string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export function time(value: string | undefined): number | undefined {
  return parseDate(value)?.getTime();
}

export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "28 Oct" or "28 Oct 2026"; a timestamp counts on its day in `zone` (default: the browser's). */
export function fmtDay(value: string | number | Date | undefined, withYear = false, zone?: string): string {
  const d = typeof value === "string" ? parseDate(value) : value === undefined ? undefined : new Date(value);
  if (!d) return "—";
  const p = typeof value === "string" && !hasTime(value) ? partsIn(d) : partsIn(d, zone);
  return `${p.day} ${MONTHS[p.month - 1]}${withYear ? ` ${p.year}` : ""}`;
}

/** fmtDay plus the time of day ("28 Oct 2026, 14:32") for values that carry one. */
export function fmtTime(value: string | number | Date | undefined, withYear = false, zone?: string): string {
  const day = fmtDay(value, withYear, zone);
  const d = typeof value === "string" ? (hasTime(value) ? parseDate(value) : undefined) : value === undefined ? undefined : new Date(value);
  if (!d) return day;
  const p = partsIn(d, zone);
  return `${day}, ${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
}

function daysBetween(from: number, to: number): number {
  return Math.round((startOfDay(to) - startOfDay(from)) / DAY);
}

export function ago(value: string | undefined, now: Date): string {
  const t = time(value);
  if (t === undefined) return "—";
  const days = daysBetween(t, now.getTime());
  if (days <= 0) {
    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      const minutes = Math.round((now.getTime() - t) / 60_000);
      if (minutes < 60) return `${Math.max(minutes, 0)}m ago`;
      return `${Math.round(minutes / 60)}h ago`;
    }
    return "today";
  }
  if (days < 60) return `${days}d ago`;
  return `${Math.round(days / 30)}mo ago`;
}

export function fmtValue(value: number | null | undefined, unit?: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  const text =
    abs !== 0 && (abs < 0.001 || abs >= 1e6)
      ? value.toExponential(2)
      : Number(value.toPrecision(4)).toLocaleString("en-US", {
          maximumFractionDigits: 3,
        });
  return unit ? `${text}${unit === "%" ? "" : " "}${unit}` : text;
}

export function compact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1e6) return `${Number((value / 1e6).toPrecision(3))}M`;
  if (abs >= 1e3) return `${Number((value / 1e3).toPrecision(3))}K`;
  return String(Number(value.toPrecision(4)));
}

/** "1 match", "2 matches": a count with the noun in the right number. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** Visual state of an item: its status, with "blocked" for live work that waits on others. */
export type Tone = "active" | "open" | "paused" | "blocked" | "done" | "dropped" | "proposed" | "new" | "superseded" | "current" | "parked";

export function tone(item: ItemView): Tone {
  // A milestone always waits for what it depends on; that is its purpose, not a blockage.
  if (isWork(item) && !isMilestone(item) && isLive(item) && item.blockedBy.length && item.status === "open") return "blocked";
  switch (item.status) {
    case "active":
      return item.lifecycle === "rule" || item.lifecycle === "ongoing" ? "current" : "active";
    case "open":
      return "open";
    case "paused":
    case "parked":
      return "paused";
    case "done":
    case "adopted":
    case "tried":
    case "answered":
      return "done";
    case "dropped":
    case "retired":
    case "declined":
    case "rejected":
      return "dropped";
    case "proposed":
      return "proposed";
    case "new":
      return "new";
    case "superseded":
    case "outdated":
      return "superseded";
    case "current":
      return "current";
    default:
      return "open";
  }
}

export function statusLabel(item: ItemView): string {
  if (tone(item) === "blocked") return "blocked";
  if (item.lifecycle === "rule" && item.status === "active") return "in force";
  return item.status;
}

const PRIORITY_RANK: Record<string, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};
const TONE_RANK: Record<Tone, number> = {
  active: 0,
  blocked: 1,
  proposed: 1,
  open: 2,
  new: 2,
  current: 2,
  paused: 3,
  parked: 3,
  done: 5,
  dropped: 6,
  superseded: 6,
};

export function priorityRank(item: ItemView): number {
  return PRIORITY_RANK[item.priority ?? ""] ?? 2;
}

/** Live work first (active, blocked, open, paused), then by priority and age. */
export function byUrgency(a: ItemView, b: ItemView): number {
  return TONE_RANK[tone(a)] - TONE_RANK[tone(b)] || priorityRank(a) - priorityRank(b) || a.created.localeCompare(b.created);
}

export interface Model {
  snap: Snapshot;
  now: Date;
  /** Configured display time zone; undefined is the browser's. */
  zone?: string;
  byId: Map<string, ItemView>;
  children: Map<string, ItemView[]>;
  /** Items that list the key in `depends`. */
  dependents: Map<string, string[]>;
  metrics: Map<string, Metric>;
  findings: Finding[];
  /** Known IDs and imported numbers, for links inside Markdown. */
  linker: { ids: Set<string>; legacy: Map<string, string> };
  ancestors(item: ItemView): ItemView[];
  root(item: ItemView): ItemView;
}

export function buildModel(snap: Snapshot): Model {
  const byId = new Map(snap.items.map((i) => [i.id, i]));
  const children = new Map<string, ItemView[]>();
  const dependents = new Map<string, string[]>();
  for (const item of snap.items) {
    if (item.parent && byId.has(item.parent)) children.set(item.parent, [...(children.get(item.parent) ?? []), item]);
    for (const dep of item.depends) dependents.set(dep, [...(dependents.get(dep) ?? []), item.id]);
  }
  const ancestors = (item: ItemView): ItemView[] => {
    const chain: ItemView[] = [];
    const seen = new Set([item.id]);
    let parent = item.parent ? byId.get(item.parent) : undefined;
    while (parent && !seen.has(parent.id)) {
      chain.unshift(parent);
      seen.add(parent.id);
      parent = parent.parent ? byId.get(parent.parent) : undefined;
    }
    return chain;
  };
  const findings = snap.findings;
  return {
    snap,
    now: parseDate(snap.generatedAt) ?? new Date(),
    zone: snap.project.timezone,
    byId,
    children,
    dependents,
    metrics: new Map(snap.metrics.map((m) => [m.id, m])),
    findings,
    linker: {
      ids: new Set(byId.keys()),
      legacy: new Map(snap.items.filter((i) => i.legacy && /^\d+$/.test(i.legacy)).map((i) => [String(Number(i.legacy)), i.id])),
    },
    ancestors,
    root: (item) => ancestors(item)[0] ?? item,
  };
}

/** Content of the item's first section with one of the keys (`src/core/sections.ts#CATALOGUE`). */
export function sectionOf(item: ItemView, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const found = item.sections.find((s) => s.key === key);
    if (found) return found.content;
  }
  return undefined;
}

/** The section a finished item leads with: what came out of it. */
export const RESULT_SECTIONS = ["outcome", "answer", "disposition"];

/** Criteria that count: a struck one is neither open nor met. */
export function criteriaCount(item: ItemView): { met: number; total: number } | undefined {
  const counted = item.acceptance.filter((c) => !c.struck);
  return counted.length ? { met: counted.filter((c) => c.done).length, total: counted.length } : undefined;
}

export interface Review {
  date: string;
  verdict: string;
  note: string;
}

/** Dated review lines of a direction (`- 2026-10-01 14:05 **keep**: note`). */
export function reviews(item: ItemView): Review[] {
  const text = sectionOf(item, "reviews") ?? "";
  return text
    .split("\n")
    .map((line) => /^- (\d{4}-\d{2}-\d{2})(?: \d{2}:\d{2})? \*\*(\w+)\*\*:?\s*(.*)$/.exec(line.trim()))
    .filter((m): m is RegExpExecArray => Boolean(m))
    .map((m) => ({ date: m[1]!, verdict: m[2]!, note: m[3]! }));
}

/** First non-empty line, without list markers or Markdown emphasis. */
export function firstLine(text: string | undefined): string | undefined {
  const line = text
    ?.split("\n")
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("#"));
  return line?.replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, "").replace(/\*\*|__/g, "");
}

// ---- KPIs -------------------------------------------------------------------------------

export function isBetter(metric: Metric, a: number, b: number): boolean {
  if (metric.better === "higher") return a > b;
  if (metric.better === "lower") return a < b;
  return false;
}

export function measured(observations: Observation[], metric: string): (Observation & { value: number })[] {
  return observations.filter((o): o is Observation & { value: number } => o.metric === metric && typeof o.value === "number" && Number.isFinite(o.value));
}

export function best(metric: Metric, rows: { value: number }[]): number | undefined {
  if (!rows.length || metric.better === "none") return undefined;
  return rows.reduce((acc, r) => (isBetter(metric, r.value, acc) ? r.value : acc), rows[0]!.value);
}

/** Best value recorded up to (and including) time t. */
function bestUntil(metric: Metric, rows: (Observation & { value: number })[], t: number): number | undefined {
  return best(
    metric,
    rows.filter((r) => (time(r.t) ?? 0) <= t),
  );
}

export interface HeadlineStats {
  metric: Metric;
  latest?: Observation & { value: number };
  best?: number;
  bestRow?: Observation & { value: number };
  change7?: number;
  change30?: number;
  /** Best value per observation day, oldest first. */
  daily: { t: number; value: number }[];
  /** Best value so far at each observation day (the latest value for metrics without a direction). */
  progress: { t: number; value: number }[];
  count: number;
}

export function headlineStats(metric: Metric, observations: Observation[], now: Date): HeadlineStats {
  const rows = measured(observations, metric.id);
  const value = best(metric, rows);
  const bestRow = value === undefined ? undefined : rows.find((r) => r.value === value);
  const days = new Map<number, number>();
  for (const row of rows) {
    const day = startOfDay(time(row.t) ?? 0);
    const current = days.get(day);
    if (current === undefined || metric.better === "none" || isBetter(metric, row.value, current)) days.set(day, row.value);
  }
  const daily = [...days].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, value: v }));
  const progress: { t: number; value: number }[] = [];
  for (const day of daily) {
    const previous = progress.at(-1)?.value;
    progress.push({
      t: day.t,
      value: previous === undefined || metric.better === "none" || isBetter(metric, day.value, previous) ? day.value : previous,
    });
  }
  const change = (span: number) => {
    const before = bestUntil(metric, rows, now.getTime() - span * DAY);
    return value === undefined || before === undefined ? undefined : value - before;
  };
  return {
    metric,
    latest: rows.at(-1),
    best: value,
    bestRow,
    change7: change(7),
    change30: change(30),
    daily,
    progress,
    count: rows.length,
  };
}

/** Indices of points that no other point dominates under the two metrics' directions. */
export function paretoFront(points: { x: number; y: number }[], betterX: Metric["better"], betterY: Metric["better"]): Set<number> {
  const front = new Set<number>();
  if (betterX === "none" || betterY === "none") return front;
  const sx = betterX === "lower" ? -1 : 1;
  const sy = betterY === "lower" ? -1 : 1;
  points.forEach((p, i) => {
    const dominated = points.some((q, j) => j !== i && sx * q.x >= sx * p.x && sy * q.y >= sy * p.y && (sx * q.x > sx * p.x || sy * q.y > sy * p.y));
    if (!dominated) front.add(i);
  });
  return front;
}

export function uniqueSorted(values: (string | undefined)[]): string[] {
  return [...new Set(values.filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b));
}

/** Work items closed within the last `days` days, newest first. */
export function recentlyClosed(model: Model, days: number): ItemView[] {
  const cutoff = model.now.getTime() - days * DAY;
  return model.snap.items
    .filter((i) => isWork(i) && i.closed && (time(i.closed) ?? 0) >= startOfDay(cutoff))
    .sort((a, b) => (b.closed ?? "").localeCompare(a.closed ?? ""));
}

export function matchesText(item: ItemView, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    item.title.toLowerCase().includes(q) ||
    item.id.includes(q) ||
    (item.legacy !== undefined && `#${item.legacy}`.includes(q)) ||
    (item.summary ?? "").toLowerCase().includes(q) ||
    item.tags.some((t) => t.toLowerCase().includes(q)) ||
    item.kind.includes(q) ||
    item.sections.some((s) => s.content.toLowerCase().includes(q))
  );
}
