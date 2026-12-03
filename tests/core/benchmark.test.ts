import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { marker } from "../../src/core/body.ts";
import { Project } from "../../src/core/project.ts";
import { CLI, commit, tempProject } from "./helpers.ts";

/** Seconds a CLI command takes in the project, with its output. */
function timed(project: Project, args: string[]): { seconds: number; out: string } {
  const start = performance.now();
  const out = execFileSync("node", [CLI, ...args], { cwd: project.root, encoding: "utf8" });
  return { seconds: (performance.now() - start) / 1000, out };
}

/**
 * How much slower than an idle machine this host runs now: the run-queue length per core, at least 1.
 * The bounds below hold on an idle machine and stretch with the load, so a busy shared host does not
 * fail them while a real slowdown of the tool still does.
 */
const LOAD = Math.max(1, os.loadavg()[0]! / os.availableParallelism());

const section = (key: string, heading: string, text: string, generated = false) => `${marker(key, generated)}\n## ${heading}\n${text}\n`;

/**
 * Writes `count` items as mdpt writes them: goals with exit criteria, issues under them with criteria,
 * dependencies and logs, and notes. Written directly, since creating them one by one would measure the
 * setup instead of the commands.
 */
function generate(project: Project, count: number): string[] {
  const ids: string[] = [];
  const goals = Math.round(count * 0.02);
  const notes = Math.round(count * 0.15);
  for (const type of ["goals", "issues", "notes"]) mkdirSync(path.join(project.workDir, type), { recursive: true });
  for (let n = 0; n < count; n++) {
    // A generated ID: the topic word, then n in base 8 written with the digits 2-9.
    const id = `bench-${n
      .toString(8)
      .padStart(4, "0")
      .replace(/[0-7]/g, (d) => String(Number(d) + 2))}`;
    ids.push(id);
    const kind = n < goals ? "goal" : n >= count - notes ? "note" : ["task", "feature", "bug", "experiment"][n % 4]!;
    const type = kind === "goal" ? "goal" : kind === "note" ? "note" : "issue";
    const parent = type === "issue" ? ids[n % goals] : "";
    const depends = type === "issue" && n % 5 === 0 && n > goals + 1 ? `[${ids[n - 1]}]` : "[]";
    const status = type === "note" ? "current" : n % 3 === 0 ? "done" : n % 7 === 0 ? "active" : "open";
    const body =
      type === "goal"
        ? section("goal", "Goal", `Goal number ${n}: every export survives a round trip.`) +
          "\n" +
          section("investigation", "Investigation", "Checked the tracker.") +
          "\n" +
          section("exit-criteria", "Exit criteria", "- [x] first\n- [ ] second")
        : type === "note"
          ? section("note", "Note", `Knowledge ${n}: warm the cache before measuring.`) + "\n" + section("investigation", "Investigation", "Measured twice.")
          : section(kind === "bug" ? "symptom" : "goal", kind === "bug" ? "Symptom" : "Goal", `Issue ${n} drops empty columns and is off by ${n % 13} ms.`) +
            "\n" +
            section("investigation", "Investigation", "No duplicate found; see the exporter.") +
            "\n" +
            section("acceptance", "Acceptance", `- [x] columns survive\n- [${status === "done" ? "x" : " "}] headers survive`) +
            (status === "done" ? "\n" + section("outcome", "Outcome", `Fixed in round ${n}.`) : "") +
            "\n" +
            section("log", "Log", "- 2026-10-01 10:00 started\n- 2026-10-02 11:00 measured");
    const file = path.join(project.workDir, `${type}s`, `${id}-item-${n}.md`);
    writeFileSync(
      file,
      `---\nid: ${id}\ntype: ${type}\nkind: ${kind}\ntitle: Item ${n} of the benchmark\nstatus: ${status}\nparent:${parent ? ` ${parent}` : ""}\ndepends: ${depends}\nrelated: []\ntags: [bench]\ncreated: 2026-10-01T10:00:00Z\nupdated: 2026-10-02T11:00:00Z\n${status === "done" ? "closed: 2026-10-02T11:00:00Z\n" : ""}---\n\n${body}`,
    );
  }
  return ids;
}

describe("performance with 2,000 items", () => {
  it("lists, focuses and logs within generous bounds on a shared host", () => {
    const project = tempProject();
    const ids = generate(project, 2000);
    // The generated sections and views are written once, as after a merge.
    const views = timed(project, ["views"]);
    expect(views.out).toMatch(/^Rewrote /);
    commit(project.root, "benchmark items");
    const reloaded = new Project(project.root);
    expect(reloaded.items().length).toBe(2000);
    expect(reloaded.loadProblems()).toEqual([]);
    expect(reloaded.resolve(ids[1999]!).id).toBe("bench-5939");

    const list = timed(project, ["list"]);
    const focus = timed(project, ["focus"]);
    const show = timed(project, ["show", ids[500]!]);
    const search = timed(project, ["search", "columns", "headers"]);
    const log = timed(project, ["log", ids[700]!, "Measured again."]);
    const unchanged = timed(project, ["views"]);
    const times = {
      views: views.seconds,
      list: list.seconds,
      focus: focus.seconds,
      show: show.seconds,
      search: search.seconds,
      log: log.seconds,
      "views (unchanged)": unchanged.seconds,
    };
    console.log(
      `mdpt with 2,000 items: ${Object.entries(times)
        .map(([name, s]) => `${name} ${s.toFixed(2)} s`)
        .join(", ")}`,
    );

    expect(list.out.split("\n").length).toBeGreaterThan(1000);
    expect(focus.out).toContain("Test");
    expect(log.out).toBe("Logged.\n");
    expect(unchanged.out).toBe("Views are up to date.\n");
    expect(new Project(project.root).resolve(ids[700]!).body).toContain("Measured again.");
    expect(list.seconds).toBeLessThan(3 * LOAD);
    expect(focus.seconds).toBeLessThan(3 * LOAD);
    expect(show.seconds).toBeLessThan(3 * LOAD);
    expect(search.seconds).toBeLessThan(5 * LOAD);
    expect(log.seconds).toBeLessThan(4 * LOAD);
  }, 180_000);
});
