// Knowledge: open and answered questions, rules (in force and supersede chains), notes and
// ideas by disposition, filtered by text, kind and tag.
import { useState, type ReactNode } from "react";
import { ago, firstLine, fmtDay, fmtTime, matchesText, plural, sectionOf, uniqueSorted, type ItemView, type Model } from "../model.ts";
import { inline } from "../markdown.tsx";
import { Card, Empty, ItemLink, More, StatusIcon } from "../ui.tsx";

const IDEA_ORDER = ["new", "adopted", "tried", "parked", "declined"];

function chainOf(model: Model, item: ItemView): ItemView[] {
  const chain: ItemView[] = [item];
  const seen = new Set([item.id]);
  let current: ItemView | undefined = item;
  while (current) {
    const previous: ItemView | undefined = current.supersedes.map((id) => model.byId.get(id)).find((p): p is ItemView => Boolean(p) && !seen.has(p!.id));
    if (!previous) break;
    chain.unshift(previous);
    seen.add(previous.id);
    current = previous;
  }
  return chain;
}

function Tags({ item }: { item: ItemView }) {
  return (
    <>
      {item.tags.map((t) => (
        <span key={t} className="tag">
          {t}
        </span>
      ))}
    </>
  );
}

/** One knowledge item: its link and tags, then a muted line of detail. */
function Entry({ item, children }: { item: ItemView; children?: ReactNode }) {
  return (
    <li>
      <ItemLink item={item} />
      <Tags item={item} />
      {children && <div className="small muted clamp">{children}</div>}
    </li>
  );
}

function Folded({ label, tone, items }: { label: string; tone?: "dropped" | "superseded"; items: ItemView[] }) {
  if (!items.length) return null;
  return (
    <details className="fold">
      <summary>
        {tone && <StatusIcon tone={tone} />} {items.length} {label}
      </summary>
      <ul className="plain knowledge-list">
        {items.map((i) => (
          <Entry key={i.id} item={i} />
        ))}
      </ul>
    </details>
  );
}

export function Knowledge({ model }: { model: Model }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [tag, setTag] = useState("");
  const all = model.snap.items.filter((i) => i.type === "note");
  const kinds = uniqueSorted(all.map((i) => i.kind));
  const tags = uniqueSorted(all.flatMap((i) => i.tags));
  const items = all.filter((i) => (!kind || i.kind === kind) && (!tag || i.tags.includes(tag)) && matchesText(i, query.trim()));
  const of = (lifecycle: string) => items.filter((i) => i.lifecycle === lifecycle);
  const line = (item: ItemView, ...keys: string[]) => {
    const text = firstLine(sectionOf(item, ...keys));
    return text ? inline(text, model.linker, item.id, true) : undefined;
  };

  const questions = of("question");
  const open = questions.filter((q) => q.status === "proposed").sort((a, b) => a.created.localeCompare(b.created));
  const answered = questions.filter((q) => q.status === "answered").sort((a, b) => (b.closed ?? "").localeCompare(a.closed ?? ""));
  const rules = of("rule");
  const inForce = rules.filter((r) => r.status === "active").sort((a, b) => b.created.localeCompare(a.created));
  const chains = inForce.filter((r) => r.supersedes.length).map((r) => chainOf(model, r));
  const superseded = rules.filter((r) => r.status !== "active" && !chains.some((c) => c.includes(r)));
  const notes = of("note");
  const current = notes.filter((n) => n.status !== "outdated").sort((a, b) => b.created.localeCompare(a.created));
  const ideas = of("idea");
  const statuses = [...new Set([...IDEA_ORDER, ...ideas.map((i) => i.status)])].filter((s) => ideas.some((i) => i.status === s));
  const filtering = Boolean(kind || tag || query.trim());
  /** With a filter, a card without matches is left out. */
  const show = (list: ItemView[]) => !filtering || list.length > 0;

  return (
    <div className="knowledge">
      <div className="toolbar" role="search">
        <input type="search" placeholder="Search knowledge" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search knowledge" />
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind">
          <option value="">all kinds</option>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {k}s
            </option>
          ))}
        </select>
        {tags.length > 0 && (
          <select value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Tag">
            <option value="">any tag</option>
            {tags.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        )}
        {filtering && (
          <button
            type="button"
            className="button"
            onClick={() => {
              setQuery("");
              setKind("");
              setTag("");
            }}
          >
            Clear ({plural(items.length, "match", "matches")})
          </button>
        )}
        <span className="muted small toolbar-note">
          {plural(open.length, "open question")} · {plural(inForce.length, "rule")} in force · {plural(current.length, "note")} · {plural(ideas.length, "idea")}
        </span>
      </div>
      {filtering && items.length === 0 && <Empty>Nothing matches the filter.</Empty>}
      <div className="columns two">
        {show(questions) && (
          <Card title="Questions" count={questions.length} id="questions">
            <h3 className="group-title">
              <StatusIcon tone="proposed" /> Open: waiting on the owner <span className="count">{open.length}</span>
            </h3>
            {open.length === 0 ? (
              <Empty>No open questions.</Empty>
            ) : (
              <ul className="plain knowledge-list">
                {open.map((q) => (
                  <Entry key={q.id} item={q}>
                    {line(q, "recommendation") && <>Recommended: {line(q, "recommendation")} · </>}
                    asked {ago(q.created, model.now)}
                    {q.parent && model.byId.has(q.parent) && <> · about {model.byId.get(q.parent)!.title}</>}
                  </Entry>
                ))}
              </ul>
            )}
            {answered.length > 0 && (
              <>
                <h3 className="group-title">
                  <StatusIcon tone="done" /> Answered <span className="count">{answered.length}</span>
                </h3>
                <ul className="plain knowledge-list">
                  <More
                    items={answered}
                    limit={8}
                    render={(q) => (
                      <Entry key={q.id} item={q}>
                        {line(q, "answer") ?? "(no answer recorded)"}
                      </Entry>
                    )}
                  />
                </ul>
              </>
            )}
            <Folded label="rejected" tone="dropped" items={questions.filter((q) => q.status === "rejected")} />
          </Card>
        )}

        {show(rules) && (
          <Card title="Rules" count={rules.length} id="rules">
            <h3 className="group-title">
              <StatusIcon tone="current" /> In force <span className="count">{inForce.length}</span>
            </h3>
            {inForce.length === 0 ? (
              <Empty>No rules in force.</Empty>
            ) : (
              <ul className="plain knowledge-list">
                <More
                  items={inForce}
                  limit={12}
                  render={(r) => (
                    <Entry key={r.id} item={r}>
                      {line(r, "why") && <>{line(r, "why")} · </>}
                      {fmtTime(r.created, true, model.zone)}
                    </Entry>
                  )}
                />
              </ul>
            )}
            {chains.length > 0 && (
              <>
                <h3 className="group-title">
                  <StatusIcon tone="superseded" /> Supersede chains
                </h3>
                <ul className="plain">
                  {chains.map((chain) => (
                    <li key={chain.at(-1)!.id} className="chain">
                      <ol className="chain-steps">
                        {chain.map((r, i) => (
                          <li key={r.id} style={{ paddingLeft: i * 14 }}>
                            {i > 0 && (
                              <span className="chain-arrow" aria-label="superseded by">
                                ↳
                              </span>
                            )}
                            <ItemLink item={r} />
                            <span className="muted small"> {fmtDay(r.created, false, model.zone)}</span>
                          </li>
                        ))}
                      </ol>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <Folded label="superseded" tone="superseded" items={superseded} />
          </Card>
        )}

        {show(notes) && (
          <Card title="Notes" count={notes.length} id="notes">
            {current.length === 0 && <Empty>No current notes.</Empty>}
            <ul className="plain knowledge-list">
              <More
                items={current}
                limit={12}
                render={(n) => (
                  <Entry key={n.id} item={n}>
                    {n.summary && n.summary !== n.title ? inline(n.summary, model.linker, n.id, true) : undefined}
                  </Entry>
                )}
              />
            </ul>
            <Folded label="outdated" tone="superseded" items={notes.filter((n) => n.status === "outdated")} />
          </Card>
        )}

        {show(ideas) && (
          <Card title="Ideas" count={ideas.length} id="ideas">
            {ideas.length === 0 && <Empty>No ideas.</Empty>}
            {statuses.map((status) => {
              const group = ideas.filter((i) => i.status === status);
              return (
                <div key={status}>
                  <h3 className="group-title">
                    {status} <span className="count">{group.length}</span>
                  </h3>
                  <ul className="plain knowledge-list">
                    <More
                      items={group}
                      limit={6}
                      render={(idea) => (
                        <Entry key={idea.id} item={idea}>
                          {line(idea, "disposition") ?? `new ${ago(idea.created, model.now)}`}
                        </Entry>
                      )}
                    />
                  </ul>
                </div>
              );
            })}
          </Card>
        )}
      </div>
    </div>
  );
}
