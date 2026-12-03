// All projects side by side: counts and headline KPI values.
import { ago, fmtValue, type PortfolioEntry } from "../model.ts";
import { LevelIcon, StatusIcon } from "../ui.tsx";

export function Portfolio({ projects, now, onOpen }: { projects: PortfolioEntry[]; now: Date; onOpen: (key: string) => void }) {
  return (
    <div className="portfolio">
      <h1 className="page-title">Portfolio</h1>
      <div className="portfolio-grid">
        {projects.map((p) => (
          <article key={p.key} className="project-card">
            <h2>
              <button type="button" className="link project-link" onClick={() => onOpen(p.key)}>
                {p.name}
              </button>
              <span className="muted small"> {p.key}</span>
            </h2>
            {p.mission && <p className="mission clamp">{p.mission}</p>}
            <ul className="counts" aria-label="Counts">
              <li>
                <StatusIcon tone="active" /> <strong>{p.counts.active}</strong> active
              </li>
              <li>
                <StatusIcon tone="open" /> <strong>{p.counts.open}</strong> open
              </li>
              <li>
                <StatusIcon tone="blocked" /> <strong>{p.counts.blocked}</strong> blocked
              </li>
              <li>
                <StatusIcon tone="paused" /> <strong>{p.counts.paused}</strong> paused
              </li>
              <li>
                <StatusIcon tone="proposed" /> <strong>{p.counts.waiting}</strong> waiting
              </li>
              <li>
                <LevelIcon level={p.counts.attention ? "warn" : "info"} /> <strong>{p.counts.attention}</strong> attention
              </li>
              <li>
                <StatusIcon tone="done" /> <strong>{p.counts.done}</strong> done
              </li>
            </ul>
            {p.headline.length > 0 && (
              <table className="table compact">
                <thead>
                  <tr>
                    <th>KPI</th>
                    <th className="num">best</th>
                    <th className="num">latest</th>
                    <th className="num">target</th>
                  </tr>
                </thead>
                <tbody>
                  {p.headline.map((h) => (
                    <tr key={h.id}>
                      <td>
                        {h.name} <span className="muted small">{h.better === "lower" ? "↓" : h.better === "higher" ? "↑" : ""}</span>
                      </td>
                      <td className="num">{fmtValue(h.best, h.unit)}</td>
                      <td className="num">{fmtValue(h.latest, h.unit)}</td>
                      <td className="num">{fmtValue(h.target, h.unit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="muted small">updated {ago(p.updated, now)}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
