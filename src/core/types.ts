import { ALL_RESOLVED, ALL_TERMINAL } from "./schema.ts";

export const ITEM_TYPES = ["goal", "issue", "note"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

/** Each type has its own folder under work/; an item's file never moves when its status or kind changes. */
export const TYPE_FOLDERS: Record<ItemType, string> = {
  goal: "goals",
  issue: "issues",
  note: "notes",
};

/** Statuses that end an item's lifecycle. Everything else is still "live". */
export const TERMINAL = ALL_TERMINAL;

/** Statuses that make an item count as resolved for dependencies and parent progress. */
export const RESOLVED = ALL_RESOLVED;

export const PRIORITIES = ["critical", "high", "medium", "low"] as const;

export interface Item {
  id: string;
  type: ItemType;
  /** Selects the template and the lifecycle; every item has one. */
  kind: string;
  title: string;
  status: string;
  parent?: string;
  depends: string[];
  related: string[];
  supersedes: string[];
  successor?: string;
  priority?: string;
  tags: string[];
  session?: string;
  created: string;
  updated: string;
  started?: string;
  closed?: string;
  reviewed?: string;
  rescoped?: string;
  reviewEvery?: number;
  declared?: string;
  verified?: string;
  metrics: string[];
  refs: string[];
  /** The number the item had in the tracker it was imported from (`#1086`); the YAML key is `legacy`. */
  legacy?: string;
  source?: string;
  /** Unknown frontmatter keys, preserved in order. */
  extra: Record<string, unknown>;
  body: string;
  /** Path relative to the project root. */
  file: string;
}

export interface Metric {
  id: string;
  name: string;
  unit?: string;
  better: "lower" | "higher" | "none";
  scope?: string;
  headline?: boolean;
  target?: number;
  protocol?: string;
  /** Track the metric belongs to (`kpi define --group`); listings and views group by it. */
  group?: string;
}

/**
 * Metrics by group, in the order each group first appears in metrics.yaml, ungrouped last under "".
 * Without any group the result is one "" entry, so callers show no group headings.
 */
export function groupMetrics<M extends Pick<Metric, "group">>(metrics: M[]): [string, M[]][] {
  const groups = new Map<string, M[]>();
  for (const m of metrics) groups.set(m.group ?? "", [...(groups.get(m.group ?? "") ?? []), m]);
  const ungrouped = groups.get("");
  groups.delete("");
  return [...groups, ...(ungrouped ? [["", ungrouped] as [string, M[]]] : [])];
}

export interface Observation {
  t: string;
  metric: string;
  value: number | null;
  subject?: string;
  case?: string;
  item?: string;
  commit?: string;
  n?: number;
  note?: string;
  source?: string;
  env?: string;
}

export interface QueueEntry {
  n: number;
  state: "open" | "done" | "dropped";
  time: string;
  kind: string;
  text: string;
  note?: string;
}

export interface Session {
  name: string;
  file: string;
  status: "active" | "ended";
  started: string;
  updated: string;
  mission?: string;
  next?: string;
  queue: QueueEntry[];
  notes: string[];
  /** Set when the session was read from another worktree. */
  worktree?: string;
}

export interface Finding {
  level: "error" | "warn" | "info";
  code: string;
  message: string;
  item?: string;
  file?: string;
}

export interface BoardPost {
  t: string;
  from: string;
  topic?: string;
  text: string;
}
