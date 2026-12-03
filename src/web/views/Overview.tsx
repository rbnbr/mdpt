// The one-glance overview: counts, headline KPIs, what is happening now, what waits on the
// owner, what needs attention, what was just finished and how the directions are doing.
import { Sparkline } from "../charts.tsx";
import { inline } from "../markdown.tsx";
import {
  ago,
  byUrgency,
  fmtTime,
  fmtValue,
  headlineStats,
  isDirection,
  isLive,
  isWork,
  recentlyClosed,
  reviews,
  tone,
  type Finding,
  type ItemView,
  type Metric,
  type Model,
} from "../model.ts";
import { BlockedBadge, Card, Delta, Empty, ItemLink, LevelIcon, More, Progress, StatusIcon, useNav } from "../ui.tsx";

function headlineMetrics(model: Model): Metric[] {
  const withData = model.snap.metrics.filter((m) => model.snap.observations.some((o) => o.metric === m.id && typeof o.value === "number"));
  const headline = withData.filter((m) => m.headline);
  return (headline.length ? headline : withData).slice(0, 4);
}

function KpiCard({ metric, model }: { metric: Metric; model: Model }) {
  const { go } = useNav();
  const stats = headlineStats(metric, model.snap.observations, model.now);
  const latest = stats.latest;
  const reached =
    metric.target !== undefined &&
    stats.best !== undefined &&
    (metric.better === "lower" ? stats.best <= metric.target : metric.better === "higher" ? stats.best >= metric.target : false);
  const gap = metric.target !== undefined && stats.best !== undefined ? Math.abs(stats.best - metric.target) : undefined;
  return (
    <article className="kpi-card" onClick={() => go("kpis", { m: metric.id })}>
      <div className="kpi-head">
        <button type="button" className="kpi-name link" onClick={() => go("kpis", { m: metric.id })}>
          {metric.name}
        </button>
        <span className="muted small">
          {[metric.group, metric.better === "none" ? "" : metric.better === "lower" ? "lower is better ↓" : "higher is better ↑"].filter(Boolean).join(" · ")}
        </span>
      </div>
      <div className="kpi-body">
        <div>
          <div className="kpi-value">{fmtValue(stats.best ?? latest?.value, metric.unit)}</div>
          <div className="muted small">
            best{stats.bestRow?.subject ? ` · ${stats.bestRow.subject}` : ""}
            {stats.bestRow?.case ? ` · ${stats.bestRow.case}` : ""}
          </div>
        </div>
        <Sparkline values={stats.progress.slice(-30).map((d) => d.value)} target={metric.target} width={104} height={34} label={`${metric.name} best so far`} />
      </div>
      <dl className="kpi-facts">
        <div>
          <dt>target</dt>
          <dd>
            {metric.target === undefined ? (
              "—"
            ) : reached ? (
              <span className="reached">
                {fmtValue(metric.target, metric.unit)} <StatusIcon tone="done" size={10} /> met
              </span>
            ) : (
              <>
                {fmtValue(metric.target, metric.unit)} <span className="muted">({fmtValue(gap, metric.unit === "%" ? "pt" : metric.unit)} to go)</span>
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>latest</dt>
          <dd>
            <span title={latest ? [latest.subject, latest.case].filter(Boolean).join(" · ") : undefined}>{fmtValue(latest?.value, metric.unit)}</span>{" "}
            <span className="muted">{latest ? ago(latest.t, model.now) : ""}</span>
          </dd>
        </div>
        <div>
          <dt>best vs 7d</dt>
          <dd>
            <Delta change={stats.change7} better={metric.better} unit={metric.unit} />
          </dd>
        </div>
        <div>
          <dt>best vs 30d</dt>
          <dd>
            <Delta change={stats.change30} better={metric.better} unit={metric.unit} />
          </dd>
        </div>
      </dl>
    </article>
  );
}

function Tile({
  label,
  value,
  toneName,
  onClick,
  children,
}: {
  label: string;
  value: number;
  toneName?: Parameters<typeof StatusIcon>[0]["tone"];
  onClick?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <button type="button" className={`tile${value === 0 ? " zero" : ""}`} onClick={onClick}>
      <span className="tile-value">
        {toneName && <StatusIcon tone={toneName} size={13} />}
        {value}
      </span>
      <span className="tile-label">{label}</span>
      {children}
    </button>
  );
}

function groupFindings(findings: Finding[]): [string, Finding[]][] {
  const groups = new Map<string, Finding[]>();
  for (const f of findings) groups.set(f.code, [...(groups.get(f.code) ?? []), f]);
  return [...groups].sort((a, b) => (a[1][0]!.level === "error" ? -1 : 0) - (b[1][0]!.level === "error" ? -1 : 0) || b[1].length - a[1].length);
}

export function Overview({ model }: { model: Model }) {
  const { go } = useNav();
  const items = model.snap.items;
  const work = items.filter(isWork);
  const activeIssues = work.filter((i) => i.type === "issue" && i.status === "active").sort(byUrgency);
  const activeGoals = work.filter((i) => i.type === "goal" && i.status === "active").sort(byUrgency);
  const blocked = work.filter((i) => tone(i) === "blocked" || (i.status === "active" && i.blockedBy.length));
  const waiting = [
    ...items.filter((i) => i.lifecycle === "question" && i.status === "proposed"),
    ...items.filter((i) => i.lifecycle === "idea" && i.status === "new"),
  ];
  const attention = model.findings.filter((f) => f.level !== "info");
  const closed = recentlyClosed(model, 14);
  const directions = items.filter((i) => isDirection(i) && isLive(i));
  const metrics = headlineMetrics(model);
  const sessions = new Map(model.snap.sessions.map((s) => [s.name, s]));
  const bySession = new Map<string, ItemView[]>();
  for (const item of activeIssues) {
    const key = item.session ?? "";
    bySession.set(key, [...(bySession.get(key) ?? []), item]);
  }
  const sessionOrder = [...bySession.keys()].sort(
    (a, b) => (sessions.get(b)?.status === "active" ? 1 : 0) - (sessions.get(a)?.status === "active" ? 1 : 0) || a.localeCompare(b),
  );
  const openSeries = model.snap.history.slice(-42).map((p) => p.open);
  const reviewDue = new Set(model.findings.filter((f) => f.code === "review-due").map((f) => f.item));

  return (
    <div className="overview">
      <section className="hero">
        <div className="hero-text">
          <h1>{model.snap.project.name}</h1>
          {model.snap.project.mission && <p className="mission">{model.snap.project.mission}</p>}
          <p className="muted small">
            {model.snap.head?.branch && (
              <>
                <code>{model.snap.head.branch}</code>
                {model.snap.head.commit && (
                  <>
                    {" "}
                    @ <code>{model.snap.head.commit}</code>
                  </>
                )}{" "}
                ·{" "}
              </>
            )}
            {items.length} items · {model.snap.observations.length} measurements · snapshot {fmtTime(model.snap.generatedAt, true, model.zone)}
          </p>
        </div>
        <div className="tiles" role="list">
          <Tile label="active" value={activeIssues.length} toneName="active" onClick={() => go("roadmap")} />
          <Tile label="blocked" value={blocked.length} toneName="blocked" onClick={() => go("roadmap")} />
          <Tile label="open" value={work.filter((i) => i.status === "open").length} toneName="open" onClick={() => go("roadmap")}>
            <Sparkline values={openSeries} width={64} height={18} label="open items, last six weeks" />
          </Tile>
          <Tile label="paused" value={work.filter((i) => i.status === "paused").length} toneName="paused" onClick={() => go("roadmap")} />
          <Tile label="waiting on you" value={waiting.length} toneName="proposed" onClick={() => go("knowledge")} />
          <Tile label="attention" value={attention.length} onClick={() => go("health")}>
            {attention.length > 0 && <LevelIcon level={attention.some((f) => f.level === "error") ? "error" : "warn"} />}
          </Tile>
          <Tile label="done in 14 d" value={closed.filter((i) => i.status === "done").length} toneName="done" onClick={() => go("timeline")} />
        </div>
      </section>

      {metrics.length > 0 && (
        <section className="kpi-row" aria-label="Headline KPIs">
          {metrics.map((m) => (
            <KpiCard key={m.id} metric={m} model={model} />
          ))}
        </section>
      )}

      <div className="columns">
        <Card title="Now" count={activeIssues.length} id="now">
          {activeGoals.length > 0 && (
            <ul className="goal-strip">
              {activeGoals.map((g) => (
                <li key={g.id}>
                  <ItemLink item={g} />
                  {g.progress && <Progress done={g.progress.done} total={g.progress.total} />}
                </li>
              ))}
            </ul>
          )}
          {activeIssues.length === 0 && <Empty>Nothing is active.</Empty>}
          {sessionOrder.map((name) => {
            const session = sessions.get(name);
            return (
              <div key={name || "none"} className="session-group">
                <h3 className="group-title">
                  <span className="nowrap">{name ? name : "no session"}</span>
                  {session?.status === "ended" && <span className="muted"> (ended)</span>}
                  {session?.mission && <span className="muted small"> · {session.mission}</span>}
                </h3>
                <ul className="plain">
                  {bySession.get(name)!.map((item) => (
                    <li key={item.id} className="row-line">
                      <ItemLink item={item} />
                      {item.progress && <Progress done={item.progress.done} total={item.progress.total} />}
                      <BlockedBadge item={item} />
                      <span className="muted small nowrap">{item.started ? `since ${ago(item.started, model.now).replace(" ago", "")}` : ""}</span>
                    </li>
                  ))}
                </ul>
                {session?.next && <p className="next small">Next: {session.next}</p>}
              </div>
            );
          })}
        </Card>

        <div className="stack">
          <Card title="Waiting on you" count={waiting.length} id="waiting">
            {waiting.length === 0 ? (
              <Empty>No open questions or undecided ideas.</Empty>
            ) : (
              <ul className="plain">
                <More
                  items={waiting}
                  limit={6}
                  render={(item) => (
                    <li key={item.id} className="row-line">
                      <ItemLink item={item} />
                      <span className="muted small nowrap">
                        {item.kind} · {ago(item.created, model.now)}
                      </span>
                    </li>
                  )}
                />
              </ul>
            )}
          </Card>
          <Card
            title="Attention"
            count={attention.length}
            id="attention"
            actions={
              <button type="button" className="link" onClick={() => go("health")}>
                all findings
              </button>
            }
          >
            {attention.length === 0 ? (
              <Empty>No warnings.</Empty>
            ) : (
              groupFindings(attention).map(([code, group]) => (
                <div key={code} className="finding-group">
                  <h3 className="group-title">
                    <LevelIcon level={group[0]!.level} /> {code} <span className="count">{group.length}</span>
                  </h3>
                  <ul className="plain">
                    <More
                      items={group}
                      limit={3}
                      render={(f, i) => (
                        <li key={i} className="row-line">
                          {f.item ? <ItemLink id={f.item} /> : <span>{f.file ?? ""}</span>}
                          <span className="muted small">{f.message.split(":")[0]}</span>
                        </li>
                      )}
                    />
                  </ul>
                </div>
              ))
            )}
          </Card>
        </div>

        <div className="stack">
          <Card title="Recently completed" count={closed.length} id="recent">
            {closed.length === 0 ? (
              <Empty>Nothing closed in the last 14 days.</Empty>
            ) : (
              <ul className="plain outcomes">
                <More
                  items={closed}
                  limit={6}
                  render={(item) => (
                    <li key={item.id}>
                      <ItemLink item={item}>
                        <span className="outcome-line" title={item.summary}>
                          {inline(item.summary ?? item.title, undefined, item.id, true)}
                        </span>
                      </ItemLink>
                      <div className="muted small outcome-of">
                        {item.title} · {ago(item.closed, model.now)}
                      </div>
                    </li>
                  )}
                />
              </ul>
            )}
          </Card>
          {directions.length > 0 && (
            <Card title="Directions" count={directions.length} id="directions">
              <ul className="plain">
                {directions.map((d) => {
                  const last = reviews(d).at(-1);
                  const live = (model.children.get(d.id) ?? []).filter((c) => isWork(c) && isLive(c)).length;
                  return (
                    <li key={d.id} className="direction">
                      <ItemLink item={d} />
                      <div className="small">
                        {last ? (
                          <>
                            <span className={`verdict verdict-${last.verdict}`}>{last.verdict}</span> <span className="muted">{ago(last.date, model.now)}</span>
                            {last.note && <span className="muted"> · {last.note}</span>}
                          </>
                        ) : (
                          <span className="muted">never reviewed</span>
                        )}
                        {reviewDue.has(d.id) && (
                          <span className="badge badge-warn">
                            <LevelIcon level="warn" /> review due
                          </span>
                        )}
                        <span className="muted"> · {live} live</span>
                        {d.reviewEvery && <span className="muted"> · every {d.reviewEvery} d</span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
