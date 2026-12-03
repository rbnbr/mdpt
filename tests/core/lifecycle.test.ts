import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as actions from "../../src/core/actions.ts";
import { getSection } from "../../src/core/body.ts";
import { check } from "../../src/core/check.ts";
import { Project } from "../../src/core/project.ts";
import { renderShow } from "../../src/core/render.ts";
import { BUILTIN_KINDS, type Verb } from "../../src/core/schema.ts";
import type { Item } from "../../src/core/types.ts";
import { cli, fails, finish, make, TASK_FLAGS, tempProject } from "./helpers.ts";

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "A task", "An idea", as the messages write it. */
const A = (kind: string) => `${/^[aeiou]/.test(kind) ? "An" : "A"} ${kind}`;
/** The ID at the start of what a creating command printed. */
const createdId = (out: string) => /^(\S+) /.exec(out)![1]!;

describe("the create gate", () => {
  it("refuses every kind while a section required at create is empty, naming the section and its description", () => {
    const project = tempProject();
    let checked = 0;
    for (const def of BUILTIN_KINDS) {
      for (const section of def.sections) {
        if (section.generated || section.required !== "create" || section.key === "relevant-files") continue;
        const without = section.criteria ? { accept: [] } : section.list ? { options: [] } : { sections: { [section.key]: "  " } };
        const problem = section.criteria ? "needs at least 1 checkbox \\(--accept\\)" : section.list ? "needs at least 2 list entries" : "is empty";
        const expected = new RegExp(
          `^${A(def.kind)} needs these sections when it is created\\. Missing:\\n {2}- ${escape(section.heading)}: ${problem}\\n {6}${escape(section.description)}\\n.*mdpt template ${def.kind} lists every section and its flag\\.$`,
          "s",
        );
        expect(() => make(project, def.kind, `No ${section.key}`, without), `${def.kind} without ${section.key}`).toThrow(expected);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(30);
    expect(project.items()).toEqual([]);
    // With everything given, every kind is created in its initial status.
    for (const def of BUILTIN_KINDS) expect(make(project, def.kind, `A complete ${def.kind}`).status, def.kind).toBe(def.lifecycle.initial);
  });

  it("names every missing section at once and creates nothing", () => {
    const project = tempProject();
    const refused = fails(project, ["new", "bug", "Login rejects plus addresses", "--symptom", "Addresses with a + are refused."]);
    expect(refused).toMatch(/^mdpt: A bug needs these sections when it is created\. Missing:\n/);
    expect(refused.match(/^ {2}- [^\n]+/gm)).toEqual([
      "  - refs: at least one existing file or directory the item concerns (--ref PATH=REASON)",
      "  - Investigation: is empty",
      "  - Preferred fix direction: is empty",
      "  - Acceptance: needs at least 1 checkbox (--accept)",
    ]);
    expect(fails(project, ["new", "direction", "No interval", "--direction", "D", "--investigation", "I"])).toContain(
      "review_every: the review interval in days (--review-every N)",
    );
    expect(fails(project, ["new", "task", "  ", ...TASK_FLAGS])).toContain("A title is required");
    // No item is born finished.
    expect(fails(project, ["new", "task", "Born done", ...TASK_FLAGS, "--status", "done"])).toContain("mdpt new does not take --status.");
    expect(new Project(project.root).items()).toEqual([]);
    // A required section may hold only the reason why it has no more.
    expect(make(project, "task", "Reason only", { sections: { investigation: "Not investigated: trivial rename." } }).status).toBe("open");
  });

  it("refuses unknown kinds and the sections, criteria and options a kind does not have", () => {
    const project = tempProject();
    expect(fails(project, ["new"])).toContain("new KIND TITLE (kinds: goal, direction, milestone, task, feature, bug, experiment, note, idea, question, rule)");
    expect(fails(project, ["new", "epic", "Unknown"])).toContain('Unknown kind "epic". Kinds: goal, direction, milestone, task');
    expect(fails(project, ["new", "task", "Wrong flag", ...TASK_FLAGS, "--symptom", "S"])).toContain(
      'A task has no section "symptom". Its sections: Goal, Investigation, Scope',
    );
    expect(() => make(project, "task", "Generated", { sections: { related: "- x" } })).toThrow(/Related is written by mdpt/);
    expect(() => make(project, "task", "Log", { sections: { log: "- x" } })).toThrow(/Log is written by mdpt/);
    expect(() => make(project, "note", "Boxes", { accept: ["x"] })).toThrow(/A note has no criteria section; --accept does not apply/);
    expect(() => make(project, "task", "Options", { options: ["a", "b"] })).toThrow(/A task has no Options section; --option applies to a question/);
    expect(project.items()).toEqual([]);
  });

  it("needs a ref to an existing file or directory, with a reason, for a feature and a bug", () => {
    const project = tempProject();
    writeFileSync(path.join(project.root, "AGENTS.md"), "# Agents\n");
    const bug = { sections: { symptom: "S", investigation: "I", "preferred-fix-direction": "F" }, accept: ["A"] };
    expect(() => actions.newItem(project, "bug", "No ref", bug)).toThrow(
      /Missing:\n {2}- refs: at least one existing file or directory the item concerns \(--ref PATH=REASON\)\n {6}A path the work will create goes into Scope or Preferred fix direction instead\./,
    );
    expect(() => actions.newItem(project, "bug", "Missing file", { ...bug, refs: [{ path: "src/gone.ts", reason: "r" }] })).toThrow(
      /--ref src\/gone\.ts: src\/gone\.ts does not exist in the repository\. Refs point to existing files or directories/,
    );
    expect(() => actions.newItem(project, "bug", "Absolute", { ...bug, refs: [{ path: path.join(project.root, "AGENTS.md"), reason: "r" }] })).toThrow(
      /does not exist in the repository/,
    );
    expect(() => actions.newItem(project, "bug", "No reason", { ...bug, refs: [{ path: "AGENTS.md", reason: " " }] })).toThrow(
      /--ref AGENTS\.md needs a reason: --ref "AGENTS\.md=why this file matters"/,
    );
    expect(project.items()).toEqual([]);
    // A file, a file with a symbol and a directory all count; a task needs none.
    const refs = [
      { path: "AGENTS.md", reason: "the rules" },
      { path: "work", reason: "the tracker" },
      { path: "AGENTS.md#Work", reason: "one section" },
    ];
    expect(make(project, "feature", "With refs", { refs }).refs).toEqual(["AGENTS.md", "work", "AGENTS.md#Work"]);
    expect(make(project, "task", "No ref needed").refs).toEqual([]);
  });

  it("writes an item created through the CLI with one marked section per flag", () => {
    const project = tempProject();
    writeFileSync(path.join(project.root, "auth.ts"), "export function validateEmail() {}\n");
    const out = cli(project, [
      "new",
      "bug",
      "Login rejects plus addresses",
      "--symptom",
      "Addresses with a + are refused.",
      "--investigation",
      "No duplicate found.",
      "--fix",
      "Allow + in the local part.",
      "--accept",
      "Plus addresses sign in",
      "--accept",
      "Other addresses still work",
      "--ref",
      "auth.ts#validateEmail=validates the address",
      "--scope",
      "Login form only.",
      "--root-cause",
      "The pattern rejects +.",
    ]);
    expect(out).toMatch(/^\S+ created: work\/issues\//);
    const item = new Project(project.root).resolve(createdId(out));
    expect(item).toMatchObject({ type: "issue", kind: "bug", status: "open", refs: ["auth.ts#validateEmail"] });
    expect(item.body).toBe(
      "<!-- work:section symptom -->\n## Symptom\nAddresses with a + are refused.\n\n<!-- work:section investigation -->\n## Investigation\nNo duplicate found.\n\n<!-- work:section scope -->\n## Scope\nLogin form only.\n\n<!-- work:section root-cause -->\n## Root cause\nThe pattern rejects +.\n\n" +
        "<!-- work:section relevant-files -->\n## Relevant files\n- [auth.ts#validateEmail](../../auth.ts): validates the address\n\n<!-- work:section preferred-fix-direction -->\n## Preferred fix direction\nAllow + in the local part.\n\n<!-- work:section acceptance -->\n## Acceptance\n- [ ] Plus addresses sign in\n- [ ] Other addresses still work\n",
    );
    // A type names its default kind.
    expect(new Project(project.root).resolve(createdId(cli(project, ["new", "issue", "By type", ...TASK_FLAGS]))).kind).toBe("task");
  });

  it("creates ideas, questions, notes and rules through their aliases", () => {
    const project = tempProject();
    const idea = new Project(project.root).resolve(createdId(cli(project, ["idea", "Export the list as CSV", "--investigation", "No export yet."])));
    expect(idea).toMatchObject({ type: "note", kind: "idea", status: "new", source: "owner" });
    expect(getSection(idea.body, "idea")).toBe("Export the list as CSV");

    const out = cli(project, [
      "ask",
      "Which delimiter?",
      "--option",
      "Comma: the default",
      "--option",
      "Semicolon: for spreadsheets",
      "--recommend",
      "Comma.",
      "--investigation",
      "Both parse.",
      "--parent",
      idea.id,
    ]);
    const question = new Project(project.root).resolve(createdId(out));
    expect(out).toContain(`mdpt decide ${question.id} "ANSWER" --why "…"`);
    expect(question).toMatchObject({ type: "note", kind: "question", status: "proposed", parent: idea.id });
    expect(getSection(question.body, "options")).toBe("- Comma: the default\n- Semicolon: for spreadsheets");
    expect(getSection(question.body, "recommendation")).toBe("Comma.");

    const note = new Project(project.root).resolve(
      createdId(cli(project, ["note", "Cold start", "--note", "The first request takes 2 s.", "--investigation", "Measured twice.", "--tags", "perf,pitfall"])),
    );
    expect(note).toMatchObject({ type: "note", kind: "note", status: "current", tags: ["perf", "pitfall"] });

    const rule = new Project(project.root).resolve(
      createdId(
        cli(project, ["new", "rule", "Exports are deterministic", "--rule", "Same input, same bytes.", "--why", "Diffable.", "--investigation", "None yet."]),
      ),
    );
    expect(rule).toMatchObject({ type: "note", kind: "rule", status: "active" });
    expect(cli(project, ["rules"])).toContain(`${rule.id} ◆ Exports are deterministic — Same input, same bytes.`);
  });
});

describe("the start gate", () => {
  it("refuses to start while a section required at start is empty, also with --start at creation", () => {
    const project = tempProject();
    const experiment = make(project, "experiment", "Does caching help?");
    expect(() => actions.start(project, experiment.id)).toThrow(
      new RegExp(
        `^${experiment.id} cannot be started yet\\. Missing:\\n {2}- Protocol: is empty\\n.*Fill a section with mdpt edit ${experiment.id} --section NAME`,
        "s",
      ),
    );
    expect(project.resolve(experiment.id).started).toBeUndefined();
    expect(renderShow(project, project.resolve(experiment.id))).toContain("Before start: Protocol: is empty");
    actions.editSection(project, experiment.id, "Protocol", "Cache on and off; 20 runs each; metric: wall time.");
    const { item } = actions.start(project, experiment.id);
    expect(item.status).toBe("active");
    expect(item.started).toMatch(/^\d{4}-\d\d-\d\dT/);

    expect(() => make(project, "experiment", "Started at once", { start: true })).toThrow(/Missing:\n {2}- Protocol: is empty/);
    expect(make(project, "experiment", "Started with a protocol", { start: true, sections: { protocol: "P" } }).status).toBe("active");
    expect(() => make(project, "idea", "Never started", { start: true })).toThrow(
      /An idea is not started; --start applies to goal, task, feature, bug, experiment\./,
    );
  });

  it("refuses to start an item that lacks what its kind requires at create, until it is filled in", () => {
    const project = tempProject();
    // mdpt split creates parts with a title only.
    const parent = make(project, "task", "Big task", { priority: "high" });
    const [part, other] = actions.split(project, parent.id, ["Part A", "Part B"]);
    expect(project.resolve(part!.id)).toMatchObject({ kind: "task", parent: parent.id, priority: "high", status: "open" });
    const incomplete = () =>
      check(project, { quick: true })
        .filter((f) => f.code === "incomplete")
        .map((f) => `${f.level} ${f.message}`);
    expect(incomplete()).toContain(`warn ${part!.id} (task) lacks: Goal; Acceptance: needs at least 1 checkbox (--accept)`);
    expect(() => actions.start(project, part!.id)).toThrow(
      /cannot be started yet\. Missing:\n {2}- Goal: is empty\n.*\n {2}- Acceptance: needs at least 1 checkbox/s,
    );
    actions.editSection(project, part!.id, "Goal", "The first half.");
    actions.editSection(project, part!.id, "Acceptance", "- [ ] Half works");
    expect(actions.start(project, part!.id).item.status).toBe("active");
    expect(incomplete()).toEqual([expect.stringContaining(other!.id)]);
  });
});

describe("the close gate", () => {
  it("needs every criterion ticked or struck, an outcome, the sections required at close and no open children", () => {
    const project = tempProject();
    const bug = make(project, "bug", "Login rejects plus addresses", { accept: ["Plus addresses sign in", "Other addresses still work"] });
    const child = make(project, "task", "Relax the pattern", { parent: bug.id });
    make(project, "note", "A note never blocks", { parent: bug.id });
    make(project, "question", "An open question never blocks?", { parent: bug.id });
    actions.start(project, bug.id);
    actions.tick(project, bug.id, [1]);
    expect(() => actions.close(project, bug.id, {})).toThrow(
      `${bug.id} cannot be closed yet. Missing:\n  - open children: ${child.id} (close or drop them first)\n  - 1 open criterion:\n      2. Other addresses still work\n      Tick the met ones (mdpt tick ${bug.id} N); strike one that cannot be met with its reason (mdpt strike ${bug.id} N --reason "…").\n` +
        `  - --outcome is required: what came out of it, with evidence\n  - Root cause: is empty\n      Why the symptom occurs, with the evidence that confirms it.\nFill a section with mdpt edit ${bug.id} --section NAME "…" (a required section may hold only the reason why it has no more).`,
    );
    expect(renderShow(project, project.resolve(bug.id))).toContain("Before close: Root cause: is empty; 1 open criterion; 1 open child");
    finish(project, child.id);
    actions.tick(project, bug.id, [2]);
    actions.editSection(project, bug.id, "Root cause", "The pattern rejects +.");
    expect(() => actions.close(project, bug.id, { outcome: "  " })).toThrow(/^\S+ cannot be closed yet\. Missing:\n {2}- --outcome is required/);
    expect(() => actions.close(project, bug.id, { outcome: "Fixed.", verified: "maybe" })).toThrow(/--verified must be yes, no or partial/);
    expect(project.resolve(bug.id).status).toBe("active");

    const closed = actions.close(project, bug.id, { outcome: "Plus addresses sign in.\nEvidence: login test.", verified: "yes" });
    expect(closed).toMatchObject({ status: "done", verified: "yes" });
    expect(closed.closed).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(getSection(closed.body, "outcome")).toBe("Plus addresses sign in.\nEvidence: login test.");
    expect(() => actions.close(project, bug.id, { outcome: "Again." })).toThrow(/is already done; reopen it first/);
    // A successor is recorded.
    const task = make(project, "task", "Plain task");
    actions.tick(project, task.id, [1]);
    expect(actions.close(project, task.id, { outcome: "Done.", successor: bug.id })).toMatchObject({ status: "done", successor: bug.id });
  });

  it("has no --force: a criterion that cannot be met is struck with its reason", () => {
    const project = tempProject();
    const item = make(project, "task", "Two criteria", { accept: ["one", "two"] });
    cli(project, ["tick", item.id, "1"]);
    expect(fails(project, ["close", item.id, "--outcome", "x", "--force"])).toContain("mdpt close does not take --force.");
    expect(fails(project, ["close", item.id, "--outcome", "x"])).toContain("1 open criterion");
    cli(project, ["strike", item.id, "2", "--reason", "moved to a follow-up"]);
    expect(cli(project, ["close", item.id, "--outcome", "One is met; two moved."])).toContain(`${item.id} done.`);
  });

  it("does not hold an item closed by a hand edit to its template", () => {
    const project = tempProject();
    const item = make(project, "task", "Closed by hand");
    const file = path.join(project.root, item.file);
    writeFileSync(
      file,
      readFileSync(file, "utf8")
        .replace("status: open", "status: done")
        .replace(/<!-- work:section investigation -->\n## Investigation\n.*\n\n/, ""),
    );
    const findings = check(new Project(project.root), { quick: true });
    expect(findings.filter((f) => f.item === item.id && (f.level === "error" || f.code === "incomplete"))).toEqual([]);
  });

  it("closes a goal and a milestone only when what they group is resolved", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Faster search");
    const issue = make(project, "task", "Add a search index", { parent: goal.id });
    const milestone = make(project, "milestone", "0.2.0", { depends: [goal.id, issue.id] });
    actions.tick(project, goal.id, [1]);
    actions.tick(project, milestone.id, [1]);
    expect(() => actions.close(project, goal.id, { outcome: "x" })).toThrow(new RegExp(`open children: ${issue.id}`));
    expect(() => actions.close(project, milestone.id, { outcome: "Released." })).toThrow(
      new RegExp(`not reached: it still depends on ${goal.id}, ${issue.id}`),
    );
    finish(project, issue.id);
    expect(cli(project, ["triage"])).toMatch(new RegExp(`ready-to-close +${goal.id} all 1 children are resolved`));
    finish(project, goal.id);
    expect(cli(project, ["triage"])).toMatch(new RegExp(`ready-to-close +${milestone.id} everything it depends on is resolved`));
    expect(actions.close(project, milestone.id, { outcome: "Released as 0.2.0." }).status).toBe("done");
    // A dropped dependency counts as resolved.
    const later = make(project, "task", "Later");
    const next = make(project, "milestone", "0.3.0", { depends: [later.id] });
    actions.drop(project, later.id, "not needed");
    expect(finish(project, next.id, "Released.").status).toBe("done");
  });
});

/** Brings a fresh item of `kind` through `verb`; the refusals of inapplicable verbs surface as errors. */
function apply(project: Project, item: Item, verb: Verb): Item {
  switch (verb) {
    case "start":
      if (item.kind === "experiment") actions.editSection(project, item.id, "Protocol", "Fixed.");
      return actions.start(project, item.id).item;
    case "pause":
      return actions.pause(project, item.id, { reason: "Waiting for data.", next: "Rerun the load test." });
    case "close":
      if (item.kind === "idea") return actions.close(project, item.id, { reason: "Fits the roadmap." });
      if (item.kind === "question") return actions.close(project, item.id, { answer: "Option A.", reason: "Simpler." });
      if (item.kind === "bug") actions.editSection(project, item.id, "Root cause", "Found.");
      // What a kind requires at start is required at close too.
      if (item.kind === "experiment") actions.editSection(project, item.id, "Protocol", "Fixed.");
      if (getSection(item.body, ["acceptance", "exit-criteria"])) actions.tick(project, item.id, [1]);
      return actions.close(project, item.id, { outcome: "Done, with evidence." });
    case "drop":
      return actions.drop(project, item.id, "No longer needed.");
    case "reopen":
      actions.drop(project, item.id, "No longer needed.");
      return actions.reopen(project, item.id);
  }
}

describe("five verbs for every kind", () => {
  it("moves every kind through its lifecycle and refuses the verbs it does not have", () => {
    const work = { start: "active", pause: "paused", close: "done", drop: "dropped", reopen: "open" };
    const table: Record<string, Partial<Record<Verb, string>>> = {
      goal: work,
      task: work,
      feature: work,
      bug: work,
      experiment: work,
      milestone: { close: "done", drop: "dropped", reopen: "open" },
      direction: { pause: "paused", drop: "retired", reopen: "active" },
      idea: { pause: "parked", close: "adopted", drop: "declined", reopen: "new" },
      question: { close: "answered", drop: "rejected", reopen: "proposed" },
      rule: { drop: "superseded", reopen: "active" },
      note: { drop: "outdated", reopen: "current" },
    };
    const refusal: Record<Verb, string> = { start: "started", pause: "paused", close: "closed", drop: "dropped", reopen: "reopened" };
    expect(Object.keys(table).sort()).toEqual(BUILTIN_KINDS.map((k) => k.kind).sort());
    const project = tempProject({ git: false });
    for (const [kind, verbs] of Object.entries(table)) {
      for (const verb of ["start", "pause", "close", "drop", "reopen"] as Verb[]) {
        const item = make(project, kind, `${kind} to ${verb}`);
        const target = verbs[verb];
        if (target) {
          const changed = apply(project, item, verb);
          expect(changed.status, `${kind} ${verb}`).toBe(target);
          expect(changed.file, "the file never moves with the status").toBe(item.file);
          expect(Boolean(changed.closed), `${kind} ${verb} closed`).toBe(verb === "close" || verb === "drop");
        } else {
          expect(() => apply(project, item, verb), `${kind} ${verb}`).toThrow(
            new RegExp(`^${A(kind)} is not ${refusal[verb]}: ${item.id} takes ${Object.keys(verbs).join(", ")}\\.$`),
          );
          expect(project.resolve(item.id).status).toBe(item.status);
        }
      }
    }
    expect(check(project, { quick: true }).filter((f) => f.level === "error")).toEqual([]);
  });

  it("pauses work with a reason and the next step, and resumes it", () => {
    const project = tempProject();
    const item = make(project, "task", "Paused work", { start: true });
    expect(fails(project, ["pause", item.id, "--next", "n"])).toContain(`--reason is required: why ${item.id} is paused`);
    expect(fails(project, ["pause", item.id, "--reason", "Blocked by the API."])).toContain(`--next is required: the next step when ${item.id} is resumed`);
    expect(cli(project, ["pause", item.id, "--reason", "Blocked by the API.", "--next", "Rerun the load test."])).toBe(`${item.id} paused.\n`);
    const paused = new Project(project.root).resolve(item.id);
    expect(paused.status).toBe("paused");
    expect(getSection(paused.body, "log")).toMatch(/^- \d{4}-\d\d-\d\d \d\d:\d\d Paused: Blocked by the API\. Next: Rerun the load test\.$/);
    project.invalidate();
    expect(() => actions.reopen(project, item.id)).toThrow(/is paused, not finished; reopen applies to finished items/);
    expect(actions.start(project, item.id).item).toMatchObject({ status: "active", started: paused.started });
    // An open item can be paused too; a finished one cannot.
    expect(actions.pause(project, make(project, "task", "Not started yet").id, { reason: "r", next: "n" }).status).toBe("paused");
    finish(project, item.id);
    expect(() => actions.pause(project, item.id, { reason: "r", next: "n" })).toThrow(/is done\./);
    expect(() => actions.start(project, item.id)).toThrow(/is done; reopen it first/);
  });

  it("pauses a direction into its Reviews and brings it back with reopen", () => {
    const project = tempProject();
    const direction = make(project, "direction", "Keep pages fast");
    const paused = actions.pause(project, direction.id, { reason: "The team is on the release.", next: "Resume in January." });
    expect(paused.status).toBe("paused");
    expect(getSection(paused.body, "reviews")).toMatch(/Paused: The team is on the release\. Next: Resume in January\./);
    expect(getSection(paused.body, "log")).toBeUndefined();
    expect(actions.reopen(project, direction.id).status).toBe("active");
    actions.drop(project, direction.id, "The product moved on.");
    const back = actions.reopen(project, direction.id);
    expect(back.status).toBe("active");
    expect(back.closed).toBeUndefined();
    expect(getSection(back.body, "reviews")).toMatch(/Reopened \(was retired\)\.$/);
  });

  it("drops with a reason that lands where the kind keeps its result", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Goal with a child");
    const child = make(project, "task", "Child", { parent: goal.id });
    expect(fails(project, ["drop", child.id])).toContain("--reason is required");
    expect(() => actions.drop(project, goal.id, "not needed")).toThrow(new RegExp(`still has open children \\(${child.id}\\); close or drop them first`));
    actions.drop(project, child.id, "Superseded.");
    expect(() => actions.drop(project, child.id, "late")).toThrow(/already dropped; reopen it first/);
    expect(() => actions.close(project, child.id, { outcome: "late" })).toThrow(/already dropped; reopen it first/);
    for (const [kind, status, section, text] of [
      ["task", "dropped", "outcome", "Dropped: No longer needed."],
      ["direction", "retired", "outcome", "Retired: No longer needed."],
      ["idea", "declined", "disposition", "declined: No longer needed."],
      ["note", "outdated", "log", "Outdated: No longer needed."],
      ["rule", "superseded", "log", "Superseded: No longer needed."],
      ["question", "rejected", "log", "Rejected: No longer needed."],
    ] as const) {
      const dropped = actions.drop(project, make(project, kind, `A ${kind}`).id, "No longer needed.");
      expect(dropped.status, kind).toBe(status);
      expect(getSection(dropped.body, section), kind).toMatch(new RegExp(`(^|\\s)${escape(text)}$`));
    }
  });

  it("supersedes an older rule with the new rule that names it", () => {
    const project = tempProject();
    const old = make(project, "rule", "Push after every change");
    const fresh = make(project, "rule", "Push at milestones", { supersedes: [old.id] });
    expect(project.resolve(old.id)).toMatchObject({ status: "superseded", successor: fresh.id });
    expect(actions.reopen(project, old.id).status).toBe("active");
    expect(project.resolve(fresh.id).status).toBe("active");
  });

  it("reopens only finished items, into the kind's initial status, and logs what it was", () => {
    const project = tempProject();
    const item = make(project, "task", "Reopened task", { start: true });
    expect(() => actions.reopen(project, item.id)).toThrow(/is active, not finished/);
    const closed = finish(project, item.id, "First result.");
    expect(cli(project, ["reopen", item.id])).toBe(`${item.id} reopened.\n`);
    const reopened = new Project(project.root).resolve(item.id);
    expect(reopened).toMatchObject({ status: "open", started: closed.started });
    expect(reopened.closed).toBeUndefined();
    expect(getSection(reopened.body, "log")).toMatch(/Reopened \(was done\)\.$/);
    // The earlier outcome stays until the next close replaces it.
    expect(getSection(reopened.body, "outcome")).toBe("First result.");
    project.invalidate();
    expect(getSection(actions.close(project, item.id, { outcome: "Second result." }).body, "outcome")).toBe("Second result.");
  });

  it("parks, adopts, tries and declines an idea with the reason in its Disposition", () => {
    const project = tempProject();
    const target = make(project, "task", "CSV export");
    const idea = make(project, "idea", "Export the list as CSV");
    expect(() => actions.pause(project, idea.id, {})).toThrow(new RegExp(`--reason is required: why ${idea.id} is parked`));
    expect(getSection(actions.pause(project, idea.id, { reason: "After the release." }).body, "disposition")).toBe("parked: After the release.");
    expect(getSection(actions.reopen(project, idea.id).body, "log")).toMatch(/Reopened \(was parked\)\.$/);

    expect(() => actions.close(project, idea.id, { reason: "r", as: "declined" })).toThrow(
      /An idea is closed --as adopted or tried; decline it with mdpt drop, park it with mdpt pause/,
    );
    expect(() => actions.close(project, idea.id, { as: "adopted" })).toThrow(/--reason is required: what became of the idea/);
    const adopted = actions.close(project, idea.id, { reason: "Users asked for it.", into: target.id });
    expect(adopted).toMatchObject({ status: "adopted", related: [target.id] });
    expect(getSection(adopted.body, "disposition")).toMatch(new RegExp(`^adopted → \\[${target.id}\\]\\(\\.\\./issues/.*\\): Users asked for it\\.$`));

    const tried = make(project, "idea", "Export as Excel");
    expect(cli(project, ["close", tried.id, "--as", "tried", "--reason", "Too large a dependency."])).toBe(`${tried.id} tried.\n`);
    expect(getSection(new Project(project.root).resolve(tried.id).body, "disposition")).toBe("tried: Too large a dependency.");
  });

  it("changes statuses only through their verbs: mdpt set names the command", () => {
    const project = tempProject();
    const items = Object.fromEntries(["task", "idea", "question", "rule"].map((kind) => [kind, make(project, kind, `A ${kind}`)]));
    for (const [kind, status, command] of [
      ["task", "active", "start"],
      ["task", "done", "close"],
      ["idea", "parked", "pause"],
      ["rule", "superseded", "drop"],
      ["question", "answered", "decide"],
    ] as const) {
      const id = items[kind]!.id;
      expect(() => actions.setFields(project, id, [`status=${status}`])).toThrow(`mdpt set does not change statuses; use mdpt ${command} ${id}`);
    }
    expect(() => actions.setFields(project, items.task!.id, ["status=weird"])).toThrow(/no command leads a task to "weird"/);
    // Setting the status an item already has changes nothing.
    expect(actions.setFields(project, items.task!.id, ["status=open", "priority=high"])).toMatchObject({ status: "open", priority: "high" });
    expect(fails(project, ["set", items.task!.id, "status=done"])).toContain(`mdpt close ${items.task!.id}`);
  });

  it("changes the kind with mdpt set, keeping a status the new lifecycle has", () => {
    const project = tempProject();
    const task = make(project, "task", "Becomes a bug", { start: true });
    expect(actions.setFields(project, task.id, ["kind=bug"])).toMatchObject({ type: "issue", kind: "bug", status: "active", file: task.file });
    // The new kind's rules apply from now on: mdpt check lists what it lacks.
    expect(check(project, { quick: true }).find((f) => f.code === "incomplete" && f.item === task.id)?.message).toMatch(
      /\(bug\) lacks: refs: .*; Symptom; Preferred fix direction/,
    );
    const idea = make(project, "idea", "Becomes a task");
    expect(actions.setFields(project, idea.id, ["kind=task"])).toMatchObject({ kind: "task", status: "open", file: `work/issues/${path.basename(idea.file)}` });
    const done = finish(project, make(project, "task", "Done task").id);
    expect(() => actions.setFields(project, done.id, ["kind=idea"])).toThrow(/is done, which an idea cannot be; reopen it before changing its kind/);
    expect(() => actions.setFields(project, task.id, ["kind=epic"])).toThrow(/Unknown kind "epic"/);
  });
});

describe("decisions are answers to open questions", () => {
  it("decides only an open question, with the answer and its reason", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Faster search");
    const question = make(project, "question", "Which index?", { parent: goal.id });
    expect(cli(project, ["focus"])).toContain(`Waiting on owner:\n  ${question.id} ? Which index?`);
    expect(fails(project, ["close", question.id, "--outcome", "No."])).toContain(
      `An open question is closed with the owner's answer: mdpt decide ${question.id} "ANSWER" --why "…"`,
    );
    expect(fails(project, ["decide", question.id])).toContain('decide QUESTION "ANSWER" --why "…"');
    expect(fails(project, ["decide", question.id, "Full text"])).toContain("--why is required: the reason behind the answer");
    expect(fails(project, ["decide", goal.id, "Yes", "--why", "w"])).toContain(
      `${goal.id} is a goal, not a question. Only an open question can be decided: track one with mdpt ask "…" --parent ${goal.id}`,
    );
    expect(fails(project, ["decide", "Searches stay fast", "--why", "w"])).toMatch(
      /Only an open question can be decided, and "Searches stay fast" is no item\. Track the question first \(mdpt ask .*A standing rule is created with mdpt new rule/,
    );
    expect(cli(project, ["decide", question.id, "Full text", "--why", "Fewer moving parts."])).toBe(
      `${question.id} decided; ${goal.id} lists it under Decisions.\n`,
    );
    const answered = new Project(project.root).resolve(question.id);
    expect(answered.status).toBe("answered");
    expect(answered.closed).toBeTruthy();
    expect(getSection(answered.body, "answer")).toBe("Full text");
    expect(getSection(answered.body, "why")).toBe("Fewer moving parts.");
    expect(cli(project, ["focus"])).not.toContain("Waiting on owner");
    expect(fails(project, ["decide", question.id, "Trigram", "--why", "w"])).toContain(
      `${question.id} is already answered. To change the decision, ask again (mdpt ask "…" --related ${question.id})`,
    );
    // A rejected question is not open either; a reopened one can be decided anew.
    const rejected = make(project, "question", "Rejected question?");
    actions.drop(project, rejected.id, "No longer relevant.");
    expect(fails(project, ["decide", rejected.id, "Yes", "--why", "w"])).toContain("is already rejected");
    cli(project, ["reopen", question.id]);
    cli(project, ["decide", question.id, "--answer", "Trigram", "--why", "Typos matter."]);
    expect(getSection(new Project(project.root).resolve(question.id).body, "answer")).toMatch(/^Trigram/);
  });
});

describe("progress views", () => {
  it("prints the goal tree, the recap since a time and the session list", () => {
    const project = tempProject();
    cli(project, ["session", "start", "main", "--mission", "Lead"]);
    const goal = make(project, "goal", "Faster search");
    const issue = make(project, "task", "Add a search index", { parent: goal.id });
    const done = finish(project, make(project, "task", "Measure query times", { parent: goal.id }).id);
    make(project, "note", "Not in the tree", { parent: goal.id });
    expect(cli(project, ["list", "--tree"])).toBe(
      `${goal.id} ☐ goal  Faster search  1/2 items done · 0/1 criteria met\n  ${issue.id} ☐ task  Add a search index  0/1 criteria met\n  … 1 resolved\n`,
    );
    expect(cli(project, ["list", "--tree", "--all"])).toContain(`  ${done.id} ✔ task  Measure query times  1/1 criteria met`);
    expect(cli(project, ["list", "--tree", issue.id])).toBe(`${issue.id} ☐ task  Add a search index  0/1 criteria met\n`);
    const recap = cli(project, ["overview", "--since", "24h"]);
    expect(recap).toMatch(/^Recap since \d{4}-/);
    expect(recap).toMatch(new RegExp(`Closed:\\n {2}${done.id} ✔ Measure query times — Done; the test passes\\.`));
    expect(recap).toContain(`  ${issue.id} ☐ task  Add a search index`);
    expect(cli(project, ["session", "list"])).toMatch(/^▶ main · .* · 0 queued\n {4}Lead\n$/);
  });
});
