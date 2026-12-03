// Milestones in release order with what they depend on, then the collapsible goal/direction tree
// with progress, blockers and dependency highlighting. Resolved branches are folded into a count
// so the live work stays in view.
import { useMemo, useState } from "react";
import {
  ago,
  byUrgency,
  criteriaCount,
  isDirection,
  isLive,
  isMilestone,
  isResolved,
  matchesText,
  plural,
  tone,
  uniqueSorted,
  type ItemView,
  type Model,
} from "../model.ts";
import { Card, Empty, ItemLink, Progress, BlockedBadge, StatusIcon, useNav } from "../ui.tsx";

const TREE_TYPES = new Set(["goal", "issue"]);
const STATUS_FILTERS = ["any", "live", "active", "blocked", "open", "paused", "done", "dropped"] as const;

interface Filters {
  kind: string;
  status: (typeof STATUS_FILTERS)[number];
  tag: string;
  milestone: string;
  text: string;
}

const DEFAULT_FILTERS: Filters = {
  kind: "",
  status: "any",
  tag: "",
  milestone: "",
  text: "",
};

function statusMatches(item: ItemView, status: Filters["status"]): boolean {
  switch (status) {
    case "any":
      return true;
    case "live":
      return isLive(item);
    case "blocked":
      return tone(item) === "blocked" || (isLive(item) && item.blockedBy.length > 0);
    case "done":
      return item.status === "done";
    case "dropped":
      return item.status === "dropped" || item.status === "retired";
    default:
      return item.status === status;
  }
}

function treeChildren(model: Model, id: string): ItemView[] {
  return (model.children.get(id) ?? []).filter((c) => TREE_TYPES.has(c.type)).sort(byUrgency);
}

/** The milestones in release order, each with the items it depends on and how many of them are resolved. */
function Milestones({ model }: { model: Model }) {
  const milestones = model.snap.milestones.flatMap((id) => model.byId.get(id) ?? []);
  if (!milestones.length) return null;
  return (
    <Card title="Milestones" count={milestones.length} id="milestones">
      <ol className="milestones">
        {milestones.map((m) => {
          const needs = m.depends.flatMap((id) => model.byId.get(id) ?? []);
          const earlier = needs.filter(isMilestone);
          const items = needs.filter((n) => !isMilestone(n)).sort(byUrgency);
          const criteria = criteriaCount(m);
          return (
            <li key={m.id} className="milestone">
              <details open={isLive(m)}>
                <summary>
                  <ItemLink item={m} />
                  <span className="muted small">
                    {[
                      m.status,
                      items.length ? `${items.filter(isResolved).length} of ${items.length} needed items resolved` : "depends on nothing yet",
                      criteria ? `${criteria.met}/${criteria.total} exit criteria met` : "",
                      earlier.length ? `after ${earlier.map((e) => e.title).join(", ")}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </summary>
                {items.length > 0 && (
                  <ul className="plain milestone-needs" aria-label={`${m.title} depends on`}>
                    {items.map((n) => (
                      <li key={n.id} className="row-line">
                        <ItemLink item={n} />
                        <span className="type-tag">{n.kind}</span>
                        {n.progress && <Progress done={n.progress.done} total={n.progress.total} />}
                        <BlockedBadge item={n} />
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

export function Roadmap({ model }: { model: Model }) {
  const { open, selected } = useNav();
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(model.snap.items.filter((i) => TREE_TYPES.has(i.type) && !i.parent && isLive(i)).map((i) => i.id)),
  );
  const [unfolded, setUnfolded] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<string | undefined>();

  // A milestone is shown above the tree; it stays in the tree only as the parent of other work.
  const items = model.snap.items.filter(
    (i) => TREE_TYPES.has(i.type) && !(isMilestone(i) && !(model.children.get(i.id) ?? []).some((c) => TREE_TYPES.has(c.type))),
  );
  const tags = useMemo(() => uniqueSorted(items.flatMap((i) => i.tags)), [model]); // eslint-disable-line react-hooks/exhaustive-deps
  const kinds = useMemo(() => uniqueSorted(items.map((i) => i.kind)), [model]); // eslint-disable-line react-hooks/exhaustive-deps
  const milestones = model.snap.milestones.flatMap((id) => model.byId.get(id) ?? []);
  /** The milestones that depend on an item directly. */
  const neededFor = (item: ItemView) => milestones.filter((m) => m.depends.includes(item.id));
  const filtering = JSON.stringify(filters) !== JSON.stringify(DEFAULT_FILTERS);

  const visible = useMemo(() => {
    if (!filtering) return undefined;
    const matches = items.filter(
      (i) =>
        (!filters.kind || i.kind === filters.kind) &&
        statusMatches(i, filters.status) &&
        (!filters.tag || i.tags.includes(filters.tag)) &&
        (!filters.milestone || i.milestones.includes(filters.milestone)) &&
        matchesText(i, filters.text.trim()),
    );
    const set = new Set<string>();
    for (const m of matches) {
      set.add(m.id);
      for (const a of model.ancestors(m)) set.add(a.id);
    }
    return { set, count: matches.length };
  }, [filters, model]); // eslint-disable-line react-hooks/exhaustive-deps

  const focus = hover ?? selected;
  const focusItem = focus ? model.byId.get(focus) : undefined;
  const prerequisites = new Set(focusItem?.depends ?? []);
  const dependents = new Set(focus ? (model.dependents.get(focus) ?? []) : []);

  const roots = items.filter((i) => !i.parent || !model.byId.has(i.parent));
  const rootGroups = roots.filter((i) => i.type !== "issue").sort(byUrgency);
  const loose = roots.filter((i) => i.type === "issue").sort(byUrgency);

  const toggle = (id: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const unfold = (id: string) =>
    setUnfolded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderList = (list: ItemView[], depth: number, groupKey: string) => {
    const shown = visible ? list.filter((i) => visible.set.has(i.id)) : list;
    const live = visible ? shown : shown.filter((i) => !isResolved(i));
    const resolved = visible ? [] : shown.filter((i) => !live.includes(i));
    const counts = new Map<string, number>();
    for (const r of resolved) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
    return (
      <>
        {live.map((item) => renderNode(item, depth))}
        {resolved.length > 0 && (
          <li className="resolved-group">
            <button
              type="button"
              className="node-row fold"
              style={{ paddingLeft: 8 + depth * 18 }}
              onClick={() => unfold(groupKey)}
              aria-expanded={unfolded.has(groupKey)}
            >
              <span className="caret" aria-hidden="true">
                {unfolded.has(groupKey) ? "▾" : "▸"}
              </span>
              <StatusIcon tone="done" />
              <span className="muted">
                {resolved.length} resolved ({[...counts].map(([s, n]) => `${n} ${s}`).join(", ")})
              </span>
            </button>
            {unfolded.has(groupKey) && <ul className="tree">{resolved.map((item) => renderNode(item, depth))}</ul>}
          </li>
        )}
      </>
    );
  };

  const renderNode = (item: ItemView, depth: number) => {
    const kids = treeChildren(model, item.id);
    const shownKids = visible ? kids.filter((k) => visible.set.has(k.id)) : kids;
    const isOpen = visible ? shownKids.length > 0 : expanded.has(item.id);
    const others = (model.children.get(item.id) ?? []).filter((c) => !TREE_TYPES.has(c.type)).length;
    const liveKids = kids.filter((k) => isLive(k)).length;
    const relation = prerequisites.has(item.id) ? "pre" : dependents.has(item.id) ? "post" : focus === item.id ? "focus" : "";
    const t = tone(item);
    return (
      <li key={item.id}>
        <div
          className={`node-row tone-row-${t}${relation ? ` rel-${relation}` : ""}${selected === item.id ? " selected" : ""}${item.type !== "issue" ? " node-group" : ""}`}
          style={{ paddingLeft: 8 + depth * 18 }}
          onMouseEnter={() => setHover(item.id)}
          onMouseLeave={() => setHover(undefined)}
        >
          {shownKids.length > 0 ? (
            <button
              type="button"
              className="caret"
              onClick={() => toggle(item.id)}
              aria-expanded={isOpen}
              aria-label={`${isOpen ? "Collapse" : "Expand"} ${item.title}`}
              disabled={Boolean(visible)}
            >
              {isOpen ? "▾" : "▸"}
            </button>
          ) : (
            <span className="caret" aria-hidden="true" />
          )}
          <button type="button" className="node-main" onClick={() => open(item.id)} onFocus={() => setHover(item.id)} onBlur={() => setHover(undefined)}>
            <StatusIcon tone={t} title={t} />
            <span className={`node-title${isResolved(item) ? " resolved" : ""}`}>{item.title}</span>
            {item.kind !== "task" && <span className="type-tag">{item.kind}</span>}
            {item.legacy && <span className="muted small">#{item.legacy}</span>}
          </button>
          <span className="node-meta">
            {relation === "pre" && <span className="rel-label">needed first</span>}
            {relation === "post" && <span className="rel-label">waits on it</span>}
            {(item.priority === "high" || item.priority === "critical") && isLive(item) && (
              <span className={`badge prio-${item.priority}`}>{item.priority}</span>
            )}
            {neededFor(item).map((m) => (
              <span key={m.id} className="tag milestone-tag" title={`Needed by the milestone ${m.title}`}>
                {m.title}
              </span>
            ))}
            <BlockedBadge item={item} />
            {item.progress && <Progress done={item.progress.done} total={item.progress.total} />}
            {!isOpen && liveKids > 0 && <span className="muted small">{liveKids} live</span>}
            {others > 0 && (
              <span className="muted small" title="questions, notes or ideas under this item">
                +{others}
              </span>
            )}
            <span className="muted small age">{isResolved(item) ? `closed ${ago(item.closed, model.now)}` : `updated ${ago(item.updated, model.now)}`}</span>
          </span>
        </div>
        {isOpen && shownKids.length > 0 && <ul className="tree">{renderList(kids, depth + 1, item.id)}</ul>}
      </li>
    );
  };

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setFilters((f) => ({ ...f, [key]: value }));
  const liveCount = (type: string, direction = false) => items.filter((i) => i.type === type && isDirection(i) === direction && isLive(i)).length;

  return (
    <div className="roadmap">
      <div className="toolbar" role="search">
        <input
          type="search"
          placeholder="Filter by text, ID or #number"
          value={filters.text}
          onChange={(e) => set("text", e.target.value)}
          aria-label="Filter text"
        />
        <select value={filters.kind} onChange={(e) => set("kind", e.target.value)} aria-label="Kind">
          <option value="">all kinds</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {k}s
            </option>
          ))}
        </select>
        <select value={filters.status} onChange={(e) => set("status", e.target.value as Filters["status"])} aria-label="Status">
          {STATUS_FILTERS.map((s) => (
            <option key={s} value={s}>
              {s === "any" ? "any status" : s}
            </option>
          ))}
        </select>
        {tags.length > 0 && (
          <select value={filters.tag} onChange={(e) => set("tag", e.target.value)} aria-label="Tag">
            <option value="">any tag</option>
            {tags.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        )}
        {milestones.length > 0 && (
          <select value={filters.milestone} onChange={(e) => set("milestone", e.target.value)} aria-label="Milestone">
            <option value="">any milestone</option>
            {milestones.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
        )}
        {filtering ? (
          <button type="button" className="button" onClick={() => setFilters(DEFAULT_FILTERS)}>
            Clear ({plural(visible?.count ?? 0, "match", "matches")})
          </button>
        ) : (
          <>
            <button
              type="button"
              className="button"
              onClick={() => setExpanded(new Set(items.filter((i) => treeChildren(model, i.id).length).map((i) => i.id)))}
            >
              Expand all
            </button>
            <button type="button" className="button" onClick={() => setExpanded(new Set())}>
              Collapse all
            </button>
          </>
        )}
        <span className="muted small toolbar-note">
          {plural(liveCount("goal"), "live goal")} · {plural(liveCount("goal", true), "direction")} · {plural(liveCount("issue"), "live issue")}
        </span>
      </div>
      {!filtering && <Milestones model={model} />}
      {/* Always rendered with a fixed height, so hovering never shifts the rows under the pointer. */}
      <p className="dep-legend small" aria-live="polite">
        {focusItem && (prerequisites.size > 0 || dependents.size > 0) ? (
          <>
            <span className="rel-swatch pre" /> {prerequisites.size} needed first by <em className="dep-focus">{focusItem.title}</em>
            <span className="rel-swatch post" /> {dependents.size} waiting on it
          </>
        ) : (
          <span className="muted">Hover or select an item to highlight its dependencies.</span>
        )}
      </p>
      {!items.length ? (
        <Empty>
          No goals or issues yet. Create one with <code>mdpt new goal</code> or <code>mdpt new task</code>.
        </Empty>
      ) : visible?.count === 0 ? (
        <Empty>Nothing matches the filters.</Empty>
      ) : (
        <ul className="tree root">
          {renderList(rootGroups, 0, "__roots")}
          {loose.length > 0 && (!visible || loose.some((i) => visible.set.has(i.id))) && (
            <li>
              <div className="node-row node-group" style={{ paddingLeft: 8 }}>
                <button type="button" className="caret" onClick={() => toggle("__loose")} aria-expanded={expanded.has("__loose") || Boolean(visible)}>
                  {expanded.has("__loose") || visible ? "▾" : "▸"}
                </button>
                <span className="node-main static">
                  <span className="node-title">Issues without a goal</span>
                  <span className="muted small">{loose.filter(isLive).length} live</span>
                </span>
              </div>
              {(expanded.has("__loose") || visible) && <ul className="tree">{renderList(loose, 1, "__loose")}</ul>}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
