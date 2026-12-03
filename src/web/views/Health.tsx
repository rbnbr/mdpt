// Findings, sessions and the board.
import { useState } from "react";
import { ago, fmtDay, uniqueSorted, type Model } from "../model.ts";
import { Card, Empty, ItemLink, LevelIcon, More } from "../ui.tsx";

const LEVELS = ["error", "warn", "info"] as const;

export function Health({ model }: { model: Model }) {
  const [levels, setLevels] = useState<Set<string>>(new Set(["error", "warn"]));
  const [code, setCode] = useState("");
  const findings = model.findings;
  const codes = uniqueSorted(findings.map((f) => f.code));
  const shown = findings.filter((f) => levels.has(f.level) && (!code || f.code === code));
  const sessions = [...model.snap.sessions].sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || b.updated.localeCompare(a.updated));
  const toggle = (level: string) =>
    setLevels((current) => {
      const next = new Set(current);
      if (next.has(level)) next.delete(level);
      else next.add(level);
      return next;
    });

  return (
    <div className="health">
      <Card
        title="Findings"
        count={shown.length}
        id="findings"
        actions={
          <div className="inline-controls">
            {LEVELS.map((level) => (
              <button
                key={level}
                type="button"
                className={`chip-toggle${levels.has(level) ? " on" : ""}`}
                aria-pressed={levels.has(level)}
                onClick={() => toggle(level)}
              >
                <LevelIcon level={level} /> {level} <span className="count">{findings.filter((f) => f.level === level).length}</span>
              </button>
            ))}
            <select value={code} onChange={(e) => setCode(e.target.value)} aria-label="Finding code">
              <option value="">all codes</option>
              {codes.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
        }
      >
        {shown.length === 0 ? (
          <Empty>No findings at the selected levels.</Empty>
        ) : (
          <div className="table-scroll">
            <table className="table" aria-label="Findings">
              <thead>
                <tr>
                  <th>level</th>
                  <th>code</th>
                  <th>item or file</th>
                  <th>message</th>
                </tr>
              </thead>
              <tbody>
                <More
                  key={`${[...levels].join()}${code}`}
                  items={shown}
                  limit={60}
                  row
                  render={(f, i) => (
                    <tr key={i}>
                      <td className="nowrap">
                        <LevelIcon level={f.level} /> {f.level}
                      </td>
                      <td>
                        <code>{f.code}</code>
                      </td>
                      <td>{f.item ? <ItemLink id={f.item} /> : f.file ? <code>{f.file}</code> : "—"}</td>
                      <td className="muted">{f.message}</td>
                    </tr>
                  )}
                />
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="columns two">
        <Card title="Sessions" count={sessions.length} id="sessions">
          {sessions.length === 0 ? (
            <Empty>No sessions recorded.</Empty>
          ) : (
            <ul className="plain sessions">
              {sessions.map((s) => {
                const open = s.queue.filter((q) => q.state === "open");
                const working = model.snap.items.filter((i) => i.session === s.name && i.status === "active");
                return (
                  <li key={s.name} className={`session ${s.status}`}>
                    <div className="session-head">
                      <strong>{s.name}</strong>
                      <span className={`badge ${s.status === "active" ? "badge-active" : ""}`}>{s.status}</span>
                      <span className="muted small">updated {ago(s.updated, model.now)}</span>
                      {s.worktree && <code className="small">{s.worktree}</code>}
                    </div>
                    {s.mission && <p className="small">{s.mission}</p>}
                    {s.next && <p className="next small">Next: {s.next}</p>}
                    <p className="small muted">
                      queue: {open.length} open · {s.queue.filter((q) => q.state === "done").length} done ·{" "}
                      {s.queue.filter((q) => q.state === "dropped").length} dropped · {working.length} active items
                    </p>
                    {open.length > 0 && (
                      <ul className="plain queue small">
                        {open.map((q) => (
                          <li key={q.n}>
                            <span className="type-tag">{q.kind}</span> {q.text} <span className="muted">· {q.time}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <Card title="Board (last 7 days)" count={model.snap.board.length} id="board">
          {model.snap.board.length === 0 ? (
            <Empty>No posts.</Empty>
          ) : (
            <ul className="plain board">
              {[...model.snap.board].reverse().map((p, i) => (
                <li key={i}>
                  <div className="small muted">
                    {fmtDay(p.t)} · <strong>{p.from}</strong>
                    {p.topic && <span className="tag">{p.topic}</span>}
                  </div>
                  <div>{p.text}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
