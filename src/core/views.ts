import path from "node:path";
import { readOwn, removeOwn, writeAtomic } from "./fsutil.ts";
import { criteria, isWork, milestoneReport, milestones as milestoneItems, milestonesOf, openBlockers, progressWords } from "./graph.ts";
import { icon, isLive, summary } from "./items.ts";
import { formatValue, loadMetrics, loadObservations, metricStats } from "./metrics.ts";
import type { Project } from "./project.ts";
import { groupMetrics, ITEM_TYPES, PRIORITIES, TYPE_FOLDERS, type Item, type ItemType } from "./types.ts";
import { stamp, timeOf } from "./time.ts";
import { truncate } from "./util.ts";

/*
 * Generated Markdown views for browsing a project on its Git host: work/README.md is the roadmap,
 * work/<type>/README.md lists that folder's items, open ones first. They depend only on the files in
 * work/ (never on the clock), so the same items always give the same text.
 */

export const MARK = "<!-- Generated from the item files; do not edit. Every mdpt change rewrites it; `mdpt views` regenerates it. -->";

const FOLDER: Record<ItemType, { title: string; live: string; resolved: string }> = {
  goal: { title: "Goals", live: "Open", resolved: "Closed" },
  issue: { title: "Issues", live: "Open", resolved: "Closed" },
  note: { title: "Notes", live: "Current and open", resolved: "Closed" },
};

const STATUS_ORDER = ["active", "proposed", "open", "new", "current", "paused"];

function cell(text: string | undefined): string {
  return (text ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

function rank(item: Item): number[] {
  const status = STATUS_ORDER.indexOf(item.status);
  const priority = PRIORITIES.indexOf((item.priority ?? "") as (typeof PRIORITIES)[number]);
  return [status < 0 ? STATUS_ORDER.length : status, priority < 0 ? 2 : priority];
}

function byRank(a: Item, b: Item): number {
  const [sa, pa] = rank(a);
  const [sb, pb] = rank(b);
  return sa! - sb! || pa! - pb! || a.created.localeCompare(b.created) || a.id.localeCompare(b.id);
}

function byClosed(a: Item, b: Item): number {
  return timeOf(b.closed ?? b.updated) - timeOf(a.closed ?? a.updated) || a.id.localeCompare(b.id);
}

/** Dependencies first, otherwise by rank; dependencies outside the group do not reorder it. */
function dependencyOrder(items: Item[]): Item[] {
  const remaining = [...items].sort(byRank);
  const ids = new Set(remaining.map((i) => i.id));
  const done = new Set<string>();
  const ordered: Item[] = [];
  while (remaining.length) {
    const index = remaining.findIndex((i) => i.depends.every((d) => !ids.has(d) || done.has(d)));
    const [next] = remaining.splice(index < 0 ? 0 : index, 1);
    ordered.push(next!);
    done.add(next!.id);
  }
  return ordered;
}

function table(header: string[], rows: string[][]): string[] {
  // Columns that are empty in every row are left out.
  const keep = header.map((_, i) => i === 0 || i === 1 || rows.some((r) => r[i]));
  const pick = (r: string[]) => `| ${r.filter((_, i) => keep[i]).join(" | ")} |`;
  return [pick(header), pick(header.map(() => "---")), ...rows.map(pick)];
}

class Links {
  private project: Project;
  private from: string;
  constructor(project: Project, from: string) {
    this.project = project;
    this.from = from;
  }
  to(item: Item): string {
    return path.relative(this.from, path.join(this.project.root, item.file)).split(path.sep).join("/");
  }
  item(item: Item): string {
    return `[${item.id}](${this.to(item)}) ${cell(item.title)}${item.legacy ? ` (#${Number(item.legacy)})` : ""}`;
  }
}

function criteriaText(item: Item): string {
  const c = criteria(item);
  return c ? `${c.met}/${c.total}` : "";
}

function roadmap(project: Project, items: Item[]): string {
  const links = new Links(project, project.workDir);
  const byId = new Map(items.map((i) => [i.id, i]));
  const work = items.filter((i) => isWork(project, i) && i.kind !== "milestone");
  const live = work.filter(isLive);
  const count = (status: string) => work.filter((i) => i.status === status).length;
  const blocked = live.filter((i) => openBlockers(project, i).length > 0).length;
  const waiting = items.filter((i) => i.kind === "question" && i.status === "proposed").sort(byRank);
  const ideas = items.filter((i) => i.kind === "idea" && i.status === "new").length;

  const out = [MARK, `# ${project.config.name} roadmap`, ""];
  if (project.config.mission) out.push(project.config.mission, "");
  const status = [`${count("active")} active`, `${count("open")} open`, `${count("paused")} paused`, `${blocked} blocked`, `${count("done")} done`];
  if (waiting.length) status.push(`**${waiting.length} waiting on the owner**`);
  if (ideas) status.push(`${ideas} ideas without a disposition`);
  out.push(`**Work:** ${status.join(" · ")}`, "");
  const folders = ITEM_TYPES.map((type) => [type, items.filter((i) => i.type === type).length] as const).filter(([, n]) => n);
  out.push(`**Browse:** ${folders.map(([type, n]) => `[${FOLDER[type].title.toLowerCase()}](${TYPE_FOLDERS[type]}/) ${n}`).join(" · ")}`);

  if (waiting.length) {
    out.push("", "## Waiting on the owner", "");
    for (const q of waiting) out.push(`- ${links.item(q)}`);
  }

  const metrics = loadMetrics(project);
  const shown = metrics.some((m) => m.headline) ? metrics.filter((m) => m.headline) : metrics.slice(0, 12);
  if (shown.length) {
    const observations = loadObservations(project);
    out.push("", "## KPIs");
    const grouped = groupMetrics(shown);
    for (const [name, members] of grouped) {
      if (grouped.length > 1 || name) out.push("", `### ${cell(name || "Ungrouped")}`);
      const rows = members.map((m) => {
        const stats = metricStats(m, observations);
        const value = (o: typeof stats.latest) => (o ? `${formatValue(o.value, m.unit)}${o.subject ? ` (${cell(o.subject)})` : ""}` : "—");
        return [
          cell(m.name),
          m.better === "none" ? "" : m.better,
          value(stats.best),
          value(stats.latest),
          m.target === undefined ? "" : formatValue(m.target, m.unit),
        ];
      });
      out.push("", ...table(["KPI", "Better", "Best", "Latest", "Target"], rows));
    }
  }

  const directions = items.filter((i) => i.kind === "direction" && isLive(i)).sort(byRank);
  if (directions.length) {
    out.push("", "## Directions", "");
    for (const d of directions) out.push(`- ${icon(d.status, d.kind)} ${links.item(d)}${progressWords(project, d) ? ` · ${progressWords(project, d)}` : ""}`);
  }

  // Milestones in release order, each with what it depends on; the earliest open one names its open items.
  const allMilestones = milestoneItems(project);
  if (allMilestones.length) {
    out.push("", "## Milestones", "");
    const needs = (m: Item) => m.depends.flatMap((id) => byId.get(id) ?? []).filter((i) => i.kind !== "milestone");
    const rows = allMilestones.map((m) => {
      const open = needs(m).filter(isLive);
      const goals = milestoneReport(project, m, true).criteria;
      const own = criteria(m);
      return [
        icon(m.status, m.kind),
        links.item(m),
        String(open.length),
        String(open.filter((i) => i.status === "active").length),
        String(needs(m).filter((i) => i.status === "done").length),
        goals.total ? `${goals.met}/${goals.total}` : "",
        own ? `${own.met}/${own.total}` : "",
      ];
    });
    out.push(...table(["", "Milestone", "Open", "Active", "Done", "Goal criteria met", "Exit criteria met"], rows));
    const current = allMilestones.find((m) => isLive(m));
    if (current) {
      const open = dependencyOrder(needs(current).filter(isLive));
      if (open.length)
        out.push("", `**Earliest open milestone ${cell(current.title)} depends on:** ${open.map((i) => `[${i.id}](${links.to(i)})`).join(", ")}`);
    }
  }

  // Open work, grouped under its nearest goal; goals nest by their parents.
  const nearestGoal = (item: Item): Item | undefined => {
    const seen = new Set<string>();
    let parent = item.parent ? byId.get(item.parent) : undefined;
    while (parent && !seen.has(parent.id)) {
      if (parent.kind === "goal") return parent;
      seen.add(parent.id);
      parent = parent.parent ? byId.get(parent.parent) : undefined;
    }
    return undefined;
  };
  const liveGoals = live.filter((i) => i.kind === "goal");
  const issuesUnder = (goal: Item) => live.filter((i) => i.type === "issue" && nearestGoal(i) === goal);
  const issueRows = (issues: Item[]) =>
    dependencyOrder(issues).map((i) => [
      icon(i.status, i.kind),
      `${i.parent && byId.get(i.parent)?.type === "issue" ? "↳ " : ""}${links.item(i)}`,
      i.kind,
      i.priority ?? "",
      milestonesOf(project, i)
        .map((m) => cell(m.title))
        .join(", "),
      criteriaText(i),
      openBlockers(project, i)
        .map((b) => `[${b.id}](${links.to(b)})`)
        .join(", "),
    ]);
  out.push("", "## Open work");
  const goalSection = (goal: Item, depth: number) => {
    const done = progressWords(project, goal);
    out.push("", `${"#".repeat(Math.min(depth, 6))} ${icon(goal.status, goal.kind)} ${links.item(goal)}${done ? ` · ${done}` : ""}`);
    const blockers = openBlockers(project, goal);
    if (blockers.length) out.push("", `Waits for ${blockers.map((b) => `[${b.id}](${links.to(b)})`).join(", ")}.`);
    const issues = issuesUnder(goal);
    if (issues.length) out.push("", ...table(["", "Issue", "Kind", "Priority", "Milestone", "Criteria met", "Waits for"], issueRows(issues)));
    for (const child of liveGoals.filter((g) => nearestGoal(g) === goal).sort(byRank)) goalSection(child, depth + 1);
  };
  for (const goal of liveGoals.filter((g) => !nearestGoal(g) || !isLive(nearestGoal(g)!)).sort(byRank)) goalSection(goal, 3);
  const loose = live.filter((i) => i.type === "issue" && (!nearestGoal(i) || !isLive(nearestGoal(i)!)));
  if (loose.length)
    out.push("", "### Not under an open goal", "", ...table(["", "Issue", "Kind", "Priority", "Milestone", "Criteria met", "Waits for"], issueRows(loose)));
  if (!live.length) out.push("", "Nothing open.");

  const closed = work.filter((i) => !isLive(i)).sort(byClosed);
  if (closed.length) {
    out.push("", "## Recently closed", "");
    out.push(
      ...table(
        ["Closed", "", "Item", "Outcome"],
        closed
          .slice(0, 15)
          .map((i) => [stamp(i.closed ?? i.updated, project.zone), icon(i.status, i.kind), links.item(i), cell(truncate(summary(i) ?? "", 160))]),
      ),
    );
    if (closed.length > 15) {
      const all = (["goal", "issue"] as const)
        .filter((t) => closed.some((i) => i.type === t))
        .map((t) => `[closed ${TYPE_FOLDERS[t]}](${TYPE_FOLDERS[t]}/README.md#closed)`);
      out.push("", `All ${closed.length}: ${all.join(" · ")}`);
    }
  }
  return `${out.join("\n")}\n`;
}

function folderIndex(project: Project, type: ItemType, items: Item[]): string {
  const names = FOLDER[type];
  const links = new Links(project, project.folder(type));
  const byId = new Map(project.items().map((i) => [i.id, i]));
  const live = items.filter(isLive).sort(byRank);
  const resolved = items.filter((i) => !isLive(i)).sort(byClosed);
  const out = [
    MARK,
    `# ${names.title} · ${project.config.name}`,
    "",
    `[Roadmap](../README.md) · ${live.length} ${names.live.toLowerCase()} · ${resolved.length} ${names.resolved.toLowerCase()}`,
  ];
  out.push("", `## ${names.live}`);
  // One table per kind, in the order the kinds are defined; kinds without live items are left out.
  const kinds = [...project.schema.kinds.map((k) => k.kind), ...new Set(live.map((i) => i.kind))].filter((kind, index, all) => all.indexOf(kind) === index);
  for (const kind of kinds) {
    const members = live.filter((i) => i.kind === kind);
    if (!members.length) continue;
    out.push(
      "",
      `### ${kind} (${members.length})`,
      "",
      ...table(
        ["", "Item", "Priority", "Tags", "Progress", "Parent", "Summary"],
        members.map((i) => {
          const parent = i.parent ? byId.get(i.parent) : undefined;
          return [
            icon(i.status, i.kind),
            links.item(i),
            i.priority ?? "",
            cell(i.tags.join(", ")),
            progressWords(project, i),
            parent ? `[${cell(truncate(parent.title, 50))}](${links.to(parent)})` : "",
            type === "note" ? cell(truncate(summary(i) ?? "", 140)) : "",
          ];
        }),
      ),
    );
  }
  if (!live.length) out.push("", "None.");
  out.push("", `## ${names.resolved}`, "");
  if (resolved.length) {
    out.push(
      ...table(
        ["Closed", "", "Item", "Kind", "Outcome"],
        resolved.map((i) => [stamp(i.closed ?? i.updated, project.zone), icon(i.status, i.kind), links.item(i), i.kind, cell(truncate(summary(i) ?? "", 160))]),
      ),
    );
  } else out.push("None.");
  return `${out.join("\n")}\n`;
}

/** The generated views by project-relative path. */
function renderViews(project: Project): Map<string, string> {
  const items = project.items();
  const views = new Map<string, string>([[path.posix.join("work", "README.md"), roadmap(project, items)]]);
  for (const type of ITEM_TYPES) {
    const own = items.filter((i) => i.type === type && path.dirname(path.join(project.root, i.file)) === project.folder(type));
    if (own.length) views.set(path.posix.join("work", TYPE_FOLDERS[type], "README.md"), folderIndex(project, type, own));
  }
  return views;
}

/** A view's current text; undefined when it is missing or a symlink, which writeViews refuses to replace. */
function current(project: Project, file: string): string | undefined {
  try {
    return readOwn(project.root, path.join(project.root, file));
  } catch {
    return undefined;
  }
}

function stale(project: Project, views: Map<string, string>): string[] {
  return ITEM_TYPES.map((type) => TYPE_FOLDERS[type])
    .map((folder) => path.posix.join("work", folder, "README.md"))
    .filter((file) => !views.has(file) && current(project, file)?.startsWith(MARK));
}

/** Views whose file is missing or differs from what the items give. */
export function outdatedViews(project: Project): string[] {
  const views = renderViews(project);
  const differ = [...views].filter(([file, content]) => current(project, file) !== content);
  return [...differ.map(([file]) => file), ...stale(project, views)];
}

/** Writes the views that changed and removes those of emptied folders; returns the touched files. */
export function writeViews(project: Project): string[] {
  const views = renderViews(project);
  const touched: string[] = [];
  for (const [file, content] of views) {
    if (current(project, file) === content) continue;
    writeAtomic(project.root, path.join(project.root, file), content);
    touched.push(file);
  }
  for (const file of stale(project, views)) {
    removeOwn(project.root, path.join(project.root, file));
    touched.push(file);
  }
  return touched;
}
