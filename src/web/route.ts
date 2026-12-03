// View state in the URL query (or the fragment where history cannot change the query, e.g.
// an exported file opened from disk), so every view and item card has a shareable link.
import { useCallback, useEffect, useRef, useState } from "react";

export const VIEWS = ["portfolio", "overview", "roadmap", "timeline", "kpis", "knowledge", "health"] as const;
export type View = (typeof VIEWS)[number];

/** p: project key, v: view, i: open item, m: metric, x/y: scatter metrics, c: case, g: metric group. */
export type Route = Partial<Record<"p" | "v" | "i" | "m" | "x" | "y" | "c" | "g", string>>;

const KEYS = ["p", "v", "i", "m", "x", "y", "c", "g"] as const;

function read(): Route {
  const route: Route = {};
  const sources = [new URLSearchParams(location.search), new URLSearchParams(location.hash.replace(/^#\??/, ""))];
  for (const params of sources) for (const key of KEYS) if (params.get(key)) route[key] = params.get(key)!;
  return route;
}

function encode(route: Route): string {
  const params = new URLSearchParams();
  for (const key of KEYS) if (route[key]) params.set(key, route[key]!);
  return params.toString();
}

function write(route: Route, push: boolean): void {
  const query = encode(route);
  if (location.protocol === "http:" || location.protocol === "https:") {
    try {
      const url = `${location.pathname}${query ? `?${query}` : ""}`;
      if (push) history.pushState(null, "", url);
      else history.replaceState(null, "", url);
      return;
    } catch {
      // Fall through to the fragment.
    }
  }
  try {
    const hash = query ? `#${query}` : "";
    if (push) location.hash = hash;
    else history.replaceState(null, "", `${location.href.split("#")[0]}${hash}`);
  } catch {
    // Documents without a real URL (about:blank) keep the state in memory only.
  }
}

export function useRoute(): [Route, (patch: Route, push?: boolean) => void] {
  const [route, setRoute] = useState<Route>(read);
  const current = useRef(route);
  useEffect(() => {
    const sync = () => {
      current.current = read();
      setRoute(current.current);
    };
    addEventListener("popstate", sync);
    addEventListener("hashchange", sync);
    return () => {
      removeEventListener("popstate", sync);
      removeEventListener("hashchange", sync);
    };
  }, []);
  const update = useCallback((patch: Route, push = true) => {
    const next: Route = { ...current.current };
    for (const [key, value] of Object.entries(patch) as [keyof Route, string | undefined][]) {
      if (value === undefined || value === "") delete next[key];
      else next[key] = value;
    }
    if (encode(next) === encode(current.current)) return;
    current.current = next;
    write(next, push);
    setRoute(next);
  }, []);
  return [route, update];
}
