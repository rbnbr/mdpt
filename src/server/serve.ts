import { existsSync, readFileSync, watch, writeFileSync, type FSWatcher } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Project } from "../core/project.ts";
import { linkedProjects } from "../core/registry.ts";
import { sessionsDir } from "../core/sessions.ts";
import { portfolioEntry, snapshot, type PortfolioEntry, type Snapshot } from "../core/snapshot.ts";
import { writeState } from "../core/state.ts";
import { env, UserError } from "../core/util.ts";

const WEB_DIR = path.resolve(fileURLToPath(new URL("../../dist/web/", import.meta.url)));

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
  ".ico": "image/x-icon",
};

/** Projects to show: explicit directories, else the current project, its configured `projects` and the commons. */
function openProjects(dirs: string[], root?: string): Project[] {
  if (dirs.length) return dirs.map((dir) => Project.open({ root: path.resolve(dir) }));
  const main = Project.open({ root });
  return [main, ...linkedProjects(main).values()];
}

function uniqueKeys(projects: Project[]): Map<string, Project> {
  const byKey = new Map<string, Project>();
  for (const project of projects) {
    const base = project.config.key || path.basename(project.root);
    let key = base;
    for (let n = 2; byKey.has(key); n++) key = `${base}-${n}`;
    byKey.set(key, project);
  }
  return byKey;
}

function requireBuild(): string {
  const index = path.join(WEB_DIR, "index.html");
  if (!existsSync(index)) throw new UserError(`The viewer is not built. Run \`npm run build\` in ${path.resolve(WEB_DIR, "../..")}.`);
  return index;
}

export interface ExportData {
  projects: PortfolioEntry[];
  snapshots: Record<string, Snapshot>;
}

function collect(byKey: Map<string, Project>): ExportData {
  const projects: PortfolioEntry[] = [];
  const snapshots: Record<string, Snapshot> = {};
  for (const [key, project] of byKey) {
    const snap = snapshot(project);
    snap.project.key = key;
    snapshots[key] = snap;
    projects.push({ ...portfolioEntry(snap), key });
  }
  return { projects, snapshots };
}

/** One offline HTML file with the viewer and the data inlined. */
export function exportHtml(byKey: Map<string, Project>): string {
  let html = readFileSync(requireBuild(), "utf8");
  html = html.replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/g, (_m, src: string) => {
    const code = readFileSync(path.join(WEB_DIR, src), "utf8").replace(/<\/script/gi, "<\\/script");
    return `<script type="module">${code}</script>`;
  });
  html = html.replace(
    /<link rel="stylesheet" crossorigin href="([^"]+)">/g,
    (_m, href: string) => `<style>${readFileSync(path.join(WEB_DIR, href), "utf8")}</style>`,
  );
  const data = JSON.stringify(collect(byKey)).replace(/</g, "\\u003c");
  // A replacer function: a string would expand `$&`, `$'` or `$$` inside the item text.
  return html.replace("<head>", () => `<head><script>window.__MDPT_DATA__=${data};</script>`);
}

function send(res: ServerResponse, status: number, body: string | Buffer, type = "application/json"): void {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", "x-content-type-options": "nosniff" });
  res.end(body);
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function isLoopback(host: string): boolean {
  return LOOPBACK.has(host) || (isIP(host) === 4 && host.startsWith("127."));
}

/**
 * Why a request may not read the viewer, if it may not. Its Host must name this machine by a
 * loopback name, or by an IP address when the viewer is exposed, and the port: any other name may be
 * a website's own, rebound to this machine. An API request must also come from no other site.
 */
function refusal(req: IncomingMessage, port: number, bound: string): 403 | 421 | undefined {
  let host: URL;
  try {
    host = new URL(`http://${req.headers.host ?? ""}`);
  } catch {
    return 421;
  }
  const name = host.hostname;
  const exposed = !isLoopback(bound) && (isIP(name.replace(/^\[|\]$/g, "")) || name === bound);
  if (host.port !== String(port) || !(isLoopback(name) || exposed)) return 421;
  if (!req.url?.startsWith("/api/")) return undefined;
  const site = req.headers["sec-fetch-site"];
  if (site !== undefined && site !== "same-origin" && site !== "none") return 403;
  if (req.headers.origin !== undefined && req.headers.origin !== host.origin) return 403;
  return undefined;
}

export function startServer(byKey: Map<string, Project>, port: number, host: string): Promise<{ close: () => void; url: string }> {
  const clients = new Set<ServerResponse>();
  const cache = new Map<string, Snapshot>();
  const watchers: FSWatcher[] = [];
  const timers = new Map<string, NodeJS.Timeout>();
  const notify = (key: string) => {
    for (const client of clients) client.write(`event: change\ndata: ${JSON.stringify({ key })}\n\n`);
  };
  for (const [key, project] of byKey) {
    const changed = () => {
      clearTimeout(timers.get(key));
      timers.set(
        key,
        setTimeout(() => {
          cache.delete(key);
          notify(key);
        }, 250),
      );
    };
    // work/ and the local session files (.mdpt/sessions, when present at startup).
    try {
      watchers.push(watch(project.workDir, { recursive: true }, changed));
      const sessions = sessionsDir(project);
      if (!sessions.startsWith(`${project.workDir}${path.sep}`) && existsSync(sessions)) watchers.push(watch(sessions, changed));
    } catch {
      // Watching is a convenience; the page can still be reloaded.
    }
  }
  const snapshotFor = (key: string): Snapshot | undefined => {
    const project = byKey.get(key);
    if (!project) return undefined;
    let snap = cache.get(key);
    if (!snap) {
      snap = snapshot(project);
      snap.project.key = key;
      cache.set(key, snap);
    }
    return snap;
  };
  let listening = port;
  const server = createServer((req, res) => {
    const refused = refusal(req, listening, host);
    if (refused === 421) return send(res, 421, JSON.stringify({ error: "unknown host: open the viewer at its loopback address" }));
    if (refused === 403) return send(res, 403, JSON.stringify({ error: "requests from other sites are refused" }));
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method !== "GET") return send(res, 405, JSON.stringify({ error: "read-only" }));
      if (url.pathname === "/api/projects") {
        const list = [...byKey.keys()].map((key) => ({ ...portfolioEntry(snapshotFor(key)!), key }));
        return send(res, 200, JSON.stringify(list));
      }
      const match = /^\/api\/projects\/([^/]+)$/.exec(url.pathname);
      if (match) {
        const snap = snapshotFor(decodeURIComponent(match[1]!));
        return snap ? send(res, 200, JSON.stringify(snap)) : send(res, 404, JSON.stringify({ error: "unknown project" }));
      }
      if (url.pathname === "/api/events") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
        res.write(": connected\n\n");
        clients.add(res);
        req.on("close", () => clients.delete(res));
        return;
      }
      const index = requireBuild();
      const file = path.resolve(WEB_DIR, `.${decodeURIComponent(url.pathname)}`);
      if (file.startsWith(WEB_DIR + path.sep) && existsSync(file) && !file.endsWith(path.sep)) {
        return send(res, 200, readFileSync(file), TYPES[path.extname(file)] ?? "application/octet-stream");
      }
      return send(res, 200, readFileSync(index), TYPES[".html"]);
    } catch (error) {
      if (error instanceof URIError) return send(res, 400, JSON.stringify({ error: "malformed URL" }));
      // The message may name files of the served projects: it goes to the owner's terminal only.
      process.stderr.write(`mdpt serve: ${req.url}: ${(error as Error).message}\n`);
      return send(res, 500, JSON.stringify({ error: "internal error; see the viewer's output" }));
    }
  });
  const heartbeat = setInterval(() => {
    for (const client of clients) client.write(": ping\n\n");
  }, 25_000);
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      // Warm every snapshot after startup, one per tick, so the first page load finds them ready.
      const keys = [...byKey.keys()];
      const warm = () => {
        const key = keys.shift();
        if (key === undefined) return;
        try {
          snapshotFor(key);
        } catch {
          // A broken project reports its error when requested.
        }
        setImmediate(warm);
      };
      setImmediate(warm);
      const address = server.address();
      listening = typeof address === "object" && address ? address.port : port;
      resolve({
        url: `http://${isIP(host) === 6 ? `[${host}]` : host}:${listening}/`,
        close: () => {
          clearInterval(heartbeat);
          for (const w of watchers) w.close();
          for (const client of clients) client.end();
          server.close();
        },
      });
    });
  });
}

/** `mdpt serve` and `mdpt export`, with the flags the command table parsed (src/cli/commands.ts). */
export async function serveCommand(
  command: "serve" | "export",
  dirs: string[],
  values: { port?: number; host?: string; expose?: boolean; out?: string; root?: string },
): Promise<number> {
  const host = values.host ?? "127.0.0.1";
  if (!isLoopback(host) && !values.expose) {
    throw new UserError(
      `--host ${host} would serve every listed project, linked ones and the commons included, to anyone who can reach it, without a login. Add --expose to do that anyway.`,
    );
  }
  const byKey = uniqueKeys(openProjects(dirs, values.root));
  if (command === "export") {
    // In the self-ignoring .mdpt/ by default, so an export is never committed by accident.
    const html = exportHtml(byKey);
    const out = values.out ?? writeState([...byKey.values()][0]!.root, "overview.html", html);
    if (values.out) writeFileSync(out, html);
    process.stdout.write(`Wrote ${out} (${[...byKey.keys()].join(", ")}). It is self-contained and works offline.\n`);
    return 0;
  }
  requireBuild();
  if (!isLoopback(host)) process.stderr.write(`mdpt: warning: the viewer is exposed on ${host}; anyone who can reach it reads every listed project.\n`);
  const { url } = await startServer(byKey, values.port ?? Number(env("PORT") ?? 3000), host);
  process.stdout.write(`mdpt viewer at ${url} for ${[...byKey.keys()].join(", ")} (read-only; Ctrl+C stops it).\n`);
  return await new Promise<number>(() => {});
}
