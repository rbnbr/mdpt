import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as actions from "../../src/core/actions.ts";
import { getSection, parseBody } from "../../src/core/body.ts";
import { check } from "../../src/core/check.ts";
import { FORMAT } from "../../src/core/config.ts";
import { migrate } from "../../src/core/migrations.ts";
import { Project } from "../../src/core/project.ts";
import { init } from "../../src/core/setup.ts";
import { outdatedViews } from "../../src/core/views.ts";
import { cli, commit, fails, finish, make, TASK_FLAGS, tempDir, tempProject } from "./helpers.ts";

const read = (project: Project, file: string) => readFileSync(path.join(project.root, file), "utf8");
/** The ID of the item a `mdpt new` output reports as created. */
const created = (output: string) => /^(\S+) created/.exec(output)![1]!;
const GIT_ENV = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };

describe("type folders and generated views", () => {
  it("keeps items in one folder per type and regenerates the roadmap on every change", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Ship the CSV export");
    const first = make(project, "task", "Write the exporter", { parent: goal.id, priority: "high" });
    const second = make(project, "task", "Document the exporter", { parent: goal.id, depends: [first.id] });
    const rule = make(project, "rule", "Exports are deterministic");
    expect([goal.file, first.file, rule.file].map((f) => path.dirname(f))).toEqual(["work/goals", "work/issues", "work/notes"]);

    let roadmap = read(project, "work/README.md");
    expect(roadmap).toContain("# Test roadmap");
    expect(roadmap).toContain("**Browse:** [goals](goals/) 1 · [issues](issues/) 2 · [notes](notes/) 1");
    expect(roadmap).toContain(`[${goal.id}](goals/${path.basename(goal.file)}) Ship the CSV export · 0/2 items done · 0/1 criteria met`);
    // Dependencies first, and the dependent issue shows what it waits for.
    expect(roadmap.indexOf(first.id)).toBeLessThan(roadmap.indexOf(`[${second.id}]`));
    expect(roadmap).toMatch(new RegExp(`${second.id}.*\\| \\[${first.id}\\]\\(issues/`));
    finish(project, first.id, "Exporter writes CSV; tests pass.");
    roadmap = read(project, "work/README.md");
    expect(roadmap).toContain("1/2 items done");
    expect(roadmap).toMatch(/## Recently closed[\s\S]*Exporter writes CSV/);

    // A hand edit is reported and undone by mdpt views.
    writeFileSync(path.join(project.root, "work/README.md"), "edited by hand\n");
    expect(outdatedViews(project)).toEqual(["work/README.md"]);
    expect(check(project, { quick: true }).some((f) => f.code === "views")).toBe(true);
    expect(cli(project, ["views"])).toContain("Rewrote work/README.md");
    expect(outdatedViews(project)).toEqual([]);
  });

  it("groups each folder index by kind, open items first", () => {
    const project = tempProject();
    const task = make(project, "task", "Tidy the exporter");
    const bug = make(project, "bug", "Export drops empty columns");
    const feature = make(project, "feature", "Export to XLSX");
    const done = finish(project, make(project, "task", "Read the spec").id, "Spec read; notes written.");
    make(project, "milestone", "0.2.0", { depends: [feature.id] });
    make(project, "goal", "Reliable export");
    make(project, "idea", "Try a Pareto plot");
    make(project, "note", "Large files need streaming");
    const issues = read(project, "work/issues/README.md");
    expect(issues).toContain("[Roadmap](../README.md) · 3 open · 1 closed");
    // One table per kind, in the order of the kinds, with the progress in the roadmap's words.
    expect(issues).toMatch(/## Open\n\n### task \(1\)\n[\s\S]*### feature \(1\)\n[\s\S]*### bug \(1\)\n[\s\S]*## Closed\n/);
    expect(issues).toMatch(new RegExp(`\\[${task.id}\\]\\(${path.basename(task.file)}\\) Tidy the exporter \\| 0/1 criteria met \\|`));
    expect(issues.indexOf(bug.id)).toBeLessThan(issues.indexOf("## Closed"));
    expect(issues.slice(issues.indexOf("## Closed"))).toMatch(new RegExp(`${done.id}.*task.*Spec read; notes written\\.`));
    expect(read(project, "work/goals/README.md")).toMatch(/### goal \(1\)[\s\S]*### milestone \(1\)/);
    expect(read(project, "work/notes/README.md")).toMatch(/### note \(1\)[\s\S]*### idea \(1\)/);
  });

  it("orders milestones by their dependencies and lists what the earliest open one depends on", () => {
    const project = tempProject();
    const shipped = make(project, "task", "Shipped");
    const first = make(project, "milestone", "0.2.0", { depends: [shipped.id] });
    finish(project, shipped.id, "Released.");
    finish(project, first.id, "0.2.0 is out.");
    const next = make(project, "task", "Next feature");
    const big = make(project, "task", "Big feature");
    const later = make(project, "task", "Polish");
    // Release order follows the dependencies between milestones, not their names.
    const ten = make(project, "milestone", "0.10.0", { depends: [big.id] });
    const three = make(project, "milestone", "0.3.0", { depends: [next.id, first.id] });
    actions.setFields(project, ten.id, [`depends+=${three.id}`]);
    const last = make(project, "milestone", "later", { depends: [later.id, ten.id] });
    const roadmap = read(project, "work/README.md");
    const rows = roadmap
      .split("## Milestones")[1]!
      .split("**Earliest")[0]!
      .split("\n")
      .filter((l) => l.startsWith("| ✔") || l.startsWith("| ☐"));
    expect(rows.map((r) => /\) (\S+) \|/.exec(r)![1])).toEqual(["0.2.0", "0.3.0", "0.10.0", "later"]);
    expect(roadmap).toContain(`**Earliest open milestone 0.3.0 depends on:** [${next.id}](issues/`);
    // mdpt list shows the milestones in the same order; --milestone filters by what one depends on.
    const listed = cli(project, ["list", "--kind", "milestone"]).trim().split("\n");
    expect(listed.map((l) => l.split(" ")[0])).toEqual([first.id, three.id, ten.id, last.id]);
    expect(cli(project, ["list", "--milestone", last.id])).toContain(later.id);
    expect(cli(project, ["list", "--milestone", last.id])).not.toContain(next.id);
    expect(fails(project, ["start", three.id])).toContain(`A milestone is not started: ${three.id} takes close, drop, reopen.`);
  });

  it("shows criteria met next to the child count in the roadmap, focus and the milestone view", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Release 1.0", { accept: ["Docs written", "Moved to after 1.0: Windows", "Fast enough"], start: true });
    actions.tick(project, goal.id, [1, 2]);
    const issue = make(project, "task", "Write the docs", { parent: goal.id, accept: ["Guide", "Reference"] });
    actions.tick(project, issue.id, [1]);
    const milestone = make(project, "milestone", "1.0.0", { depends: [goal.id, issue.id] });

    const roadmap = read(project, "work/README.md");
    expect(roadmap).toContain("Release 1.0 · 0/1 items done · 2/3 criteria met");
    expect(roadmap).toMatch(new RegExp(`\\[${issue.id}\\].* \\| 1/2 \\|`));
    expect(roadmap).toContain("| Milestone | Open | Active | Done | Goal criteria met | Exit criteria met |");
    expect(roadmap).toMatch(new RegExp(`\\| ☐ \\| \\[${milestone.id}\\]\\(goals/.*\\) 1\\.0\\.0 \\| 2 \\| 1 \\| 0 \\| 2/3 \\| 0/1 \\|`));
    expect(cli(project, ["focus"])).toMatch(new RegExp(`${goal.id} .*0/1 items done · 2/3 criteria met[\\s\\S]*☐ Fast enough`));

    // mdpt show MILESTONE lists what it depends on, with the criteria met and each open criterion.
    const view = cli(project, ["show", milestone.id]);
    expect(view).toContain("Depends on (open): 1 goal · 1 issue · 2/3 goal criteria met");
    expect(view).toContain(`Open criteria:\n  ${goal.id} 3. ☐ Fast enough\n`);
    expect(view).toMatch(new RegExp(`Issues:\\n  ${issue.id} .*1/2 criteria met`));
    const data = JSON.parse(cli(project, ["show", milestone.id, "--json"]));
    expect(data.needs.criteria).toEqual({ met: 2, total: 3 });
    expect(data.needs.goals[0]).toMatchObject({ id: goal.id, criteria: { met: 2, total: 3 }, open: [{ n: 3, text: "Fast enough" }] });
    expect(data.needs.issues[0].open).toEqual([{ n: 2, text: "Reference" }]);
  });
});

describe("item files", () => {
  it("moves or renames an item's file when its kind or title changes and rewrites the links to it", () => {
    const project = tempProject();
    const target = make(project, "task", "Grows into a goal");
    const pointer = make(project, "note", "Pointer", { body: `See [it](../issues/${path.basename(target.file)}#goal).` });
    const moved = actions.setFields(project, target.id, ["kind=goal"]);
    expect(moved).toMatchObject({ type: "goal", kind: "goal", status: "open", file: `work/goals/${path.basename(target.file)}` });
    expect(existsSync(path.join(project.root, target.file))).toBe(false);
    expect(project.resolve(pointer.id).body).toContain(`](../goals/${path.basename(target.file)}#goal)`);
    // The goal kind's rules apply from now on.
    expect(check(project, { quick: true }).find((f) => f.code === "incomplete" && f.item === target.id)?.message).toMatch(/\(goal\) lacks: Exit criteria/);

    const renamed = actions.setFields(project, target.id, ["title=A goal now"]);
    expect(renamed.file).toBe(`work/goals/${target.id}-a-goal-now.md`);
    expect(project.resolve(pointer.id).body).toContain(`](../goals/${target.id}-a-goal-now.md#goal)`);
    expect(actions.setFields(project, target.id, ["priority=high"]).file).toBe(renamed.file);
    // A file name that no longer fits the title is repaired by setting the same title again.
    renameSync(path.join(project.root, renamed.file), path.join(project.root, `work/goals/${target.id}-stale.md`));
    expect(actions.setFields(project, target.id, ["title=A goal now"]).file).toBe(renamed.file);
  });
});

describe("work/ formats", () => {
  const setFormat = (project: Project, line: string) => {
    const config = path.join(project.root, "work/config.yaml");
    writeFileSync(config, readFileSync(config, "utf8").replace(/^format:.*\n/m, line));
  };

  it("reports a current project as up to date and reads one without format: as current", () => {
    const project = tempProject();
    expect(project.config.format).toBe(FORMAT);
    expect(migrate(project.root)).toEqual([]);
    expect(cli(project, ["migrate", "--dry-run"])).toBe(`Test is up to date (format ${FORMAT}).\n`);
    setFormat(project, "");
    expect(new Project(project.root).config.format).toBe(FORMAT);
    expect(check(new Project(project.root), { quick: true }).filter((f) => f.code === "format")).toEqual([]);
    expect(cli(project, ["new", "task", "Works", ...TASK_FLAGS])).toMatch(/created: work\/issues\//);
  });

  it("refuses a format before the first public one and one written by a newer tool", () => {
    const project = tempProject();
    setFormat(project, "format: 4\n");
    const message = `Test uses work/ format 4, written by a pre-release version; this mdpt reads format ${FORMAT} and later (\`format: ${FORMAT}\` in work/config.yaml).`;
    expect(fails(project, ["focus"])).toBe(`mdpt: ${message}\n`);
    expect(fails(project, ["migrate"])).toBe(`mdpt: ${message}\n`);
    expect(() => init(project.root, {})).toThrow(message);
    setFormat(project, `format: ${FORMAT + 1}\n`);
    expect(fails(project, ["focus"])).toMatch(/knows only up to/);
  });

  it("refuses a work/ folder with files but without work/config.yaml, and starts in an empty one", () => {
    const project = tempProject();
    rmSync(path.join(project.root, "work/config.yaml"));
    const message = `has a work/ folder but no work/config.yaml. If this checkout is older than its project's move to the current format, pull or merge that branch first`;
    expect(fails(project, ["focus", "--root", project.root])).toContain(`${project.root} ${message}`);
    expect(fails(project, ["migrate"])).toContain(message);
    expect(fails(project, ["init"])).toContain(message);
    expect(existsSync(path.join(project.root, "work/config.yaml"))).toBe(false);

    const root = tempDir("empty-work-");
    mkdirSync(path.join(root, "work"));
    init(root, { name: "Fresh", exact: true });
    expect(existsSync(path.join(root, "work/config.yaml"))).toBe(true);
  });
});

describe("sessions across worktrees", () => {
  it("never acts in another checkout's session and rejects unknown session names", () => {
    const project = tempProject();
    cli(project, ["session", "start", "main", "--mission", "Lead"]);
    const issue = make(project, "task", "Shared work");
    commit(project.root, "items");
    const tree = path.join(tempDir(), "wt");
    execFileSync("git", ["worktree", "add", "-q", tree, "HEAD"], { cwd: project.root });
    const sub = new Project(tree);

    expect(cli(sub, ["focus"])).toContain("no session");
    expect(cli(sub, ["start", issue.id])).toBe(`${issue.id} active.\n`);
    expect(new Project(tree).resolve(issue.id).session).toBeUndefined();
    expect(fails(sub, ["inbox", "add", "hello"])).toContain("linked worktree has no session of its own");
    // Session files are local to each checkout: the main session's queue is not here.
    expect(fails(sub, ["inbox", "add", "hello", "--session", "main"])).toContain('No session "main" in this checkout');
    expect(fails(project, ["focus", "--session", "typo"])).toContain('No session "typo"');
    expect(fails(project, ["focus"], { MDPT_SESSION: "nobody" })).toContain("from MDPT_SESSION");
  });
});

describe("mdpt new", () => {
  it("takes list flags comma-separated or repeated and never adds their stray values to the title", () => {
    const project = tempProject();
    for (const file of ["a.ts", "b.ts"]) writeFileSync(path.join(project.root, file), "export {};\n");
    const dep = make(project, "task", "Set up the database");
    expect(fails(project, ["new", "task", "Stray A", ...TASK_FLAGS, "--ref", "a.ts=x", "b.ts"])).toContain(
      '"b.ts" follows --ref a.ts=x, which takes one value: repeat the flag',
    );
    expect(fails(project, ["new", "task", "Stray B", ...TASK_FLAGS, "--depends", dep.id, "schema"])).toContain(`--depends ${dep.id},schema`);
    expect(fails(project, ["new", "task", "Stray C", "--goal", "G", "--investigation", "I", "--accept", "one", "two"])).toContain("repeat the flag");
    expect(new Project(project.root).items().filter((i) => i.title.startsWith("Stray"))).toEqual([]);

    const bug = ["--symptom", "S", "--investigation", "I", "--fix", "F", "--accept", "A"];
    cli(project, ["new", "bug", "Listed", ...bug, "--ref", "a.ts=one", "--ref", "b.ts=two", "--tags", "x", "--tags", "y,z"]);
    expect(new Project(project.root).items().find((i) => i.title === "Listed")).toMatchObject({ kind: "bug", refs: ["a.ts", "b.ts"], tags: ["x", "y", "z"] });
    // The title may follow the flags, and words after -- belong to it.
    cli(project, ["new", "task", "--accept", "A", "--goal", "G", "--investigation", "I", "Title", "--", "with words"]);
    expect(new Project(project.root).items().some((i) => i.title === "Title with words")).toBe(true);
  });

  it("keeps the section flags when a body is given too, and the gate still names what is missing", () => {
    const project = tempProject();
    const file = path.join(project.root, "notes.md");
    writeFileSync(file, "Context first.\n\n## Notes\nDetails.\n\n## Goal\nMore on the goal.\n");
    let item = new Project(project.root).resolve(created(cli(project, ["new", "task", "With sections", ...TASK_FLAGS, "--body-file", file])));
    expect(parseBody(item.body).parts.map((p) => [p.key, p.content])).toEqual([
      ["goal", "G\n\nContext first.\n\nMore on the goal."],
      ["investigation", "Checked: nothing similar exists."],
      ["acceptance", "- [ ] A"],
      ["notes", "Details."],
    ]);
    item = new Project(project.root).resolve(
      created(cli(project, ["new", "goal", "A goal", "--goal", "G", "--investigation", "I", "--accept", "E", "--body", "## Context\nWhy now."])),
    );
    expect(parseBody(item.body).parts.map((p) => [p.heading, p.content])).toEqual([
      ["Goal", "G"],
      ["Investigation", "I"],
      ["Exit criteria", "- [ ] E"],
      ["Context", "Why now."],
    ]);
    // A body alone fills the lead section.
    const refusal = fails(project, ["new", "task", "Only body", "--body", "Just text."]);
    expect(refusal).toMatch(/Missing:\n {2}- Investigation: is empty[\s\S]*- Acceptance: needs at least 1 checkbox \(--accept\)/);
    expect(refusal).not.toContain("Goal: is empty");
  });

  it("lifts a bold Acceptance line from --body into empty criteria", () => {
    const project = tempProject();
    const body = (text: string) =>
      new Project(project.root).resolve(created(cli(project, ["new", "task", "Lifted", "--goal", "G", "--investigation", "I", "--body", text]))).body;
    expect(parseBody(body("## Preferred fix direction\n\nX\n\n**Acceptance:** Y")).parts.map((p) => [p.key, p.content])).toEqual([
      ["goal", "G"],
      ["investigation", "I"],
      ["preferred-fix-direction", "X"],
      ["acceptance", "- [ ] Y"],
    ]);
    const listed = body("## Scope\nS\n\n**Acceptance:**\n\n- a\n- [ ] b\n\nMore.");
    expect(getSection(listed, "acceptance")).toBe("- [ ] a\n- [ ] b");
    expect(getSection(listed, "scope")).toBe("S\n\nMore.");
    // Given criteria stay; the bold line then stays where it was written.
    const both = make(project, "task", "Both", { accept: ["A"], body: "## Notes\n**Acceptance:** B" });
    expect(getSection(both.body, "acceptance")).toBe("- [ ] A");
    expect(getSection(both.body, "notes")).toBe("**Acceptance:** B");
  });

  it("names IDs after the title's topic or the chosen --word and resolves them by the word", () => {
    const project = tempProject();
    const derived = make(project, "task", "Fix the export of CSV files");
    expect(derived.file).toMatch(new RegExp(`^work/issues/export-[2-9a-z]{4}-fix-the-export-of-csv-files\\.md$`));
    expect(created(cli(project, ["new", "task", "Rejected passwords", ...TASK_FLAGS, "--word", "Sign In"]))).toMatch(/^sign-in-[2-9a-z]{4}$/);
    expect(cli(project, ["show", "sign-in"])).toContain("Rejected passwords");
    expect(fails(project, ["new", "task", "Bad", ...TASK_FLAGS, "--word", "a b c"])).toMatch(/one or two words/);
  });
});

describe("editing items", () => {
  it("appends to and replaces body sections", () => {
    const project = tempProject();
    const item = make(project, "task", "Speed up the search", { sections: { goal: "Answers within 100 ms." } });
    cli(project, ["edit", item.id, "--section", "Preferred fix direction", "Add an index."]);
    cli(project, ["edit", item.id, "--section", "preferred fix direction", "Then measure again."]);
    cli(project, ["edit", item.id, "--section", "Status", "--", "- 300 ms on the test data"]);
    cli(project, ["edit", item.id, "--section", "Status", "--body=- 900 ms on production data"]);
    let body = new Project(project.root).resolve(item.id).body;
    expect(getSection(body, "preferred-fix-direction")).toBe("Add an index.\n\nThen measure again.");
    expect(body).toContain("<!-- work:section status -->\n## Status\n- 300 ms on the test data\n- 900 ms on production data");

    const file = path.join(project.root, "status.md");
    writeFileSync(file, "Index added.\n\n### Owners\nmain\n");
    cli(project, ["edit", item.id, "--section", "Status", "--replace", "--body-file", file]);
    // A ## line in the text stays text of the section.
    cli(project, ["edit", item.id, "--section", "Status", "## Not a section\nstill status"]);
    body = new Project(project.root).resolve(item.id).body;
    expect(getSection(body, "status")).toBe("Index added.\n\n### Owners\nmain\n\n## Not a section\nstill status");
    expect(parseBody(body).parts.map((p) => p.key)).toEqual(["goal", "investigation", "preferred-fix-direction", "acceptance", "status"]);

    expect(fails(project, ["edit", item.id, "--section", "Goal", "--replace", ""])).toContain("Refusing to empty Goal: a task needs it");
    expect(fails(project, ["edit", "nope-2zzz", "--section", "Status", "text"])).toContain('No item "nope-2zzz"');
  });

  it("unticks with --undo", () => {
    const project = tempProject();
    const issue = make(project, "task", "Criteria", { accept: ["one", "two"] });
    cli(project, ["tick", issue.id, "1", "2"]);
    expect(cli(project, ["tick", issue.id, "2", "--undo"])).toContain("unticked 2");
    expect(getSection(new Project(project.root).resolve(issue.id).body, "acceptance")).toBe("- [x] one\n- [ ] two");
  });
});

describe("KPI groups", () => {
  it("groups KPIs in listings and views, filters by group and keeps ungrouped metrics working", () => {
    const project = tempProject();
    cli(project, ["kpi", "define", "size", "--name", "Bundle size", "--headline"]);
    // Without any group, nothing changes: no headings.
    expect(cli(project, ["kpi"])).not.toContain("ungrouped:");
    expect(read(project, "work/README.md")).not.toContain("### ");
    cli(project, ["kpi", "define", "latency", "--name", "API latency", "--group", "backend", "--headline"]);
    cli(project, ["kpi", "define", "paint", "--name", "First paint", "--group", "frontend", "--headline"]);
    const listing = cli(project, ["kpi"]);
    expect(listing.indexOf("backend:")).toBeLessThan(listing.indexOf("frontend:"));
    expect(listing.indexOf("frontend:")).toBeLessThan(listing.indexOf("ungrouped:"));
    const backend = cli(project, ["kpi", "--group", "Backend"]);
    expect(backend).toContain("latency — API latency");
    expect(backend).not.toContain("size");
    expect(cli(project, ["kpi", "--group", "ungrouped"])).toContain("size — Bundle size");
    expect(cli(project, ["kpi", "--group", "docs"])).toContain("No metrics in group docs; groups: backend, frontend, ungrouped.");
    expect(JSON.parse(cli(project, ["kpi", "--group", "frontend", "--json"])).map((m: { id: string }) => m.id)).toEqual(["paint"]);
    expect(read(project, "work/README.md")).toMatch(
      /## KPIs\n\n### backend\n\n\| KPI[^#]*API latency[^#]*### frontend[^#]*First paint[^#]*### Ungrouped[^#]*Bundle size/,
    );
    expect(cli(project, ["overview"])).toMatch(/KPIs:\n  backend:\n    ★ API latency/);
    // Rerunning define keeps the group; --group "" clears it.
    cli(project, ["kpi", "define", "latency", "--unit", "ms"]);
    expect(cli(project, ["kpi", "--group", "backend"])).toContain("latency — API latency");
    cli(project, ["kpi", "define", "latency", "--group", ""]);
    expect(cli(project, ["kpi", "--group", "ungrouped"])).toContain("latency — API latency");
  });
});

describe("focus warnings", () => {
  it("lets a project switch the WIP limit off", () => {
    const project = tempProject();
    const env = { MDPT_SESSION: "main" };
    cli(project, ["session", "start", "main", "--mission", "Ship"]);
    for (const title of ["One", "Two", "Three"]) cli(project, ["new", "task", title, ...TASK_FLAGS, "--start"], env);
    expect(cli(project, ["focus"], env)).toContain("Active (3/2)");
    writeFileSync(path.join(project.workDir, "config.yaml"), read(project, "work/config.yaml").replace(/perSession: 2/, "perSession: none"));
    const focus = cli(project, ["focus"], env);
    expect(focus).toMatch(/Active \(3\):/);
    expect(focus).not.toContain("WIP limit");
  });

  it("warns about uncommitted tracker writes without touching Git", () => {
    const project = tempProject();
    commit(project.root, "init");
    expect(check(project).some((f) => f.code === "uncommitted")).toBe(false);
    make(project, "task", "Pending write");
    const index = path.join(project.root, ".git/index");
    const before = readFileSync(index);
    expect(check(project).find((f) => f.code === "uncommitted")?.message).toMatch(/^\d+ uncommitted file\(s\) in work\//);
    expect(cli(project, ["focus"])).toContain("uncommitted file(s) in work/");
    expect(readFileSync(index).equals(before)).toBe(true);
    const plain = tempProject({ git: false });
    make(plain, "task", "No Git");
    expect(check(plain).some((f) => f.code === "uncommitted")).toBe(false);
  });
});

describe("mdpt commit", () => {
  it("commits work/ alone with a message from the touched items and leaves other changes as they were", () => {
    const project = tempProject();
    const kept = make(project, "task", "Keep the exporter");
    const closing = make(project, "task", "Close the importer");
    commit(project.root, "init");
    const git = (...args: string[]) => execFileSync("git", args, { cwd: project.root, encoding: "utf8" });

    writeFileSync(path.join(project.root, "code.ts"), "export const x = 1;\n");
    git("add", "code.ts");
    writeFileSync(path.join(project.root, "notes.txt"), "unstaged\n");
    const fresh = make(project, "task", "Add a viewer");
    finish(project, closing.id, "Importer done.");
    actions.log(project, kept.id, "Still going.");

    const dry = cli(project, ["commit", "--dry-run"]);
    expect(dry).toContain(`Created ${fresh.id}; closed ${closing.id}; updated ${kept.id}.`);
    expect(dry).not.toContain("code.ts");
    cli(project, ["commit", "--trailer", "Co-Authored-By: Someone <s@example.com>"], GIT_ENV);

    const message = git("log", "-1", "--format=%B");
    expect(message.split("\n")[0]).toBe(`Track work items (${fresh.id}, ${closing.id}, ${kept.id})`);
    expect(message).toContain("Co-Authored-By: Someone <s@example.com>");
    expect(
      git("show", "--name-only", "--format=", "HEAD")
        .trim()
        .split("\n")
        .every((f) => f.startsWith("work/")),
    ).toBe(true);
    expect(git("diff", "--cached", "--name-only").trim()).toBe("code.ts");
    expect(git("status", "--porcelain", "--", "notes.txt").trim()).toBe("?? notes.txt");
    expect(git("status", "--porcelain", "--", "work").trim()).toBe("");
    // Nothing to commit is an error.
    expect(fails(project, ["commit"], GIT_ENV)).not.toBe("");
  });

  it("leaves the index matching HEAD after a hook stages files, and takes a subject and body of its own", () => {
    const project = tempProject();
    const git = (...args: string[]) => execFileSync("git", args, { cwd: project.root, encoding: "utf8" });
    writeFileSync(path.join(project.root, "v.json"), '{"version":"1"}\n');
    writeFileSync(path.join(project.root, "staged.ts"), "export const a = 1;\n");
    commit(project.root, "init");
    const hook = path.join(project.root, ".git/hooks/pre-commit");
    writeFileSync(hook, `#!/bin/sh\nn=$(sed 's/[^0-9]//g' v.json); echo "{\\"version\\":\\"$((n+1))\\"}" > v.json; git add v.json\n`);
    chmodSync(hook, 0o755);
    writeFileSync(path.join(project.root, "staged.ts"), "export const a = 2;\n");
    git("add", "staged.ts");
    const item = make(project, "task", "Probe");
    cli(project, ["commit", "-m", "Record the probe", "--body", `Created ${item.id}.`, "--trailer", "Refs: x"], GIT_ENV);
    expect(git("log", "-1", "--format=%B").trim()).toBe(`Record the probe\n\nCreated ${item.id}.\n\nRefs: x`);
    expect(git("show", "HEAD:v.json").trim()).toBe('{"version":"2"}');
    expect(git("status", "--porcelain", "--", "v.json").trim()).toBe("");
    expect(git("show", "--name-only", "--format=", "HEAD")).not.toContain("staged.ts");
    expect(git("diff", "--cached", "--name-only").trim()).toBe("staged.ts");
  });
});

describe("search filters", () => {
  it("keeps only items of the given types and statuses", () => {
    const project = tempProject();
    mkdirSync(path.join(project.root, "docs"), { recursive: true });
    writeFileSync(path.join(project.root, "docs/pagination.md"), "# Pagination\n\nPagination pagination pagination of the results.\n");
    commit(project.root, "docs");
    const open = make(project, "task", "Paginate the search results");
    const done = make(project, "task", "Paginate the admin list");
    finish(project, done.id, "Paginated.");
    const refs = (args: string[]) => JSON.parse(cli(project, ["search", "paginate", "pagination", "--json", ...args])).map((h: { ref: string }) => h.ref);
    expect(refs([])).toContain("docs/pagination.md");
    expect(refs(["--status", "open"])).toEqual([open.id]);
    expect(refs(["--type", "issue", "--status", "open,done"]).sort()).toEqual([open.id, done.id].sort());
    expect(refs(["--type", "doc"])).toEqual(["docs/pagination.md"]);
  });
});
