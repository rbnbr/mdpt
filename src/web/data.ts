// Data access: the export's inlined data when present, otherwise the read-only API with
// server-sent change events.
import { useCallback, useEffect, useRef, useState } from "react";
import type { PortfolioEntry, Snapshot } from "./model.ts";

export interface ExportData {
  projects: PortfolioEntry[];
  snapshots: Record<string, Snapshot>;
}

declare global {
  interface Window {
    __MDPT_DATA__?: ExportData;
  }
}

export const embedded: ExportData | undefined = typeof window === "undefined" ? undefined : window.__MDPT_DATA__;

export type LiveState = "export" | "connecting" | "live" | "offline";

export interface DataState {
  projects?: PortfolioEntry[];
  snapshots: Record<string, Snapshot>;
  error?: string;
  live: LiveState;
  /** Time of the last applied change event, for the "updated" indicator. */
  updatedAt?: number;
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

export function useData(selected: string | undefined): DataState {
  const [state, setState] = useState<DataState>(() =>
    embedded
      ? {
          projects: embedded.projects,
          snapshots: embedded.snapshots,
          live: "export",
        }
      : { snapshots: {}, live: "connecting" },
  );
  const selectedRef = useRef(selected);
  const loaded = useRef(new Set<string>());

  const loadSnapshot = useCallback(async (key: string) => {
    try {
      const snap = await getJson<Snapshot>(`api/projects/${encodeURIComponent(key)}`);
      loaded.current.add(key);
      setState((s) => ({
        ...s,
        snapshots: { ...s.snapshots, [key]: snap },
        error: undefined,
      }));
    } catch (error) {
      setState((s) => ({ ...s, error: (error as Error).message }));
    }
  }, []);

  const loadProjects = useCallback(async () => {
    try {
      const projects = await getJson<PortfolioEntry[]>("api/projects");
      setState((s) => ({ ...s, projects, error: undefined }));
    } catch (error) {
      setState((s) => ({ ...s, error: (error as Error).message }));
    }
  }, []);

  useEffect(() => {
    if (embedded) return;
    void loadProjects();
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const source = new EventSource("api/events");
    source.onopen = () => setState((s) => ({ ...s, live: "live" }));
    source.onerror = () =>
      setState((s) => ({
        ...s,
        live: source.readyState === EventSource.CLOSED ? "offline" : "connecting",
      }));
    source.addEventListener("change", (event) => {
      let key: string | undefined;
      try {
        key = (JSON.parse((event as MessageEvent<string>).data) as { key?: string }).key;
      } catch {
        return;
      }
      if (!key) return;
      clearTimeout(timers.get(key));
      timers.set(
        key,
        setTimeout(() => {
          void loadProjects();
          if (loaded.current.has(key) || selectedRef.current === key) void loadSnapshot(key);
          setState((s) => ({ ...s, updatedAt: Date.now() }));
        }, 400),
      );
    });
    return () => {
      source.close();
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, [loadProjects, loadSnapshot]);

  const only = state.projects?.length === 1 ? state.projects[0]!.key : undefined;
  const target = selected ?? only;
  selectedRef.current = target;
  useEffect(() => {
    if (embedded || !target || loaded.current.has(target)) return;
    void loadSnapshot(target);
  }, [target, loadSnapshot]);

  return state;
}
