import { execFileSync } from "node:child_process";
import { request } from "node:http";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Project } from "../../src/core/project.ts";
import { startServer } from "../../src/server/serve.ts";
import { cli, commit, fails, tempDir, tempProject } from "./helpers.ts";

let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  stop = undefined;
});

async function serve(byKey: Map<string, Project>): Promise<number> {
  const server = await startServer(byKey, 0, "127.0.0.1");
  stop = server.close;
  return Number(new URL(server.url).port);
}

/** A GET with the given headers; Node's fetch would not let a test set Host. */
function get(port: number, pathname: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: pathname, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode!, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("viewer server", () => {
  it("answers only requests addressed to a loopback name and port, from no other site", async () => {
    const project = tempProject();
    const port = await serve(new Map([["test", project]]));
    expect((await get(port, "/api/projects")).status).toBe(200);
    expect((await get(port, "/api/projects", { host: `localhost:${port}` })).status).toBe(200);
    expect((await get(port, "/api/projects", { host: `[::1]:${port}` })).status).toBe(200);
    expect((await get(port, "/api/projects", { origin: `http://127.0.0.1:${port}`, "sec-fetch-site": "same-origin" })).status).toBe(200);

    // DNS rebinding: a website's own name resolved to this machine.
    const rebound = await get(port, "/api/projects", { host: `attacker.example:${port}` });
    expect(rebound.status).toBe(421);
    expect(rebound.body).not.toContain(project.root);
    expect((await get(port, "/api/projects/test", { host: "attacker.example" })).status).toBe(421);
    expect((await get(port, "/api/projects", { host: `127.0.0.1:${port + 1}` })).status).toBe(421);
    expect((await get(port, "/", { host: `attacker.example:${port}` })).status).toBe(421);
    // Another site's page reading the API.
    expect((await get(port, "/api/projects/test", { origin: "http://attacker.example" })).status).toBe(403);
    expect((await get(port, "/api/events", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await get(port, "/api/projects", { "sec-fetch-site": "same-site" })).status).toBe(403);
  });

  it("carries no absolute path in the portfolio or the snapshot", async () => {
    const project = tempProject();
    commit(project.root, "init");
    const tree = path.join(tempDir(), "helper-tree");
    execFileSync("git", ["worktree", "add", "-q", tree, "HEAD"], { cwd: project.root });
    cli(new Project(tree), ["session", "start", "helper", "--mission", "Help"]);
    const port = await serve(new Map([["test", project]]));
    const list = await get(port, "/api/projects");
    const snap = await get(port, "/api/projects/test");
    expect(list.status).toBe(200);
    expect(snap.status).toBe(200);
    expect(JSON.parse(snap.body).sessions).toContainEqual(expect.objectContaining({ name: "helper", worktree: "helper-tree" }));
    for (const body of [list.body, snap.body]) {
      expect(body).not.toContain(project.root);
      expect(body).not.toContain(tree);
    }
  });

  it("answers a failure with a generic message", async () => {
    const dir = tempDir();
    const broken = {
      workDir: dir,
      invalidate: () => {
        throw new Error(`cannot read ${dir}/work`);
      },
    } as unknown as Project;
    const port = await serve(new Map([["broken", broken]]));
    const answer = await get(port, "/api/projects/broken");
    expect(answer.status).toBe(500);
    expect(answer.body).not.toContain(dir);
    expect(JSON.parse(answer.body)).toEqual({ error: "internal error; see the viewer's output" });
  });

  it("refuses to listen beyond this machine without --expose", () => {
    const project = tempProject();
    expect(fails(project, ["serve", "--host", "0.0.0.0", "--port", "0"])).toContain("--expose");
    expect(fails(project, ["serve", "--host", "192.168.1.5", "--port", "0"])).toContain("--expose");
  });
});
