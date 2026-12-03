import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import * as actions from "../../src/core/actions.ts";
import { getSection } from "../../src/core/body.ts";
import { check } from "../../src/core/check.ts";
import { selectChecks } from "../../src/core/checks.ts";
import { withLock } from "../../src/core/fsutil.ts";
import { commitsByItem, nextItems, openBlockers } from "../../src/core/graph.ts";
import { appendObservation, defineMetric, itemDeltas, loadMetrics, loadObservations, metricStats } from "../../src/core/metrics.ts";
import { Project } from "../../src/core/project.ts";
import { renderBrief, renderFocus } from "../../src/core/render.ts";
import * as sessions from "../../src/core/sessions.ts";
import { triage } from "../../src/core/triage.ts";
import { CLI, cli, commit, fails, finish, make, TASK_FLAGS, tempDir, tempProject } from "./helpers.ts";

const FSUTIL = path.resolve(import.meta.dirname, "../../src/core/fsutil.ts");

describe("items and the work graph", () => {
  it("resolves an item by a unique prefix of its ID and by its imported number", () => {
    const project = tempProject();
    const issue = make(project, "task", "Login form");
    actions.setFields(project, issue.id, ["legacy=1086"]);
    expect(project.resolve(issue.id.slice(0, 4)).id).toBe(issue.id);
    expect(project.resolve("#1086").id).toBe(issue.id);
  });

  it("splits large items, inherits blockers and orders next work", () => {
    const project = tempProject();
    const prerequisite = make(project, "task", "Prerequisite");
    const epic = make(project, "goal", "Epic", { depends: [prerequisite.id] });
    const big = make(project, "task", "Big issue", { parent: epic.id, priority: "high" });
    const [a, b] = actions.split(project, big.id, ["Part A", "Part B"]);
    const ids = (items: { id: string }[]) => items.map((i) => i.id).sort();
    expect(ids(project.children(big.id))).toEqual(ids([a!, b!]));
    expect(ids(openBlockers(project, project.resolve(a!.id)))).toEqual([prerequisite.id]);
    expect(ids(nextItems(project))).toEqual([prerequisite.id]);
    finish(project, prerequisite.id);
    expect(ids(nextItems(project))).toEqual(ids([a!, b!]));
  });

  it("never lets a goal's dependency on its own child block that child", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Public API");
    const child = make(project, "task", "Write the endpoints", { parent: goal.id });
    const grandchild = make(project, "task", "Add the users endpoint", { parent: child.id });
    const outside = make(project, "task", "Outside");
    actions.setFields(project, goal.id, [`depends=${child.id},${outside.id}`]);
    expect(openBlockers(project, project.resolve(child.id)).map((i) => i.id)).toEqual([outside.id]);
    expect(openBlockers(project, project.resolve(grandchild.id)).map((i) => i.id)).toEqual([outside.id]);
    finish(project, outside.id);
    expect(nextItems(project).map((i) => i.id)).toEqual([grandchild.id]);
  });

  it("orders next work of equal priority by the goal's priority", () => {
    const project = tempProject();
    const older = make(project, "goal", "Reporting");
    const chosen = make(project, "goal", "Sharing", { priority: "high" });
    const first = make(project, "task", "Older high issue", { parent: older.id, priority: "high" });
    const second = make(project, "task", "Chosen goal's high issue", { parent: chosen.id, priority: "high" });
    const third = make(project, "task", "Chosen goal's plain issue", { parent: chosen.id });
    expect(nextItems(project).map((i) => i.id)).toEqual([second.id, first.id, third.id]);
  });

  it("reviews directions with a KPI snapshot and flags rescoped children", () => {
    const project = tempProject();
    const direction = make(project, "direction", "Keep pages fast", { metrics: ["latency"] });
    defineMetric(project, { id: "latency", name: "Latency", unit: "ms", better: "lower" });
    appendObservation(project, { metric: "latency", value: 120 });
    const child = make(project, "task", "Cache the dashboard", { parent: direction.id });
    project.update(child.id, (i) => (i.updated = "2026-01-01"), { touch: false });
    actions.review(project, direction.id, "rescope", { note: "focus on search" });
    const reviewed = project.resolve(direction.id);
    expect(getSection(reviewed.body, "reviews")).toMatch(/\*\*rescope\*\*: focus on search \(KPIs: latency 120 ms\)/);
    expect(reviewed.rescoped).toBeTruthy();
    expect(triage(project).some((f) => f.code === "parent-rescoped" && f.item === child.id)).toBe(true);
    // A drop the review cannot carry out writes no review line.
    expect(() => actions.review(project, direction.id, "drop", { note: "done" })).toThrow(/open children/);
    expect(getSection(project.resolve(direction.id).body, "reviews")).not.toContain("**drop**");
    expect(() => actions.review(project, direction.id, "sideways")).toThrow(/keep, rescope, drop or merge/);
  });
});

describe("KPIs", () => {
  it("computes best, latest and item deltas against the pre-start baseline", () => {
    const project = tempProject();
    defineMetric(project, { id: "latency", name: "Latency", unit: "ms", better: "lower", headline: true });
    const issue = make(project, "task", "Speed up search");
    actions.setFields(project, issue.id, ["started=2026-10-10"]);
    appendObservation(project, { metric: "latency", value: 300, subject: "base", case: "search", t: "2026-10-01T00:00:00Z" });
    appendObservation(project, { metric: "latency", value: 120, subject: "base", case: "search", t: "2026-10-05T00:00:00Z" });
    appendObservation(project, { metric: "latency", value: 80, subject: "base", case: "search", item: issue.id, t: "2026-10-12T00:00:00Z" });
    const stats = metricStats(loadMetrics(project)[0]!, loadObservations(project));
    expect(stats.best?.value).toBe(80);
    expect(stats.count).toBe(3);
    const [delta] = itemDeltas(project.resolve(issue.id), loadMetrics(project), loadObservations(project));
    expect(delta?.baseline?.value).toBe(120);
    expect(delta?.improved).toBe(true);
    expect(() => appendObservation(project, { metric: "nope", value: 1 })).toThrow(/Unknown metric/);
  });
});

describe("sessions and focus", () => {
  it("queues owner messages and shows them in focus", () => {
    const project = tempProject();
    sessions.startSession(project, "main", "Ship the login form");
    const entry = sessions.addToQueue(project, undefined, "task", "Also add a password reset");
    sessions.addToQueue(project, undefined, "question", "Why is it slow?");
    sessions.resolveQueue(project, undefined, [entry.n], "done", "→ issue x");
    const issue = make(project, "task", "Password reset", { start: true });
    const focus = renderFocus(project);
    expect(focus).toMatch(/Mission: Ship the login form/);
    expect(focus).toMatch(/Queue \(1 open\)/);
    expect(focus).toMatch(/Why is it slow\?/);
    expect(focus).not.toMatch(/Also add a password reset/);
    expect(focus).toMatch(new RegExp(`${issue.id} ▶ task`));
    expect(Buffer.byteLength(focus)).toBeLessThan(3500);
  });

  it("captures an owner idea from the inbox as an idea item", () => {
    const project = tempProject();
    sessions.startSession(project, "main", "Lead");
    const out = cli(project, ["inbox", "add", "Export the list as CSV", "--kind", "idea"]);
    const id = /captured as idea (\S+) /.exec(out)![1]!;
    const idea = new Project(project.root).resolve(id);
    expect(idea).toMatchObject({ type: "note", kind: "idea", status: "new" });
    expect(getSection(idea.body, "idea")).toBe("Export the list as CSV");
    expect(getSection(idea.body, "investigation")).toMatch(/not investigated yet/);
    expect(check(new Project(project.root), { quick: true }).filter((f) => f.item === id && f.code === "incomplete")).toEqual([]);
  });

  it("builds a subagent brief with decisions and rules", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Viewer");
    make(project, "rule", "Charts are hand-written SVG", { parent: goal.id, sections: { rule: "No chart library." } });
    const issue = make(project, "task", "Charts", { parent: goal.id, sections: { goal: "Draw KPI charts" }, accept: ["axes labeled"] });
    const question = make(project, "question", "Allow new runtime dependencies?", { parent: issue.id });
    actions.decide(project, question.id, "No new runtime dependencies", "license review");
    const brief = renderBrief(project, project.resolve(issue.id));
    expect(brief).toMatch(/## Goal\nDraw KPI charts/);
    expect(brief).toMatch(/## Decisions\n- Allow new runtime dependencies\?: No new runtime dependencies/);
    expect(brief).toMatch(/## Rules of this project that apply\n- \S+ Charts are hand-written SVG: No chart library\./);
    expect(brief).toMatch(/Report back/);
  });
});

describe("checks and links", () => {
  it("reports dangling links, dependency cycles and duplicate IDs", () => {
    const project = tempProject();
    const a = make(project, "task", "A");
    const b = make(project, "task", "B", { depends: [a.id] });
    actions.setFields(project, a.id, [`depends+=${b.id}`]);
    const original = path.join(project.root, project.resolve(a.id).file);
    writeFileSync(original, readFileSync(original, "utf8").replace(/^parent:$/m, "parent: nothing-2zzz"));
    writeFileSync(path.join(path.dirname(original), `${a.id}-copy.md`), readFileSync(original));
    const codes = check(new Project(project.root), { quick: true }).map((f) => `${f.code}:${f.message}`);
    expect(codes.some((c) => c.startsWith("duplicate-id"))).toBe(true);
    expect(codes.some((c) => c.startsWith("dependency-cycle"))).toBe(true);
    expect(codes.some((c) => c.startsWith("dangling") && c.includes("nothing-2zzz"))).toBe(true);
  });

  it("never writes outside work/ for a crafted ID", () => {
    const project = tempProject();
    const evil = path.join(project.folder("issue"), "evil.md");
    mkdirSync(path.dirname(evil), { recursive: true });
    writeFileSync(evil, "---\nid: ../../pwned\ntype: issue\nkind: task\ntitle: Evil\nstatus: open\n---\n");
    const before = readdirSync(project.root).sort();
    expect(fails(project, ["set", "../../pwned", "title=Owned"])).toMatch(/No item/);
    expect(new Project(project.root).loadProblems().map((p) => p.message)).toEqual([expect.stringMatching(/invalid id/)]);
    expect(() => project.create({ type: "note", title: "Escape", id: "../../escape" })).toThrow(/invalid id/i);
    expect(readdirSync(project.root).sort()).toEqual(before);
    expect(existsSync(evil)).toBe(true);
  });

  it("refuses to set an ID, which never changes", () => {
    const project = tempProject();
    const task = make(project, "task", "Keep my ID");
    expect(() => actions.setFields(project, task.id, ["id=other-2abc"])).toThrow(/ID/);
    const fresh = new Project(project.root);
    expect(fresh.loadProblems()).toEqual([]);
    expect(fresh.resolve(task.id).extra).toEqual({});
  });

  it("reports an unknown kind and an invalid status as errors", () => {
    const project = tempProject();
    const task = make(project, "task", "Hand-edited kind");
    const note = make(project, "note", "Hand-edited status");
    const edit = (file: string, from: string, to: string) =>
      writeFileSync(path.join(project.root, file), readFileSync(path.join(project.root, file), "utf8").replace(from, to));
    edit(task.file, "kind: task", "kind: chore");
    edit(note.file, "status: current", "status: active");
    const errors = check(new Project(project.root), { quick: true }).filter((f) => f.level === "error");
    expect(errors.map((f) => `${f.code} ${f.message}`).sort()).toEqual([
      `kind ${task.id} has kind "chore", which is no issue kind (task, feature, bug, experiment); set one with mdpt set ${task.id} kind=KIND`,
      `status note ${note.id} has invalid status "active" (current, outdated)`,
    ]);
    expect(fails(project, ["check", "--quick"])).toBe("");
    // Setting a valid kind repairs it.
    actions.setFields(new Project(project.root), task.id, ["kind=task"]);
    expect(check(new Project(project.root), { quick: true }).filter((f) => f.code === "kind")).toEqual([]);
  });

  it("links items to commits by ID and imported number", () => {
    const project = tempProject();
    const item = make(project, "task", "Fix the login form");
    actions.setFields(project, item.id, ["legacy=42"]);
    writeFileSync(path.join(project.root, "login.ts"), "export const x = 1;\n");
    commit(project.root, `Fix the login form (${item.id})`);
    writeFileSync(path.join(project.root, "other.ts"), "export const y = 1;\n");
    commit(project.root, "Follow-up for #42");
    const links = commitsByItem(project).get(item.id);
    expect(links?.mentions.length).toBe(2);
    expect(links?.files).toEqual(expect.arrayContaining(["login.ts", "other.ts"]));
    expect(links?.files.some((f) => f.startsWith("work/"))).toBe(false);
  });
});

describe("concurrency", () => {
  it("lets parallel CLI processes create items and append KPIs without collisions or lost updates", async () => {
    const project = tempProject();
    cli(project, ["kpi", "define", "latency", "--better", "lower"]);
    const target = make(project, "task", "Shared target");
    const run = (args: string[]) =>
      new Promise<void>((resolve, reject) => {
        const child = spawn("node", [CLI, ...args], { cwd: project.root, stdio: "ignore" });
        child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}: ${args.join(" ")}`))));
      });
    const jobs: Promise<void>[] = [];
    for (let i = 0; i < 8; i++) {
      jobs.push(run(["new", "task", `Parallel ${i}`, ...TASK_FLAGS]));
      jobs.push(run(["log", target.id, `entry ${i}`]));
      jobs.push(run(["kpi", "add", "latency", String(i)]));
    }
    await Promise.all(jobs);
    project.invalidate();
    const items = project.items();
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(items.filter((i) => i.title.startsWith("Parallel")).length).toBe(8);
    expect(project.resolve(target.id).body.match(/entry \d/g)?.length).toBe(8);
    expect(loadObservations(project).length).toBe(8);
  }, 60_000);

  /** Starts a process that takes `lockDir` and runs `inside` (JavaScript) while holding it. */
  const holder = (lockDir: string, inside: string) =>
    spawn(
      "node",
      [
        "--input-type=module",
        "-e",
        `import { writeFileSync } from "node:fs";\nimport { withLock } from ${JSON.stringify(pathToFileURL(FSUTIL).href)};\nwithLock(${JSON.stringify(lockDir)}, () => { ${inside} });`,
      ],
      { stdio: "inherit" },
    );
  const exited = (child: ReturnType<typeof spawn>) => new Promise<number | null>((resolve) => child.on("exit", resolve));

  it("keeps a lock held longer than 30 s by a live process", async () => {
    const lockDir = path.join(tempDir(), "lock");
    const ready = `${lockDir}.ready`;
    const child = holder(lockDir, `writeFileSync(${JSON.stringify(ready)}, ""); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);`);
    const done = exited(child);
    while (!existsSync(ready)) await new Promise((resolve) => setTimeout(resolve, 20));
    const old = new Date(Date.now() - 60_000);
    utimesSync(lockDir, old, old);
    let entered = false;
    expect(() => withLock(lockDir, () => (entered = true), 300)).toThrow(/Timed out/);
    expect(entered).toBe(false);
    expect(await done).toBe(0);
    expect(existsSync(lockDir)).toBe(false);
  }, 20_000);

  it("takes over the lock of a dead process at once and never removes a lock it does not hold", async () => {
    const lockDir = path.join(tempDir(), "lock");
    expect(await exited(holder(lockDir, "process.exit(0);"))).toBe(0);
    expect(existsSync(lockDir)).toBe(true);
    expect(withLock(lockDir, () => "mine", 1000)).toBe("mine");
    expect(existsSync(lockDir)).toBe(false);
    withLock(lockDir, () => {
      rmSync(lockDir, { recursive: true });
      mkdirSync(lockDir);
    });
    expect(existsSync(lockDir)).toBe(true);
  });

  it("lets a pre-commit hook use mdpt while mdpt commit runs", () => {
    const project = tempProject();
    const task = make(project, "task", "Hooked");
    commit(project.root, "init");
    const hook = path.join(project.root, ".git/hooks/pre-commit");
    writeFileSync(hook, `#!/bin/sh\nexec node ${JSON.stringify(CLI)} log ${task.id} "from the hook"\n`);
    chmodSync(hook, 0o755);
    actions.log(project, task.id, "before the commit");
    const env = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
    cli(project, ["commit", "-m", "Log twice"], env);
    expect(new Project(project.root).resolve(task.id).body).toContain("from the hook");
  }, 30_000);
});

describe("check selection", () => {
  it("runs quick checks for changed paths and only the full tier when asked", () => {
    const project = tempProject();
    writeFileSync(
      path.join(project.workDir, "config.yaml"),
      'name: T\nkey: t\nchecks:\n  - {name: core, tier: quick, paths: ["src/**"], run: "true"}\n  - {name: web, tier: quick, paths: ["web/**"], run: "true"}\n  - {name: all, tier: full, run: "true"}\n',
    );
    mkdirSync(path.join(project.root, "src"));
    writeFileSync(path.join(project.root, "src", "a.ts"), "x");
    const reloaded = new Project(project.root);
    expect(selectChecks(reloaded, {}).selected.map((s) => s.rule.name)).toEqual(["core"]);
    expect(selectChecks(reloaded, { tier: "full" }).selected.map((s) => s.rule.name)).toEqual(["all"]);
  });
});
