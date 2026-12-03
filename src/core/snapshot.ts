import path from "node:path";
import { check } from "./check.ts";
import { tryGit, shortHead } from "./git.ts";
import { requirements } from "./actions.ts";
import { parseBody, type Criterion } from "./body.ts";
import { commitsByItem, milestones, openBlockers, progress, type Progress } from "./graph.ts";
import { acceptance, outcome, summary } from "./items.ts";
import { buildIndex, type Index } from "./links.ts";
import { itemDeltas, loadMetrics, loadObservations } from "./metrics.ts";
import type { Project } from "./project.ts";
import { allSessions, readBoard } from "./sessions.ts";
import { triage } from "./triage.ts";
import type { BoardPost, Finding, Item, Metric, Observation, Session } from "./types.ts";
import { dayIn, dayOf, nextDay, timeOf } from "./time.ts";
import { isoTime, now, parseDate } from "./util.ts";

/** One authored section of an item's body. The text before the first section has an empty key and heading. */
export interface SectionView {
  key: string;
  heading: string;
  content: string;
}

/**
 * The reverse directions of an item's links, and `related` in both directions; the forward ones are
 * the item's own `parent`, `depends`, `supersedes` and `successor`. A list is left out when empty.
 */
export interface Relations {
  children?: string[];
  neededBy?: string[];
  related?: string[];
  supersededBy?: string[];
  predecessors?: string[];
}

/** A section the next status change still requires. */
export interface RequiredSection {
  verb: string;
  key: string;
  heading: string;
  /** What is wrong with it: "is empty", "needs at least 2 list entries". */
  problem: string;
  description: string;
}

/** An item as the viewer shows it. The body is carried as `sections`; the generated ones are replaced by `relations` and `decisions`. */
export interface ItemView extends Omit<Item, "extra" | "body"> {
  /** Name of the kind's lifecycle (`schema.ts#LIFECYCLES`). */
  lifecycle: string;
  summary?: string;
  outcome?: string;
  /** Authored sections in the order of the kind's template. */
  sections: SectionView[];
  /** Acceptance or exit criteria, struck ones included. */
  acceptance: Criterion[];
  relations: Relations;
  /** Answered questions of the item. */
  decisions: { id: string; title: string; answer: string }[];
  /** Sections the next status changes still require, each once, under the first verb that needs it. */
  required: RequiredSection[];
  /** Milestones the item is needed by, directly or through an ancestor, in release order. */
  milestones: string[];
  progress?: Progress;
  blockedBy: string[];
  commits: { hash: string; date: string; subject: string }[];
  files: string[];
  deltas: {
    metric: string;
    subject?: string;
    case?: string;
    baseline?: number | null;
    latest: number | null;
    improved?: boolean;
  }[];
}

export interface HistoryPoint {
  date: string;
  created: number;
  closed: number;
  open: number;
}

export interface Snapshot {
  version: 2;
  generatedAt: string;
  /** `timezone`: the configured IANA zone for showing times; absent means the viewer's local time. */
  project: { key: string; name: string; mission: string; dir: string; timezone?: string };
  head?: { commit?: string; branch?: string };
  items: ItemView[];
  /** IDs of the milestone items in release order. */
  milestones: string[];
  metrics: Metric[];
  observations: Observation[];
  sessions: Session[];
  board: BoardPost[];
  findings: Finding[];
  history: HistoryPoint[];
}

function sectionViews(project: Project, item: Item): SectionView[] {
  const template = project.schema.of(item).sections;
  const body = parseBody(item.body);
  // A section outside the template stays behind the template section it follows in the file.
  let last = -1;
  const ranked = body.parts
    .filter((part) => !part.generated && part.content)
    .map((part, index) => {
      const at = template.findIndex((s) => s.key === part.key);
      const rank = at < 0 ? last + 0.5 : (last = at);
      return { rank, index, view: { key: part.key, heading: at < 0 ? part.heading : template[at]!.heading, content: part.content } };
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.view);
  return body.preamble ? [{ key: "", heading: "", content: body.preamble }, ...ranked] : ranked;
}

function relations(item: Item, index: Index): Relations {
  const out: Relations = {};
  const set = (key: keyof Relations, ids: Iterable<string>) => {
    const list = [...new Set(ids)].filter((id) => id !== item.id).sort();
    if (list.length) out[key] = list;
  };
  set("children", index.children.get(item.id) ?? []);
  set("neededBy", index.neededBy.get(item.id) ?? []);
  set("related", [...item.related, ...(index.relatedFrom.get(item.id) ?? [])]);
  set("supersededBy", index.supersededBy.get(item.id) ?? []);
  set("predecessors", index.predecessors.get(item.id) ?? []);
  return out;
}

function decisions(project: Project, item: Item): ItemView["decisions"] {
  return project
    .children(item.id)
    .filter((child) => child.kind === "question" && child.status === "answered")
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((q) => ({ id: q.id, title: q.title, answer: parseBody(q.body).parts.find((p) => p.key === "answer")?.content ?? "" }));
}

function requiredSections(project: Project, item: Item): RequiredSection[] {
  const template = project.schema.of(item).sections;
  const found = new Map<string, RequiredSection>();
  for (const { verb, missing } of requirements(project, item)) {
    for (const entry of missing) {
      const at = entry.indexOf(": ");
      const section = at < 0 ? undefined : template.find((s) => s.heading === entry.slice(0, at));
      if (section && !found.has(section.key))
        found.set(section.key, { verb, key: section.key, heading: section.heading, problem: entry.slice(at + 2), description: section.description });
    }
  }
  return [...found.values()];
}

export interface ViewContext {
  metrics: Metric[];
  observations: Observation[];
  index: Index;
  /** Milestone items in release order. */
  milestones: Item[];
  links?: ReturnType<typeof commitsByItem>;
}

function viewContext(project: Project): ViewContext {
  return {
    metrics: loadMetrics(project),
    observations: loadObservations(project),
    index: buildIndex(project.items()),
    milestones: milestones(project),
    links: commitsByItem(project),
  };
}

function itemView(project: Project, item: Item, context: ViewContext): ItemView {
  const { extra: _extra, body: _body, ...rest } = item;
  const linked = context.links?.get(item.id);
  const chain = new Set([item.id, ...project.ancestors(item).map((a) => a.id)]);
  return {
    ...rest,
    lifecycle: project.schema.of(item).lifecycle.name,
    summary: summary(item),
    outcome: outcome(item),
    sections: sectionViews(project, item),
    acceptance: acceptance(item),
    relations: relations(item, context.index),
    decisions: decisions(project, item),
    required: requiredSections(project, item),
    // As graph.ts#milestonesOf, over the release order computed once.
    milestones: context.milestones.filter((m) => m.id !== item.id && m.depends.some((d) => chain.has(d))).map((m) => m.id),
    progress: progress(project, item),
    blockedBy: openBlockers(project, item).map((b) => b.id),
    commits: (linked?.mentions ?? []).slice(0, 20).map((c) => ({ hash: c.hash.slice(0, 10), date: c.date, subject: c.subject })),
    files: (linked?.files ?? []).slice(0, 40),
    deltas: itemDeltas(item, context.metrics, context.observations).map((d) => ({
      metric: d.metric.id,
      subject: d.subject,
      case: d.case,
      baseline: d.baseline?.value,
      latest: d.latest.value,
      improved: d.improved,
    })),
  };
}

/** Daily created/closed/open counts of goals and issues: the convergence curve. */
export function history(items: Item[], zone?: string): HistoryPoint[] {
  const work = items.filter((i) => i.type === "issue" || i.type === "goal");
  const dates = work.flatMap((i) => [i.created, i.closed]).filter((d): d is string => Boolean(d && parseDate(d)));
  if (!dates.length) return [];
  const first = dates.map((d) => dayOf(d, zone)!).sort()[0]!;
  const last = dayIn(now(), zone);
  const points: HistoryPoint[] = [];
  const createdOn = new Map<string, number>();
  const closedOn = new Map<string, number>();
  for (const item of work) {
    const created = dayOf(item.created, zone);
    const closed = dayOf(item.closed, zone);
    if (created) createdOn.set(created, (createdOn.get(created) ?? 0) + 1);
    if (closed) closedOn.set(closed, (closedOn.get(closed) ?? 0) + 1);
  }
  let open = 0;
  for (let date = first; date <= last; date = nextDay(date)) {
    const created = createdOn.get(date) ?? 0;
    const closed = closedOn.get(date) ?? 0;
    open += created - closed;
    points.push({ date, created, closed, open });
  }
  return points;
}

export interface PortfolioEntry {
  key: string;
  name: string;
  mission: string;
  counts: { active: number; open: number; paused: number; blocked: number; done: number; waiting: number; attention: number };
  headline: { id: string; name: string; unit?: string; better: string; latest?: number | null; best?: number | null; target?: number }[];
  updated?: string;
}

export function portfolioEntry(snap: Snapshot): PortfolioEntry {
  const work = snap.items.filter((i) => i.type !== "note" && i.lifecycle !== "ongoing");
  const count = (status: string) => work.filter((i) => i.status === status).length;
  return {
    key: snap.project.key,
    name: snap.project.name,
    mission: snap.project.mission,
    counts: {
      active: count("active"),
      open: count("open"),
      paused: count("paused"),
      blocked: work.filter((i) => i.blockedBy.length && i.status !== "done" && i.status !== "dropped").length,
      done: count("done"),
      waiting: snap.items.filter((i) => i.kind === "question" && i.status === "proposed").length,
      attention: snap.findings.filter((f) => f.level !== "info").length,
    },
    headline: snap.metrics
      .filter((m) => m.headline)
      .map((m) => {
        const rows = snap.observations.filter((o) => o.metric === m.id && typeof o.value === "number");
        const values = rows.map((o) => o.value!);
        const best = m.better === "higher" ? Math.max(...values) : m.better === "lower" ? Math.min(...values) : undefined;
        return { id: m.id, name: m.name, unit: m.unit, better: m.better, latest: rows.at(-1)?.value, best: values.length ? best : undefined, target: m.target };
      }),
    updated: snap.items
      .map((i) => i.updated)
      .sort((a, b) => timeOf(a) - timeOf(b))
      .at(-1),
  };
}

export function snapshot(project: Project): Snapshot {
  project.invalidate();
  const items = project.items();
  const context = viewContext(project);
  const findings = [...triage(project), ...check(project, { quick: true }).filter((f) => f.level !== "info")];
  return {
    version: 2,
    generatedAt: isoTime(),
    project: { key: project.config.key, name: project.config.name, mission: project.config.mission, dir: path.basename(project.root), timezone: project.zone },
    head: project.isGit ? { commit: shortHead(project.root), branch: tryGit(project.root, ["branch", "--show-current"])?.trim() || undefined } : undefined,
    items: items.map((item) => itemView(project, item, context)),
    milestones: context.milestones.map((m) => m.id),
    metrics: context.metrics,
    observations: context.observations,
    // A snapshot carries no absolute path: a session of another worktree names that worktree only.
    sessions: allSessions(project).map((s) => (s.worktree ? { ...s, worktree: path.basename(s.worktree) } : s)),
    board: readBoard(project, 7 * 86_400_000),
    findings,
    history: history(items, project.zone),
  };
}
