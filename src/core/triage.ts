import { bodyBytes, isLive } from "./items.ts";
import { isWork, openBlockers, progress } from "./graph.ts";
import type { Project } from "./project.ts";
import { RESOLVED, type Finding, type Item } from "./types.ts";
import { stamp, timeOf } from "./time.ts";
import { daysSince } from "./util.ts";

/**
 * Items that need a human or agent decision: stale work, overdue reviews, open questions,
 * undecided ideas, goals ready to close and children of rescoped parents.
 */
export function triage(project: Project): Finding[] {
  const { stale, budgets } = project.config;
  const findings: Finding[] = [];
  const byId = project.byId();
  const add = (level: Finding["level"], code: string, item: Item, message: string) => findings.push({ level, code, item: item.id, message });

  for (const item of project.items()) {
    if (!isLive(item)) continue;
    const idle = daysSince(item.updated) ?? 0;
    // Work on children counts as a touch of their goal or direction.
    const lifecycle = project.schema.of(item).lifecycle.name;
    const childTouch = item.type === "goal" ? project.descendants(item.id).map((c) => c.updated) : [];
    const lastLook = [item.updated, item.reviewed, ...childTouch]
      .filter(Boolean)
      .sort((a, b) => timeOf(a) - timeOf(b))
      .at(-1);
    const idleSinceLook = daysSince(lastLook) ?? idle;
    const work = isWork(project, item);

    if (work && item.status === "active" && idleSinceLook > stale.activeDays) {
      add("warn", "stale-active", item, `active but untouched for ${idleSinceLook}d: finish, pause or split it`);
    }
    if ((work || lifecycle === "ongoing") && item.status === "paused" && idleSinceLook > stale.pausedDays) {
      add("warn", "stale-paused", item, `paused for ${idleSinceLook}d: resume, drop or merge it`);
    }
    if (item.status === "open" && work && lifecycle !== "milestone" && idleSinceLook > stale.openDays) {
      add("info", "stale-open", item, `open and untouched for ${idleSinceLook}d: is it still relevant?`);
    }
    if (lifecycle === "idea" && item.status === "new" && idleSinceLook > stale.ideaDays) {
      add("warn", "idea-undecided", item, `idea without disposition for ${idleSinceLook}d`);
    }
    if (lifecycle === "question" && item.status === "proposed") {
      const waiting = daysSince(item.created) ?? 0;
      add(waiting > stale.proposedDays ? "warn" : "info", "waiting-on-owner", item, `open question for the owner (${waiting}d)`);
    }
    if (lifecycle === "ongoing" && item.status === "active") {
      const every = item.reviewEvery ?? 14;
      const since = daysSince(item.reviewed ?? item.created) ?? 0;
      if (since > every) add("warn", "review-due", item, `direction review due (last ${since}d ago, every ${every}d)`);
    }
    const parent = item.parent ? byId.get(item.parent) : undefined;
    if (parent?.rescoped && (!lastLook || timeOf(lastLook) < timeOf(parent.rescoped))) {
      add("warn", "parent-rescoped", item, `parent ${parent.id} was rescoped on ${stamp(parent.rescoped, project.zone)}: keep, rescope or drop`);
    }
    if (parent && RESOLVED.has(parent.status) && item.type !== "note") {
      add("warn", "orphaned", item, `parent ${parent.id} is ${parent.status} but this item is still ${item.status}`);
    }
    for (const dep of item.depends) {
      const target = byId.get(dep);
      if (target && (target.status === "dropped" || target.status === "rejected")) {
        add("warn", "dropped-dependency", item, `depends on ${target.id}, which was ${target.status}`);
      }
    }
    if (work && item.status !== "paused") {
      const p = progress(project, item);
      if (lifecycle === "milestone" && item.depends.length && !openBlockers(project, item).length) {
        add("info", "ready-to-close", item, "everything it depends on is resolved: tick its exit criteria and close it");
      } else if (p && p.source === "children" && p.total > 0 && p.done === p.total) {
        add("info", "ready-to-close", item, `all ${p.total} children are resolved: close it with an outcome`);
      }
    }
    if (bodyBytes(item) > budgets.itemKB * 1024) {
      add("warn", "oversized", item, `body is ${Math.round(bodyBytes(item) / 1024)} KB (budget ${budgets.itemKB} KB): split it or move detail to KPIs/notes`);
    }
    if (item.status === "active" && openBlockers(project, item).length) {
      add(
        "info",
        "active-but-blocked",
        item,
        `active while blocked on ${openBlockers(project, item)
          .map((b) => b.id)
          .join(", ")}`,
      );
    }
  }
  const order = { error: 0, warn: 1, info: 2 };
  return findings.sort((a, b) => order[a.level] - order[b.level] || a.code.localeCompare(b.code));
}
