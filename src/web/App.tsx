// Application shell: project selection, tabs, live indicator and the item drawer.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useData } from "./data.ts";
import { ItemCard } from "./ItemCard.tsx";
import { buildModel, fmtTime } from "./model.ts";
import { useRoute, VIEWS, type View } from "./route.ts";
import { NavContext, type Nav } from "./ui.tsx";
import { Health } from "./views/Health.tsx";
import { Knowledge } from "./views/Knowledge.tsx";
import { Kpis } from "./views/Kpis.tsx";
import { Overview } from "./views/Overview.tsx";
import { Portfolio } from "./views/Portfolio.tsx";
import { Roadmap } from "./views/Roadmap.tsx";
import { Timeline } from "./views/Timeline.tsx";

const LABELS: Record<View, string> = {
  portfolio: "Portfolio",
  overview: "Overview",
  roadmap: "Roadmap",
  timeline: "Timeline",
  kpis: "KPIs",
  knowledge: "Knowledge",
  health: "Health",
};

function LiveIndicator({ live, updatedAt, generatedAt, zone }: { live: string; updatedAt?: number; generatedAt?: string; zone?: string }) {
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!updatedAt) return;
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), 5000);
    return () => clearTimeout(timer);
  }, [updatedAt]);
  if (live === "export") return <span className="live export">snapshot {fmtTime(generatedAt, true, zone)}</span>;
  const time = updatedAt
    ? new Date(updatedAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })
    : undefined;
  return (
    <span className={`live ${live}${fresh ? " fresh" : ""}`} role="status" aria-live="polite">
      <span className="dot" aria-hidden="true" />
      {fresh ? `updated ${time}` : live === "live" ? (time ? `live · updated ${time}` : "live") : live === "connecting" ? "connecting…" : "offline"}
    </span>
  );
}

export function App() {
  const [route, setRoute] = useRoute();
  const data = useData(route.p);
  const projects = data.projects ?? [];
  const multi = projects.length > 1;
  const key = route.p && projects.some((p) => p.key === route.p) ? route.p : projects.length === 1 ? projects[0]!.key : undefined;
  const requested = VIEWS.includes(route.v as View) ? (route.v as View) : undefined;
  const view: View = !key ? "portfolio" : requested === "portfolio" && !multi ? "overview" : (requested ?? "overview");
  const snap = key ? data.snapshots[key] : undefined;
  // The portfolio of an export still shows when the export was made.
  const first = Object.values(data.snapshots)[0];
  const model = useMemo(() => (snap ? buildModel(snap) : undefined), [snap]);
  const item = model && route.i ? model.byId.get(route.i) : undefined;

  useEffect(() => {
    document.title = model ? `${model.snap.project.name} · ${LABELS[view]} · mdpt` : "mdpt";
  }, [model, view]);

  const open = useCallback((id: string) => setRoute({ i: id }), [setRoute]);
  const close = useCallback(() => setRoute({ i: undefined }), [setRoute]);
  const go = useCallback((next: View, extra: Record<string, string | undefined> = {}) => setRoute({ v: next, ...extra }), [setRoute]);
  const nav: Nav | undefined = model ? { model, open, go, selected: route.i } : undefined;
  const tabs = VIEWS.filter((v) => v !== "portfolio" || multi);

  const body = (() => {
    if (data.error && !projects.length) return <p className="banner error">Could not load data: {data.error}</p>;
    if (!data.projects) return <p className="loading">Loading…</p>;
    if (!projects.length) return <p className="banner">No projects.</p>;
    if (view === "portfolio")
      return (
        <Portfolio
          projects={projects}
          now={new Date()}
          onOpen={(p) =>
            setRoute({
              p,
              v: "overview",
              i: undefined,
              m: undefined,
              x: undefined,
              y: undefined,
              c: undefined,
            })
          }
        />
      );
    if (!model) return <p className="loading">Loading {key}…</p>;
    switch (view) {
      case "overview":
        return <Overview model={model} />;
      case "roadmap":
        return <Roadmap key={model.snap.project.key} model={model} />;
      case "timeline":
        return <Timeline key={model.snap.project.key} model={model} />;
      case "kpis":
        return <Kpis model={model} route={route} setRoute={setRoute} />;
      case "knowledge":
        return <Knowledge model={model} />;
      case "health":
        return <Health model={model} />;
    }
  })();

  const content = (
    <>
      <header className="topbar">
        <span className="brand" aria-label="mdpt">
          mdpt
        </span>
        {multi ? (
          <select
            className="project-select"
            value={key ?? ""}
            onChange={(e) =>
              setRoute({
                p: e.target.value || undefined,
                v: e.target.value ? (view === "portfolio" ? "overview" : view) : "portfolio",
                i: undefined,
                m: undefined,
                x: undefined,
                y: undefined,
                c: undefined,
              })
            }
            aria-label="Project"
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        ) : (
          <span className="project-name">{projects[0]?.name}</span>
        )}
        <nav className="tabs" aria-label="Views">
          {tabs.map((v) => (
            <button
              key={v}
              type="button"
              className={`tab${v === view ? " active" : ""}`}
              aria-current={v === view ? "page" : undefined}
              onClick={() => setRoute(v === "portfolio" ? { v, p: undefined, i: undefined } : { v, p: key })}
              disabled={v !== "portfolio" && !key}
            >
              {LABELS[v]}
            </button>
          ))}
        </nav>
        <LiveIndicator live={data.live} updatedAt={data.updatedAt} generatedAt={(snap ?? first)?.generatedAt} zone={(snap ?? first)?.project.timezone} />
      </header>
      {data.error && projects.length > 0 && <p className="banner error">{data.error}</p>}
      <main className={item ? "with-drawer" : undefined} id="main">
        {body}
      </main>
      {item && <ItemCard item={item} onClose={close} />}
    </>
  );
  return nav ? <NavContext.Provider value={nav}>{content}</NavContext.Provider> : content;
}
