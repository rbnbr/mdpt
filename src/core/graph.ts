import { commitLog, type Commit } from "./git.ts";
import { commitCache } from "./state.ts";
import { ID_IN_TEXT } from "./ids.ts";
import { acceptance, isLive, isResolved } from "./items.ts";
import type { Project } from "./project.ts";
import { PRIORITIES, type Item } from "./types.ts";

/** Goals, milestones and issues: items that end when their work is done. Directions and notes are not work. */
export function isWork(project: Project, item: Item): boolean {
  return item.type !== "note" && project.schema.of(item).lifecycle.name !== "ongoing";
}

/** Unresolved prerequisites of the item and of its ancestors (blockers are inherited). */
export function openBlockers(project: Project, item: Item): Item[] {
  const byId = project.byId();
  const blockers = new Map<string, Item>();
  const chain = [...project.ancestors(item), item];
  for (const holder of chain) {
    for (const dep of holder.depends) {
      const target = byId.get(dep);
      // A goal that waits for its own subtree waits for this item's work: items on the item's own chain
      // (itself, an ancestor or a descendant) never block it.
      const own = target && (chain.some((c) => c.id === target.id) || project.ancestors(target).some((a) => a.id === item.id));
      if (target && !own && !isResolved(target)) blockers.set(target.id, target);
    }
  }
  return [...blockers.values()];
}

export interface Progress {
  done: number;
  total: number;
  source: "children" | "acceptance";
}

/** Progress from work children when there are any, otherwise from acceptance checkboxes. */
export function progress(project: Project, item: Item): Progress | undefined {
  const children = project.children(item.id).filter((c) => isWork(project, c));
  if (children.length) {
    return { done: children.filter(isResolved).length, total: children.length, source: "children" };
  }
  const boxes = acceptance(item);
  const counted = boxes.filter((b) => !b.struck);
  if (counted.length) return { done: counted.filter((b) => b.done).length, total: counted.length, source: "acceptance" };
  return undefined;
}

export interface Criteria {
  met: number;
  total: number;
}

/** The item's acceptance or exit criteria: a ticked box is met; a struck one counts neither as open nor as met. */
export function criteria(item: Item): Criteria | undefined {
  const boxes = acceptance(item).filter((b) => !b.struck);
  return boxes.length ? { met: boxes.filter((b) => b.done).length, total: boxes.length } : undefined;
}

/** Child work and criteria in plain words, each only when present: "58/75 items done · 14/24 criteria met". */
export function progressWords(project: Project, item: Item): string {
  const children = project.children(item.id).filter((c) => isWork(project, c));
  const c = criteria(item);
  return [children.length ? `${children.filter(isResolved).length}/${children.length} items done` : "", c ? `${c.met}/${c.total} criteria met` : ""]
    .filter(Boolean)
    .join(" · ");
}

export interface MilestoneEntry {
  item: Item;
  criteria?: Criteria;
  /** Unticked criteria with their 1-based numbers, as `mdpt tick ID N` takes them. */
  open: { n: number; text: string }[];
}

export interface MilestoneReport {
  milestone: Item;
  goals: MilestoneEntry[];
  issues: MilestoneEntry[];
  /** Criteria of the goals the milestone depends on, met of total. */
  criteria: Criteria;
}

/** Milestone items in release order: a milestone comes after the milestones it depends on, then by creation. */
export function milestones(project: Project): Item[] {
  const all = project.items().filter((i) => i.kind === "milestone");
  const ids = new Set(all.map((m) => m.id));
  const remaining = [...all].sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
  const ordered: Item[] = [];
  const done = new Set<string>();
  while (remaining.length) {
    const index = remaining.findIndex((m) => m.depends.every((d) => !ids.has(d) || done.has(d)));
    const [next] = remaining.splice(index < 0 ? 0 : index, 1);
    ordered.push(next!);
    done.add(next!.id);
  }
  return ordered;
}

/** What a milestone depends on (live items, or all with `all`), each with its criteria and the open ones. */
export function milestoneReport(project: Project, milestone: Item, all = false): MilestoneReport {
  const byId = project.byId();
  const entry = (item: Item): MilestoneEntry => ({
    item,
    criteria: criteria(item),
    open: acceptance(item).flatMap((b, i) => (b.done || b.struck ? [] : [{ n: i + 1, text: b.text }])),
  });
  const items = milestone.depends.flatMap((id) => byId.get(id) ?? []).filter((i) => i.kind !== "milestone" && (all || isLive(i)));
  const goals = items.filter((i) => i.type === "goal").map(entry);
  const issues = items.filter((i) => i.type === "issue").map(entry);
  const sum = (key: keyof Criteria) => goals.reduce((n, g) => n + (g.criteria?.[key] ?? 0), 0);
  return { milestone, goals, issues, criteria: { met: sum("met"), total: sum("total") } };
}

/** The milestones an item is needed by, directly or through an ancestor, in release order. */
export function milestonesOf(project: Project, item: Item): Item[] {
  const chain = new Set([item.id, ...project.ancestors(item).map((a) => a.id)]);
  return milestones(project).filter((m) => m.depends.some((d) => chain.has(d)));
}

function priorityRank(item: Item): number {
  const index = PRIORITIES.indexOf((item.priority ?? "") as (typeof PRIORITIES)[number]);
  return index < 0 ? 2 : index;
}

/** Unblocked work that can start next, ordered by priority, then the nearest prioritized ancestor's priority, then active parents, then age. */
export function nextItems(project: Project, limit = 5): Item[] {
  const byId = project.byId();
  return project
    .items()
    .filter((item) => item.type === "issue" && item.status === "open")
    .filter((item) => project.children(item.id).every((c) => !isLive(c) || !isWork(project, c)))
    .filter((item) => openBlockers(project, item).length === 0)
    .sort((a, b) => {
      const pa = priorityRank(a) - priorityRank(b);
      if (pa) return pa;
      const goalPriority = (i: Item) => {
        const goal = project
          .ancestors(i)
          .reverse()
          .find((a) => a.priority);
        return goal ? priorityRank(goal) : 2;
      };
      const pg = goalPriority(a) - goalPriority(b);
      if (pg) return pg;
      const activeParent = (i: Item) => (i.parent && byId.get(i.parent)?.status === "active" ? 0 : 1);
      const ap = activeParent(a) - activeParent(b);
      if (ap) return ap;
      return a.created.localeCompare(b.created);
    })
    .slice(0, limit);
}

export interface ItemCommits {
  /** Commits whose message mentions the item (by ID or imported number). */
  mentions: Commit[];
  /** Files changed by those commits outside the work/ directory. */
  files: string[];
}

/** Links items to commits through their IDs in commit messages: robust against moved code. */
export function commitsByItem(project: Project, limit = 3000): Map<string, ItemCommits> {
  const items = project.items();
  const ids = new Set(items.map((i) => i.id));
  const legacy = new Map(items.filter((i) => i.legacy).map((i) => [String(Number(i.legacy)), i.id]));
  const result = new Map<string, ItemCommits>();
  if (!project.isGit) return result;
  for (const commit of commitLog(project.root, limit, commitCache(project.root))) {
    const text = `${commit.subject}\n${commit.body}`;
    const found = new Set<string>();
    for (const match of text.matchAll(ID_IN_TEXT)) if (ids.has(match[0])) found.add(match[0]);
    if (legacy.size) {
      for (const match of text.matchAll(/(?<![\w/])#(\d{1,5})\b/g)) {
        const id = legacy.get(String(Number(match[1])));
        if (id) found.add(id);
      }
    }
    for (const id of found) {
      const entry = result.get(id) ?? { mentions: [], files: [] };
      entry.mentions.push(commit);
      for (const file of commit.files) if (!file.startsWith("work/") && !entry.files.includes(file)) entry.files.push(file);
      result.set(id, entry);
    }
  }
  return result;
}
