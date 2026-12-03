// Shared building blocks: status icons and chips, progress bars, item links, cards.
import { createContext, useContext, useState, type ReactNode } from "react";
import type { View } from "./route.ts";
import { statusLabel, tone, type ItemView, type Model, type Tone } from "./model.ts";

export interface Nav {
  model: Model;
  open: (id: string) => void;
  go: (view: View, extra?: Record<string, string | undefined>) => void;
  selected?: string;
}

export const NavContext = createContext<Nav | undefined>(undefined);

export function useNav(): Nav {
  const nav = useContext(NavContext);
  if (!nav) throw new Error("NavContext missing");
  return nav;
}

/** Shape-coded status glyph: state never relies on colour alone. */
export function StatusIcon({ tone: t, size = 12, title }: { tone: Tone; size?: number; title?: string }) {
  const c = `var(--tone-${t})`;
  const shape = (() => {
    switch (t) {
      case "active":
        return <path d="M3 1.5 L10.5 6 L3 10.5 Z" fill={c} />;
      case "open":
        return <circle cx="6" cy="6" r="4.2" fill="none" stroke={c} strokeWidth="1.6" />;
      case "paused":
      case "parked":
        return (
          <g fill={c}>
            <rect x="2.2" y="1.8" width="2.6" height="8.4" rx="0.8" />
            <rect x="7.2" y="1.8" width="2.6" height="8.4" rx="0.8" />
          </g>
        );
      case "blocked":
        return (
          <g fill="none" stroke={c} strokeWidth="1.7">
            <circle cx="6" cy="6" r="4.3" />
            <path d="M3 9 L9 3" />
          </g>
        );
      case "done":
        return <path d="M1.8 6.4 L4.8 9.2 L10.4 2.8" fill="none" stroke={c} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />;
      case "dropped":
        return <path d="M2.5 2.5 L9.5 9.5 M9.5 2.5 L2.5 9.5" fill="none" stroke={c} strokeWidth="1.8" strokeLinecap="round" />;
      case "proposed":
        return (
          <g>
            <circle cx="6" cy="6" r="5" fill={c} />
            <text x="6" y="8.7" textAnchor="middle" fontSize="8" fontWeight="700" fill="var(--on-fill)">
              ?
            </text>
          </g>
        );
      case "new":
        return <path d="M6 0.8 L7.3 4.7 L11.2 6 L7.3 7.3 L6 11.2 L4.7 7.3 L0.8 6 L4.7 4.7 Z" fill={c} />;
      case "superseded":
        return <path d="M2 4.5 H8.5 M6.5 2 L9 4.5 L6.5 7 M2 8.5 H6" fill="none" stroke={c} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />;
      case "current":
        return <circle cx="6" cy="6" r="3.6" fill={c} />;
    }
  })();
  return (
    <svg className="status-icon" width={size} height={size} viewBox="0 0 12 12" role="img" aria-label={title ?? t}>
      {shape}
    </svg>
  );
}

export function StatusChip({ item }: { item: ItemView }) {
  const t = tone(item);
  return (
    <span className={`chip tone-${t}`}>
      <StatusIcon tone={t} />
      {statusLabel(item)}
    </span>
  );
}

export function TypeTag({ item }: { item: ItemView }) {
  return (
    <span className="type-tag">
      {item.type}
      {item.kind !== item.type ? ` · ${item.kind}` : ""}
    </span>
  );
}

export function Progress({ done, total, wide }: { done: number; total: number; wide?: boolean }) {
  const ratio = total ? done / total : 0;
  return (
    <span className={`progress${wide ? " wide" : ""}`} title={`${done} of ${total} done`}>
      <span className="progress-track" aria-hidden="true">
        <span className="progress-fill" style={{ width: `${Math.round(ratio * 100)}%` }} />
      </span>
      <span className="progress-text">
        {done}/{total}
      </span>
    </span>
  );
}

export function BlockedBadge({ item }: { item: ItemView }) {
  if (!item.blockedBy.length || item.lifecycle === "milestone" || tone(item) === "done" || tone(item) === "dropped") return null;
  return (
    <span className="badge badge-blocked" title={`Waiting on ${item.blockedBy.join(", ")}`}>
      <StatusIcon tone="blocked" size={10} />
      blocked by {item.blockedBy.length}
    </span>
  );
}

/** A clickable item reference that opens the item card. */
export function ItemLink({ id, item: given, children, showStatus = true }: { id?: string; item?: ItemView; children?: ReactNode; showStatus?: boolean }) {
  const { model, open, selected } = useNav();
  const item = given ?? (id ? model.byId.get(id) : undefined);
  if (!item) return <span className="muted">{id ?? "?"}</span>;
  return (
    <button type="button" className={`item-link${selected === item.id ? " selected" : ""}`} onClick={() => open(item.id)} title={`${item.id} · ${item.title}`}>
      {showStatus && <StatusIcon tone={tone(item)} />}
      <span className="item-link-text">{children ?? item.title}</span>
    </button>
  );
}

export function Card({
  title,
  count,
  actions,
  children,
  className,
  id,
}: {
  title: ReactNode;
  count?: number;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section className={`card${className ? ` ${className}` : ""}`} aria-labelledby={id}>
      <header className="card-head">
        <h2 id={id}>
          {title}
          {count !== undefined && <span className="count">{count}</span>}
        </h2>
        {actions && <div className="card-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** Shows the first `limit` entries and a toggle for the rest (as a list item or table row). */
export function More<T>({ items, limit, render, row }: { items: T[]; limit: number; render: (item: T, index: number) => ReactNode; row?: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  const toggle = (
    <button type="button" className="link" onClick={() => setAll(!all)}>
      {all ? "show less" : `+${items.length - limit} more`}
    </button>
  );
  return (
    <>
      {shown.map(render)}
      {items.length > limit &&
        (row ? (
          <tr className="more">
            <td colSpan={99}>{toggle}</td>
          </tr>
        ) : (
          <li className="more">{toggle}</li>
        ))}
    </>
  );
}

export function LevelIcon({ level }: { level: "error" | "warn" | "info" }) {
  return (
    <svg className="status-icon" width="12" height="12" viewBox="0 0 12 12" role="img" aria-label={level}>
      {level === "error" ? (
        <g>
          <path d="M3.8 0.8 H8.2 L11.2 3.8 V8.2 L8.2 11.2 H3.8 L0.8 8.2 V3.8 Z" fill="var(--lvl-error)" />
          <path d="M6 3 V6.6" stroke="var(--on-fill)" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="6" cy="8.6" r="0.9" fill="var(--on-fill)" />
        </g>
      ) : level === "warn" ? (
        <g>
          <path d="M6 0.9 L11.4 10.6 H0.6 Z" fill="var(--lvl-warn)" />
          <path d="M6 4 V7" stroke="var(--on-warn)" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="6" cy="8.7" r="0.85" fill="var(--on-warn)" />
        </g>
      ) : (
        <g>
          <circle cx="6" cy="6" r="5" fill="none" stroke="var(--lvl-info)" strokeWidth="1.4" />
          <path d="M6 5.4 V8.6" stroke="var(--lvl-info)" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="6" cy="3.6" r="0.85" fill="var(--lvl-info)" />
        </g>
      )}
    </svg>
  );
}

/** Direction-aware change indicator: arrow for the sign, label and colour for better/worse. */
export function Delta({ change, better, unit, suffix }: { change?: number; better: "lower" | "higher" | "none"; unit?: string; suffix?: string }) {
  if (change === undefined || !Number.isFinite(change)) return <span className="delta muted">—</span>;
  if (Math.abs(change) < 1e-9) return <span className="delta muted">± 0{suffix ? ` ${suffix}` : ""}</span>;
  const improved = better === "none" ? undefined : better === "lower" ? change < 0 : change > 0;
  const text = `${change > 0 ? "+" : "−"}${Number(Math.abs(change).toPrecision(3))}${unit ? (unit === "%" ? " pt" : ` ${unit}`) : ""}`;
  return (
    <span className={`delta ${improved === undefined ? "" : improved ? "better" : "worse"}`}>
      <span aria-hidden="true">{change > 0 ? "▲" : "▼"}</span> {text}
      {improved !== undefined && <span className="delta-word">{improved ? "better" : "worse"}</span>}
      {suffix && <span className="muted"> {suffix}</span>}
    </span>
  );
}
