// The item card: what came out of it first, then what the next status change still requires, the
// item's sections in template order, its relations in both directions, decisions, KPI effect and code.
import { useEffect, useRef, type ReactNode } from "react";
import { Markdown } from "./markdown.tsx";
import { byUrgency, criteriaCount, fmtDay, fmtTime, fmtValue, isLive, isMilestone, isWork, RESULT_SECTIONS, sectionOf, tone, type ItemView } from "./model.ts";
import { BlockedBadge, Delta, ItemLink, LevelIcon, Progress, StatusChip, StatusIcon, TypeTag, useNav } from "./ui.tsx";

const CRITERIA_SECTIONS = ["acceptance", "exit-criteria"];
/** Dated sections written by mdpt; folded, because they grow with every step. */
const JOURNAL_SECTIONS = ["log", "reviews"];
const VERB_WORDS: Record<string, string> = { start: "to start", close: "to close" };
const CHECKBOX = /^\s*[-*]\s+\[[ xX]\]\s/;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Links({ ids }: { ids: string[] }) {
  const { model } = useNav();
  return (
    <ul className="plain">
      {ids.map((id) =>
        model.byId.has(id) ? (
          <li key={id}>
            <ItemLink id={id} />
          </li>
        ) : (
          <li key={id} className="muted">
            {id}
          </li>
        ),
      )}
    </ul>
  );
}

export function ItemCard({ item, onClose }: { item: ItemView; onClose: () => void }) {
  const { model } = useNav();
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus();
    panel.current?.scrollTo?.({ top: 0 });
  }, [item.id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  const chain = model.ancestors(item);
  const children = [...(model.children.get(item.id) ?? [])].sort(byUrgency);
  const criteria = criteriaCount(item);
  const criteriaKey = CRITERIA_SECTIONS.find((key) => sectionOf(item, key) !== undefined);
  // A finished item leads with what came out of it; a parked idea with why it is parked.
  const lead = isLive(item) && item.status !== "parked" ? undefined : RESULT_SECTIONS.map((key) => item.sections.find((s) => s.key === key)).find(Boolean);
  const why = lead?.key === "answer" ? sectionOf(item, "why") : undefined;
  const waiting = item.lifecycle === "question" && item.status === "proposed";
  const question = waiting ? sectionOf(item, "question") : undefined;
  const options = waiting ? sectionOf(item, "options") : undefined;
  const recommendation = waiting ? sectionOf(item, "recommendation") : undefined;
  const shown = new Set([lead?.key, why && "why", question && "question", options && "options", recommendation && "recommendation"]);
  const sections = item.sections.filter((s) => !shown.has(s.key));
  const authored = sections.filter((s) => !JOURNAL_SECTIONS.includes(s.key));
  const journal = sections.filter((s) => JOURNAL_SECTIONS.includes(s.key));
  const milestone = isMilestone(item);
  const resolvedDeps = milestone ? item.depends : item.depends.filter((d) => !item.blockedBy.includes(d));
  const neededBy = item.relations.neededBy ?? [];
  const viaParent = item.milestones.filter((m) => !neededBy.includes(m));
  const relations: [string, string[]][] = (
    [
      ["Parent", item.parent ? [item.parent] : []],
      ["Blocked by", milestone ? [] : item.blockedBy],
      [milestone ? "Depends on" : "Depends on (resolved)", resolvedDeps],
      ["Needed by", neededBy],
      ["Milestone (via parent)", viaParent],
      ["Related", item.relations.related ?? []],
      ["Supersedes", item.supersedes],
      ["Superseded by", item.relations.supersededBy ?? []],
      ["Successor", item.successor ? [item.successor] : []],
      ["Predecessor", item.relations.predecessors ?? []],
    ] as [string, string[]][]
  ).filter(([, ids]) => ids.length > 0);
  const metric = (id: string) => model.metrics.get(id);

  return (
    <aside className="drawer" ref={panel} tabIndex={-1} aria-label={`Item ${item.id}`}>
      <div className="drawer-head">
        <div className="drawer-meta">
          <StatusChip item={item} />
          <TypeTag item={item} />
          {item.priority && <span className={`badge prio-${item.priority}`}>{item.priority}</span>}
          {item.legacy && <span className="badge">#{item.legacy}</span>}
          <code className="muted">{item.id}</code>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close item card">
          ×
        </button>
      </div>
      {chain.length > 0 && (
        <nav className="breadcrumbs" aria-label="Parents">
          {chain.map((p) => (
            <span key={p.id}>
              <ItemLink item={p} />
              <span className="sep" aria-hidden="true">
                ›
              </span>
            </span>
          ))}
        </nav>
      )}
      <h2 className="drawer-title">{item.title}</h2>

      {lead && (
        <section className={`outcome outcome-${tone(item)}`} aria-label={lead.heading}>
          <div className="outcome-label">
            <StatusIcon tone={tone(item)} /> {lead.heading}
            {item.closed && <span className="muted"> · {fmtTime(item.closed, true, model.zone)}</span>}
            {item.verified && <span className={`badge verified-${item.verified}`}>verified: {item.verified}</span>}
          </div>
          <Markdown text={lead.content} linker={model.linker} />
          {why && (
            <div className="why">
              <strong>Why</strong>
              <Markdown text={why} linker={model.linker} />
            </div>
          )}
        </section>
      )}
      {question && (
        <section className="outcome outcome-proposed" aria-label="Open question">
          <div className="outcome-label">
            <StatusIcon tone="proposed" /> Waiting on the owner
          </div>
          <Markdown text={question} linker={model.linker} />
          {options && <Markdown text={options} linker={model.linker} />}
          {recommendation && (
            <div className="why">
              <strong>Recommendation</strong>
              <Markdown text={recommendation} linker={model.linker} />
            </div>
          )}
        </section>
      )}
      {item.required.length > 0 && (
        <section className="outcome required" aria-label="Still required">
          <div className="outcome-label">
            <LevelIcon level="warn" /> Still required
          </div>
          <ul className="plain">
            {item.required.map((r) => (
              <li key={r.key}>
                <strong>{r.heading}</strong> {r.problem} <span className="muted">· needed {VERB_WORDS[r.verb] ?? `to ${r.verb}`}</span>
                <div className="small muted">{r.description}</div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {authored.map((s) =>
        s.key === criteriaKey ? (
          <section key={s.key} className="drawer-section" aria-label={s.heading}>
            <h3>
              {s.heading} {criteria && <Progress done={criteria.met} total={criteria.total} wide />}
            </h3>
            <ul className="checklist">
              {item.acceptance.map((a, i) =>
                a.struck ? (
                  <li key={i} className="struck">
                    <StatusIcon tone="dropped" title="struck" /> <s>{a.text}</s>
                    <span className="muted small"> struck{a.reason ? `: ${a.reason}` : ""}</span>
                  </li>
                ) : (
                  <li key={i} className={a.done ? "done" : ""}>
                    <StatusIcon tone={a.done ? "done" : "open"} title={a.done ? "met" : "open"} /> {a.text}
                  </li>
                ),
              )}
            </ul>
            {s.content.split("\n").some((line) => line.trim() && !CHECKBOX.test(line)) && (
              <Markdown
                text={s.content
                  .split("\n")
                  .filter((line) => !CHECKBOX.test(line))
                  .join("\n")}
                linker={model.linker}
              />
            )}
          </section>
        ) : (
          <section key={s.key || "text"} className="drawer-section" aria-label={s.heading || "Text"}>
            {s.heading && <h3>{s.heading}</h3>}
            <Markdown text={s.content} linker={model.linker} />
          </section>
        ),
      )}

      {item.decisions.length > 0 && (
        <section className="drawer-section" aria-label="Decisions">
          <h3>Decisions ({item.decisions.length})</h3>
          <ul className="plain decisions">
            {item.decisions.map((d) => (
              <li key={d.id}>
                <ItemLink id={d.id} />
                <Markdown text={d.answer || "(no answer recorded)"} linker={model.linker} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {children.length > 0 && (
        <section className="drawer-section" aria-label="Children">
          <h3>
            Children ({children.length}) {item.progress?.source === "children" && <Progress done={item.progress.done} total={item.progress.total} wide />}
          </h3>
          <ul className="plain">
            {children.map((c) => (
              <li key={c.id} className="row-line">
                <ItemLink item={c} />
                {c.progress && isWork(c) && <Progress done={c.progress.done} total={c.progress.total} />}
                <BlockedBadge item={c} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {relations.length > 0 && (
        <section className="drawer-section" aria-label="Relations">
          <h3>Relations</h3>
          <dl className="kvs">
            {relations.map(([label, ids]) => (
              <Row key={label} label={label}>
                <Links ids={ids} />
              </Row>
            ))}
          </dl>
        </section>
      )}

      {journal.map((s) => (
        <section key={s.key} className="drawer-section" aria-label={s.heading}>
          <details className="fold journal">
            <summary>
              {s.heading} ({s.content.split("\n").filter((line) => line.trim()).length})
            </summary>
            <Markdown text={s.content} linker={model.linker} />
          </details>
        </section>
      ))}

      {item.deltas.length > 0 && (
        <section className="drawer-section">
          <h3>KPI effect</h3>
          <div className="table-scroll">
            <table className="table compact">
              <thead>
                <tr>
                  <th>metric</th>
                  <th>subject · case</th>
                  <th className="num">before</th>
                  <th className="num">after</th>
                  <th>change</th>
                </tr>
              </thead>
              <tbody>
                {item.deltas.map((d, i) => {
                  const m = metric(d.metric);
                  return (
                    <tr key={i}>
                      <td>{m?.name ?? d.metric}</td>
                      <td className="muted">{[d.subject, d.case].filter(Boolean).join(" · ") || "—"}</td>
                      <td className="num">{fmtValue(d.baseline, m?.unit)}</td>
                      <td className="num">{fmtValue(d.latest, m?.unit)}</td>
                      <td>
                        {d.baseline !== undefined && d.baseline !== null && d.latest !== null ? (
                          <Delta change={d.latest - d.baseline} better={m?.better ?? "none"} unit={m?.unit} />
                        ) : (
                          <span className="muted">no baseline</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {(item.commits.length > 0 || item.files.length > 0) && (
        <section className="drawer-section">
          <h3>Code</h3>
          <ul className="plain commits">
            {item.commits.map((c) => (
              <li key={c.hash}>
                <code>{c.hash.slice(0, 7)}</code> <span className="muted">{fmtDay(c.date)}</span> {c.subject}
              </li>
            ))}
          </ul>
          {item.files.length > 0 && (
            <p className="files">
              {item.files.map((f) => (
                <code key={f}>{f}</code>
              ))}
            </p>
          )}
        </section>
      )}

      <section className="drawer-section">
        <dl className="kvs">
          <Row label="Dates">
            created {fmtTime(item.created, true, model.zone)}
            {item.started && ` · started ${fmtTime(item.started, false, model.zone)}`}
            {item.closed && ` · closed ${fmtTime(item.closed, false, model.zone)}`}
            {` · updated ${fmtTime(item.updated, false, model.zone)}`}
            {item.reviewed && ` · reviewed ${fmtTime(item.reviewed, false, model.zone)}`}
          </Row>
          {item.session && <Row label="Session">{item.session}</Row>}
          {item.tags.length > 0 && (
            <Row label="Tags">
              {item.tags.map((t) => (
                <span key={t} className="tag">
                  {t}
                </span>
              ))}
            </Row>
          )}
          {item.metrics.length > 0 && <Row label="KPIs">{item.metrics.map((m) => metric(m)?.name ?? m).join(", ")}</Row>}
          {item.refs.length > 0 && sectionOf(item, "relevant-files") === undefined && (
            <Row label="Refs">
              {item.refs.map((r) => (
                <code key={r} className="ref-code">
                  {r}
                </code>
              ))}
            </Row>
          )}
          <Row label="File">
            <code>{item.file}</code>
          </Row>
          {item.source && (
            <Row label="Source">
              <code>{item.source}</code>
            </Row>
          )}
        </dl>
      </section>
    </aside>
  );
}
