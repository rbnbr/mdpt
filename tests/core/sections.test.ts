import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as actions from "../../src/core/actions.ts";
import {
  appendToSection,
  assertNoMarker,
  criteria,
  getSection,
  hasMarker,
  mapCriteria,
  marker,
  parseBody,
  renderBody,
  sections,
  setSection,
} from "../../src/core/body.ts";
import { check } from "../../src/core/check.ts";
import { criteria as criteriaMet, progress, progressWords } from "../../src/core/graph.ts";
import { Project } from "../../src/core/project.ts";
import { guideTopics, renderGuide, renderShow } from "../../src/core/render.ts";
import { parse as parseYaml } from "yaml";
import { outdatedSkills, skills } from "../../src/core/agents.ts";
import { help } from "../../src/core/help.ts";
import { parseBlocks } from "../../src/web/markdown.tsx";
import { init } from "../../src/core/setup.ts";
import { BUILTIN_KINDS, BUILTIN_SCHEMA, buildSchema, LIFECYCLES, requiredAt } from "../../src/core/schema.ts";
import { CATALOGUE, sectionKey } from "../../src/core/sections.ts";
import { cli, fails, finish, make, tempProject } from "./helpers.ts";

const read = (project: Project, file: string) => readFileSync(path.join(project.root, file), "utf8");

/** Adds a `templates:` block to the project's configuration and reopens it. */
function withTemplates(project: Project, yaml: string): Project {
  const file = path.join(project.workDir, "config.yaml");
  writeFileSync(file, `${readFileSync(file, "utf8")}\ntemplates:\n${yaml}`);
  return new Project(project.root);
}

describe("schema: built-in kinds", () => {
  const kind = (name: string) => BUILTIN_SCHEMA.find(name)!;
  const required = (name: string, stage: "create" | "start" | "close", refs = false) =>
    requiredAt(kind(name), stage, refs)
      .filter((s) => !s.generated)
      .map((s) => s.key);

  it("has three types whose kinds select the lifecycle of the design's table", () => {
    const table = BUILTIN_KINDS.map((k) => `${k.type}/${k.kind}: ${k.lifecycle.statuses.join(", ")}`);
    expect(table).toEqual([
      "goal/goal: open, active, paused, done, dropped",
      "goal/direction: active, paused, retired",
      "goal/milestone: open, done, dropped",
      "issue/task: open, active, paused, done, dropped",
      "issue/feature: open, active, paused, done, dropped",
      "issue/bug: open, active, paused, done, dropped",
      "issue/experiment: open, active, paused, done, dropped",
      "note/note: current, outdated",
      "note/idea: new, adopted, tried, declined, parked",
      "note/question: proposed, answered, rejected",
      "note/rule: active, superseded",
    ]);
    for (const k of BUILTIN_KINDS) {
      expect(k.lifecycle.initial, k.kind).toBe(k.lifecycle.statuses[0]);
      // Every section of every kind is known to the catalogue and carries a description.
      for (const s of k.sections) expect(s.description, `${k.kind}.${s.key}`).toBeTruthy();
    }
    // The default kind of each type, and the fallback for a kind the schema does not know.
    expect(BUILTIN_SCHEMA.of({ type: "issue" }).kind).toBe("task");
    expect(BUILTIN_SCHEMA.of({ type: "goal" }).kind).toBe("goal");
    expect(BUILTIN_SCHEMA.of({ type: "note" }).kind).toBe("note");
    expect(BUILTIN_SCHEMA.of({ type: "issue", kind: "chore" }).kind).toBe("task");
    expect(BUILTIN_SCHEMA.of({ type: "note", kind: "bug" }).kind).toBe("note");
    expect(BUILTIN_SCHEMA.find("chore")).toBeUndefined();
  });

  it("requires the sections of the design's templates at create, start and close", () => {
    expect(required("task", "create")).toEqual(["goal", "investigation", "acceptance"]);
    expect(required("task", "create", true)).toEqual(["goal", "investigation", "relevant-files", "acceptance"]);
    expect(required("task", "close")).toEqual(["goal", "investigation", "acceptance", "outcome"]);
    expect(required("feature", "create")).toEqual(["goal", "investigation", "scope", "relevant-files", "preferred-fix-direction", "acceptance"]);
    expect(required("bug", "create")).toEqual(["symptom", "investigation", "relevant-files", "preferred-fix-direction", "acceptance"]);
    expect(required("bug", "close")).toEqual(["symptom", "investigation", "root-cause", "relevant-files", "preferred-fix-direction", "acceptance", "outcome"]);
    expect(required("experiment", "create")).toEqual(["goal", "hypothesis", "investigation", "acceptance"]);
    expect(required("experiment", "start")).toEqual(["goal", "hypothesis", "investigation", "protocol", "acceptance"]);
    expect(required("goal", "create")).toEqual(["goal", "investigation", "exit-criteria"]);
    expect(required("milestone", "create")).toEqual(["goal", "investigation", "exit-criteria"]);
    expect(required("direction", "create")).toEqual(["direction", "investigation"]);
    expect(required("note", "create")).toEqual(["note", "investigation"]);
    expect(required("idea", "create")).toEqual(["idea", "investigation"]);
    expect(required("question", "create")).toEqual(["question", "options", "recommendation", "investigation"]);
    expect(required("rule", "create")).toEqual(["rule", "why", "investigation"]);
    expect(BUILTIN_KINDS.filter((k) => k.refsRequired).map((k) => k.kind)).toEqual(["feature", "bug"]);
  });

  it("maps headings and their aliases to the catalogue's keys", () => {
    expect(new Set(CATALOGUE.map((s) => s.key)).size).toBe(CATALOGUE.length);
    expect(sectionKey("Preferred fix direction")).toBe("preferred-fix-direction");
    expect(sectionKey("## Fix direction")).toBe("preferred-fix-direction");
    expect(sectionKey("Problem")).toBe("symptom");
    expect(sectionKey("Done when")).toBe("acceptance");
    expect(sectionKey("root-cause")).toBe("root-cause");
    expect(sectionKey("Rollout plan")).toBe("rollout-plan");
  });
});

describe("schema: project templates", () => {
  it("changes the sections of a built-in kind", () => {
    const schema = buildSchema({
      bug: {
        sections: {
          scope: { required: "create" },
          symptom: { heading: "Observed behaviour" },
          reproduction: { heading: "Reproduction", description: "Exact steps and the observed output.", required: "create", after: "symptom" },
          "preferred-fix-direction": { required: "optional" },
          "root-cause": false,
        },
      },
    });
    expect(schema.problems).toEqual([]);
    const bug = schema.find("bug")!;
    expect(bug.builtin).toBe(true);
    expect(bug.sections.map((s) => s.key).slice(0, 4)).toEqual(["symptom", "reproduction", "investigation", "scope"]);
    expect(bug.sections.find((s) => s.key === "symptom")).toMatchObject({ heading: "Observed behaviour", required: "create" });
    expect(bug.sections.find((s) => s.key === "scope")?.required).toBe("create");
    expect(bug.sections.find((s) => s.key === "preferred-fix-direction")?.required).toBeUndefined();
    expect(bug.sections.some((s) => s.key === "root-cause")).toBe(false);
    // The built-in definition is not changed by a project's override.
    expect(BUILTIN_SCHEMA.find("bug")!.sections.some((s) => s.key === "reproduction")).toBe(false);
  });

  it("adds a project kind with like:, or with a type alone", () => {
    const schema = buildSchema({
      spike: { like: "task", purpose: "A time-boxed exploration.", sections: { timebox: { description: "How long it may take.", required: "start" } } },
      pitfall: { type: "note", purpose: "A trap to avoid." },
      release: { like: "milestone" },
      audit: { like: "task", refs: "required" },
    });
    expect(schema.problems).toEqual([]);
    const spike = schema.find("spike")!;
    expect(spike).toMatchObject({ type: "issue", builtin: false, purpose: "A time-boxed exploration.", lead: "goal", refsRequired: false });
    expect(spike.lifecycle).toBe(LIFECYCLES.work);
    // A new section sits before the outcome and the sections mdpt writes.
    const keys = spike.sections.map((s) => s.key);
    expect(keys.indexOf("timebox")).toBe(keys.indexOf("outcome") - 1);
    expect(requiredAt(spike, "start", false).map((s) => s.key)).toContain("timebox");
    expect(requiredAt(spike, "create", false).map((s) => s.key)).not.toContain("timebox");
    expect(schema.find("pitfall")).toMatchObject({ type: "note", lead: "note" });
    expect(schema.find("pitfall")!.lifecycle).toBe(LIFECYCLES.note);
    expect(schema.find("release")!.lifecycle).toBe(LIFECYCLES.milestone);
    expect(schema.find("audit")!.refsRequired).toBe(true);
    expect(schema.kinds.map((k) => k.kind).slice(-4)).toEqual(["spike", "pitfall", "release", "audit"]);
    expect(schema.of({ type: "issue", kind: "spike" }).kind).toBe("spike");
  });

  it("reports every problem in templates: and keeps the built-in kinds usable", () => {
    const schema = buildSchema({
      alpha: { like: "nope" },
      beta: {},
      gamma: { type: "epic" },
      bug: { type: "note" },
      task: { lifecycle: "idea" },
      delta: { like: "task", lifecycle: "forever" },
      feature: { sections: { scope: { required: "sometimes" }, related: false, log: false, extra: { required: "create" } } },
    });
    expect(schema.problems).toEqual([
      'templates.alpha.like names the unknown kind "nope"',
      'templates.beta is a new kind and needs "like: KIND" or a type (goal, issue or note)',
      "templates.gamma.type must be goal, issue or note",
      "templates.bug.type cannot change the type of the built-in kind bug",
      "templates.task.lifecycle must be one of work, milestone, ongoing, note, idea, question, rule and cannot change for a built-in kind",
      "templates.delta.lifecycle must be one of work, milestone, ongoing, note, idea, question, rule",
      "templates.feature.sections.scope.required must be create, start, close or optional",
      "templates.feature.sections.related: related is written by mdpt and cannot be removed",
      "templates.feature.sections.log: log is written by mdpt and cannot be removed",
      "templates.feature.sections.extra needs a description",
    ]);
    for (const name of ["alpha", "beta", "gamma", "delta"]) expect(schema.find(name)).toBeUndefined();
    expect(schema.find("bug")!.type).toBe("issue");
    expect(schema.find("task")!.lifecycle).toBe(LIFECYCLES.work);
    expect(schema.find("feature")!.sections.some((s) => s.key === "related")).toBe(true);
  });

  it("applies a project's templates to new items, the gates, the flags and the views", () => {
    const project = withTemplates(
      tempProject(),
      '  bug:\n    sections:\n      symptom: { heading: Observed behaviour }\n      reproduction: { heading: Reproduction, description: "Exact steps and the observed output.", required: create, after: symptom }\n  spike:\n    like: task\n    purpose: A time-boxed exploration.\n    sections:\n      timebox: { heading: Time box, description: "How long it may take.", required: start }\n',
    );
    expect(check(project, { quick: true }).filter((f) => f.code === "templates")).toEqual([]);
    // The override: the new section is required and named in the refusal with its description.
    expect(() => make(project, "bug", "Login fails", { sections: { reproduction: "" } })).toThrow(
      /Reproduction: is empty\n +Exact steps and the observed output\./,
    );
    const bug = make(project, "bug", "Login fails", { sections: { reproduction: "Sign in with a + address." } });
    expect(bug.body).toMatch(/^<!-- work:section symptom -->\n## Observed behaviour\nObserved behaviour of Login fails\.\n/);
    // In the file a project's section follows the built-in ones (the catalogue's order); the template's order shows in mdpt show.
    expect(parseBody(bug.body).parts.map((p) => p.key)).toEqual([
      "symptom",
      "investigation",
      "relevant-files",
      "preferred-fix-direction",
      "acceptance",
      "reproduction",
    ]);
    expect(bug.body).toContain("<!-- work:section reproduction -->\n## Reproduction\nSign in with a + address.");
    expect(renderShow(project, bug)).toMatch(/## Observed behaviour\n.*\n\n## Reproduction\nSign in with a \+ address\.\n\n## Investigation/);
    // The project kind: created by its name with a flag per section, gated at start, grouped in the index.
    const out = cli(project, [
      "new",
      "spike",
      "Try the new allocator",
      "--goal",
      "Know whether it is faster.",
      "--investigation",
      "Nothing measured yet.",
      "--accept",
      "Numbers recorded",
    ]);
    const spike = new Project(project.root).resolve(/^(\S+) created/.exec(out)![1]!);
    expect(spike).toMatchObject({ type: "issue", kind: "spike", status: "open" });
    expect(spike.file).toMatch(/^work\/issues\//);
    expect(fails(project, ["start", spike.id])).toMatch(/cannot be started yet\. Missing:\n {2}- Time box: is empty\n +How long it may take\./);
    cli(project, ["edit", spike.id, "--section", "Time box", "Two days."]);
    expect(cli(project, ["start", spike.id])).toContain(`${spike.id} active`);
    expect(new Project(project.root).resolve(spike.id).body).toContain("<!-- work:section timebox -->\n## Time box\nTwo days.");
    const withFlag = cli(project, ["new", "spike", "Second spike", "--goal", "G", "--investigation", "I", "--accept", "A", "--timebox", "One day."]);
    expect(new Project(project.root).resolve(/^(\S+) created/.exec(withFlag)![1]!).body).toContain("## Time box\nOne day.");
    expect(read(project, "work/issues/README.md")).toMatch(/### bug \(1\)[\s\S]*### spike \(2\)/);
    expect(cli(project, ["template"])).toContain("spike       A time-boxed exploration.  [open, active, paused, done, dropped] (project kind)");
    expect(cli(project, ["template", "spike"])).toMatch(/Time box — required at start · --timebox\n +How long it may take\./);
    expect(cli(project, ["template", "bug"])).toContain("Observed behaviour — required at create · --symptom");
  });

  it("reports template problems as check errors", () => {
    const project = withTemplates(tempProject(), "  sprint:\n    like: cycle\n  task:\n    sections:\n      related: false\n");
    const findings = check(project, { quick: true }).filter((f) => f.code === "templates");
    expect(findings.map((f) => `${f.level} ${f.message}`)).toEqual([
      'error work/config.yaml: templates.sprint.like names the unknown kind "cycle"',
      "error work/config.yaml: templates.task.sections.related: related is written by mdpt and cannot be removed",
    ]);
    // An error makes mdpt check exit with 1.
    expect(() => cli(project, ["check", "--quick"])).toThrow();
    // The built-in kinds stay usable.
    expect(make(project, "task", "Still works").kind).toBe("task");
  });
});

describe("guides, help and skills follow the schema", () => {
  it("writes skills whose frontmatter Claude Code and Codex can read: valid YAML with the folder's name and a description", () => {
    for (const [name, text] of Object.entries(skills())) {
      const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1];
      const fields = parseYaml(frontmatter ?? "") as Record<string, unknown>;
      expect(Object.keys(fields)).toEqual(["name", "description"]);
      expect(fields.name).toBe(name);
      expect(String(fields.description).length).toBeGreaterThan(50);
      expect(String(fields.description).length).toBeLessThanOrEqual(1024);
      expect(text.split("\n").length).toBeLessThan(500);
    }
  });

  const SPIKE =
    '  spike:\n    like: task\n    purpose: A time-boxed exploration.\n    sections:\n      timebox: { heading: Time box, description: "How long it may take.", required: start }\n';

  it("fills the guides' generated parts from the built-in kinds", () => {
    for (const topic of guideTopics()) expect(renderGuide(topic), topic).not.toContain("work:generate");
    const items = renderGuide("items");
    for (const k of BUILTIN_KINDS) expect(items).toContain(`| \`${k.kind}\` | ${k.type} | ${k.purpose} | ${k.lifecycle.statuses.join(", ")} |`);
    expect(items).toContain("- **Root cause** (`--root-cause`; bug: close): Why the symptom occurs");
    expect(items).toContain("- **Acceptance** (`--accept`, repeatable; task, feature, bug, experiment: create): Verifiable criteria");
    expect(items).toContain("At least one ref at create: `feature`, `bug`.");
    expect(items).toContain("| `close` | done | done | – | – | adopted or tried (`--as`) | answered (`mdpt decide`) | – |");
    const issue = renderGuide("issue");
    expect(issue).toContain("- `bug`: Behaviour that deviates from the intended one.");
    expect(issue).not.toContain("- `idea`:");
    expect(() => renderGuide("nope")).toThrow(/No guide "nope"/);
  });

  it("takes a project's kinds and sections into the guides, help and skills, and reports installed skills it outdated", () => {
    const dir = tempProject().root;
    init(dir, { skills: true });
    const before = new Project(dir);
    expect(outdatedSkills(dir)).toEqual([]);
    expect(renderGuide("items", before.schema)).not.toContain("spike");
    expect(help(before.schema)).not.toContain("--timebox");

    const project = withTemplates(before, SPIKE);
    const items = renderGuide("items", project.schema);
    expect(items).toContain("| `spike` | issue | A time-boxed exploration. | open, active, paused, done, dropped |");
    expect(items).toContain("- **Time box** (`--timebox`; spike: start): How long it may take.");
    expect(items).toMatch(/\| Command \| `goal`, `task`, `feature`, `bug`, `experiment`, `spike` \|/);
    expect(renderGuide("issue", project.schema)).toContain("- `spike`: A time-boxed exploration.");
    const reference = help(project.schema);
    expect(reference).toMatch(/issue: task\|feature\|bug\|experiment\|spike/);
    expect(reference).toContain("--timebox");
    const installed = skills(project.schema);
    expect(installed.mdpt).toContain("--timebox");
    expect(installed["mdpt-issue"]).toContain("- `spike`: A time-boxed exploration.");
    expect(skills()["mdpt-issue"]).not.toContain("spike");
    // Through the CLI: inside the project the guide and help show the project's kinds, outside the built-in ones.
    expect(cli(project, ["guide", "items"])).toContain("`spike`");
    expect(cli(project, ["help"])).toContain("--timebox");
    // The installed skills are outdated until mdpt init runs again.
    expect(outdatedSkills(dir).sort()).toEqual([
      ".agents/skills/mdpt-issue/SKILL.md",
      ".agents/skills/mdpt/SKILL.md",
      ".claude/skills/mdpt-issue/SKILL.md",
      ".claude/skills/mdpt/SKILL.md",
    ]);
    expect(check(project, { quick: true }).find((f) => f.code === "skills")).toMatchObject({ level: "warn" });
    init(dir, {});
    expect(outdatedSkills(dir)).toEqual([]);
    expect(read(project, ".claude/skills/mdpt-issue/SKILL.md")).toContain("- `spike`: A time-boxed exploration.");
    expect(check(new Project(dir), { quick: true }).find((f) => f.code === "skills")).toBeUndefined();
  });
});

describe("mdpt template", () => {
  it("lists the kinds and prints one kind with its sections, flags and descriptions", () => {
    const project = tempProject();
    const kinds = cli(project, ["template"]);
    expect(kinds).toMatch(/^Kinds \(mdpt new KIND TITLE; mdpt template KIND shows the sections\):\ngoal:\n {2}goal /);
    for (const k of BUILTIN_KINDS) expect(kinds).toContain(`  ${k.kind.padEnd(11)} ${k.purpose}  [${k.lifecycle.statuses.join(", ")}]`);
    expect(kinds.indexOf("issue:")).toBeLessThan(kinds.indexOf("note:"));

    const bug = cli(project, ["template", "bug"]);
    expect(bug).toContain("bug (issue) — Behaviour that deviates from the intended one.");
    expect(bug).toContain("Statuses: open, active, paused, done, dropped · commands: start, pause, close, drop, reopen");
    expect(bug).toContain("Refs: at least one existing file or directory at create (--ref PATH=REASON, repeatable).");
    expect(bug).toContain("  Root cause — required at close · --root-cause\n");
    expect(bug).toContain("  Acceptance — required at create · --accept (repeatable)\n");
    expect(bug).toContain("  Scope — optional · --scope\n");
    expect(bug).toContain("  Related — generated by mdpt\n");
    for (const s of BUILTIN_SCHEMA.find("bug")!.sections) expect(bug).toContain(`      ${s.description}`);
    expect(cli(project, ["template", "experiment"])).toContain("  Protocol — required at start · --protocol");
    expect(cli(project, ["template", "direction"])).toContain("Review interval: required at create (--review-every DAYS).");
    // A type names its default kind; an unknown kind lists the kinds.
    expect(cli(project, ["template", "issue"])).toMatch(/^task \(issue\)/);
    expect(fails(project, ["template", "epic"])).toContain('Unknown kind "epic". Kinds: goal, direction');
    expect(JSON.parse(cli(project, ["template", "bug", "--json"]))).toMatchObject({ kind: "bug", type: "issue", refsRequired: true });
    expect(JSON.parse(cli(project, ["template", "--json"])).length).toBe(BUILTIN_KINDS.length);
  });
});

describe("marked sections", () => {
  const marked =
    "<!-- work:section goal -->\n## Goal\nShip it.\n\n## Not a section\nStill the goal.\n\n<!-- work:section acceptance -->\n## Acceptance\n- [x] one\n- [ ] two\n\n<!-- work:generated related -->\n## Related\n- Parent: [P](p.md)\n\n<!-- work:section log -->\n## Log\n- 2026-10-01 started\n";

  it("splits a body only at markers, so a ## line in typed text stays text", () => {
    const body = parseBody(marked);
    expect(body.marked).toBe(true);
    expect(body.parts.map((p) => [p.key, p.heading, p.generated])).toEqual([
      ["goal", "Goal", false],
      ["acceptance", "Acceptance", false],
      ["related", "Related", true],
      ["log", "Log", false],
    ]);
    expect(getSection(marked, "goal")).toBe("Ship it.\n\n## Not a section\nStill the goal.");
    expect(getSection(marked, "Not a section")).toBeUndefined();
    expect(getSection(marked, ["acceptance", "exit-criteria"])).toBe("- [x] one\n- [ ] two");
    expect(getSection(marked, "Log")).toBe("- 2026-10-01 started");
    expect(sections(marked).length).toBe(4);
    // Parsing and writing a marked body changes nothing.
    expect(renderBody(body)).toBe(marked);
    expect(renderBody(parseBody(marked.replace(/\n/g, "\r\n")))).toBe(marked);
  });

  it("keeps the heading a file gives a section, and the text before the first marker", () => {
    const text =
      "Lead-in text.\n\n<!-- work:section symptom -->\n## Observed behaviour\nRefused.\n\n<!-- work:section rollout-plan -->\n## Rollout plan\nStaff first.\n\n<!-- work:section scope -->\nNo heading line here.\n";
    const body = parseBody(text);
    expect(body.preamble).toBe("Lead-in text.");
    expect(body.parts.map((p) => [p.key, p.heading, p.content])).toEqual([
      ["symptom", "Observed behaviour", "Refused."],
      ["rollout-plan", "Rollout plan", "Staff first."],
      ["scope", "Scope", "No heading line here."],
    ]);
    expect(getSection(text, "Symptom")).toBe("Refused.");
    expect(renderBody(body)).toBe(
      "Lead-in text.\n\n<!-- work:section symptom -->\n## Observed behaviour\nRefused.\n\n<!-- work:section rollout-plan -->\n## Rollout plan\nStaff first.\n\n<!-- work:section scope -->\n## Scope\nNo heading line here.\n",
    );
  });

  it("reads a body without markers at its level-2 headings and maps the headings that mean a section", () => {
    const plain =
      "Intro.\n\n## Problem\nIt diverges.\n\n### Detail\nStill the problem.\n\n```\n## not a heading\n```\n\n## Done when\n- [ ] holds\n\n## Rollout plan\nFree text.\n\n## Related\n- old\n";
    const body = parseBody(plain);
    expect(body.marked).toBe(false);
    expect(body.preamble).toBe("Intro.");
    expect(body.parts.map((p) => [p.key, p.heading, p.generated])).toEqual([
      ["symptom", "Problem", false],
      ["acceptance", "Done when", false],
      ["rollout-plan", "Rollout plan", false],
      ["related", "Related", true],
    ]);
    expect(getSection(plain, "symptom")).toBe("It diverges.\n\n### Detail\nStill the problem.\n\n```\n## not a heading\n```");
    // Writing it marks every section, with the heading it had.
    expect(renderBody(body)).toContain("<!-- work:section symptom -->\n## Problem\nIt diverges.");
    expect(renderBody(body)).toContain("<!-- work:generated related -->\n## Related\n- old");
    expect(parseBody(renderBody(body)).marked).toBe(true);
  });

  it("writes no empty sections and places a new one in the catalogue's order", () => {
    expect(
      renderBody({
        preamble: "",
        marked: true,
        parts: [
          { key: "goal", heading: "Goal", generated: false, content: "" },
          { key: "log", heading: "Log", generated: false, content: "  \n" },
        ],
      }),
    ).toBe("");
    let body = setSection("", "Outcome", "It shipped.");
    body = setSection(body, "log", "- entry");
    body = setSection(body, "goal", "Ship it.");
    body = setSection(body, "Preferred fix direction", "Anchor it.");
    body = setSection(body, "Rollout plan", "Custom section.");
    body = setSection(body, "related", "- Parent: x");
    body = setSection(body, "investigation", "Checked.");
    expect(parseBody(body).parts.map((p) => p.key)).toEqual(["goal", "investigation", "preferred-fix-direction", "rollout-plan", "outcome", "related", "log"]);
    expect(body).toContain(`${marker("related", true)}\n## Related\n- Parent: x`);
    expect(body).toContain("<!-- work:section rollout-plan -->\n## Rollout plan\nCustom section.");
    // Replacing keeps the place; emptying removes the section and its heading.
    body = setSection(body, "Goal", "Ship it well.");
    expect(body.startsWith("<!-- work:section goal -->\n## Goal\nShip it well.\n\n<!-- work:section investigation -->")).toBe(true);
    body = setSection(body, "investigation", "");
    expect(body).not.toContain("Investigation");
    expect(setSection("", "goal", "   ")).toBe("");
    body = appendToSection(body, "log", "- second");
    expect(getSection(body, "log")).toBe("- entry\n- second");
    expect(getSection(appendToSection("", "Log", "- first"), "log")).toBe("- first");
    // A heading option names the visible heading of a section.
    expect(setSection("", "symptom", "Refused.", { heading: "Observed behaviour" })).toBe("<!-- work:section symptom -->\n## Observed behaviour\nRefused.\n");
  });

  it("recognises marker lines in typed text", () => {
    expect(hasMarker("plain text\n## Heading")).toBe(false);
    expect(hasMarker("text\n<!-- work:section goal -->\n## Goal")).toBe(true);
    expect(hasMarker("  <!--work:generated related -->")).toBe(true);
    expect(hasMarker("<!-- a comment -->\nmentions work:section in a sentence")).toBe(false);
    expect(() => assertNoMarker("fine")).not.toThrow();
    expect(() => assertNoMarker("x\n<!-- work:section log -->", "Goal")).toThrow(/Goal contains a section marker .*markers are written by mdpt only/);
  });

  it("keeps a heading typed into a section as text through every later write, and writes no empty section", () => {
    const project = tempProject();
    const item = make(project, "task", "Tidy the login form", { sections: { goal: "One form.\n\n## Why now\nBecause.", scope: "" } });
    expect(getSection(item.body, "goal")).toBe("One form.\n\n## Why now\nBecause.");
    expect(getSection(item.body, "Why now")).toBeUndefined();
    expect(read(project, item.file)).not.toMatch(/## (Scope|Outcome|Log|Related|Decisions)/);
    actions.log(project, item.id, "Looked at it.");
    actions.editSection(project, item.id, "Scope", "Only the form.\n## Out of scope\nThe API.");
    const body = project.resolve(item.id).body;
    expect(parseBody(body).parts.map((p) => p.key)).toEqual(["goal", "investigation", "scope", "acceptance", "log"]);
    expect(getSection(body, "scope")).toBe("Only the form.\n## Out of scope\nThe API.");
    expect(renderShow(project, project.resolve(item.id))).toContain("## Goal\nOne form.\n\n## Why now\nBecause.");
  });

  it("refuses typed text that contains a marker, in every command that takes text", () => {
    const project = tempProject();
    writeFileSync(path.join(project.root, "AGENTS.md"), "# Agents\n");
    const sneaky = "Fine.\n<!-- work:section outcome -->\n## Outcome\nDone already.";
    expect(() => make(project, "task", "Sneaky goal", { sections: { goal: sneaky } })).toThrow(/Goal contains a section marker/);
    expect(() => make(project, "task", "Sneaky body", { body: sneaky })).toThrow(/--body contains a section marker/);
    expect(project.items()).toEqual([]);
    const item = make(project, "task", "Honest", { accept: ["one", "two"] });
    const before = read(project, item.file);
    expect(() => actions.editSection(project, item.id, "Scope", sneaky)).toThrow(/section marker/);
    expect(() => actions.log(project, item.id, sneaky)).toThrow(/section marker/);
    expect(() => actions.pause(project, item.id, { reason: sneaky, next: "n" })).toThrow(/section marker/);
    expect(() => actions.drop(project, item.id, sneaky)).toThrow(/section marker/);
    expect(() => actions.strike(project, item.id, [1], { reason: "<!-- work:generated related -->" })).toThrow(/section marker/);
    expect(() => actions.setFields(project, item.id, [`refs+=AGENTS.md=${sneaky}`])).toThrow(/section marker/);
    actions.tick(project, item.id, [1, 2]);
    expect(() => actions.close(project, item.id, { outcome: sneaky })).toThrow(/section marker/);
    expect(
      read(project, item.file)
        .replace(/- \[x\]/g, "- [ ]")
        .replace(/^updated:.*$/m, ""),
    ).toBe(before.replace(/^updated:.*$/m, ""));
    expect(fails(project, ["edit", item.id, "--section", "Scope", sneaky])).toContain("contains a section marker");
    expect(fails(project, ["new", "task", "From the CLI", "--goal", sneaky, "--investigation", "I", "--accept", "A"])).toContain(
      "Goal contains a section marker",
    );
  });

  it("keeps sections outside the template with their text and heading", () => {
    const project = tempProject();
    const item = make(project, "task", "Custom sections", { body: "## Rollout plan\nStaff first.\n\n## Goal\nMore on the goal." });
    expect(getSection(item.body, "goal")).toBe("Goal of Custom sections.\n\nMore on the goal.");
    expect(item.body).toContain("<!-- work:section rollout-plan -->\n## Rollout plan\nStaff first.");
    // It sits after the kind's authored sections and before the outcome and the log.
    finish(project, item.id);
    actions.log(project, item.id, "Done.");
    expect(parseBody(project.resolve(item.id).body).parts.map((p) => p.key)).toEqual(["goal", "investigation", "acceptance", "rollout-plan", "outcome", "log"]);
    expect(check(project, { quick: true }).filter((f) => f.level === "error")).toEqual([]);
  });
});

describe("criteria: ticked, open and struck", () => {
  it("parses checkboxes and struck criteria with their reason", () => {
    const text =
      "Intro line\n- [x] one\n- [ ] two\n* [X] three\n- [ ] ~~four~~ (dropped: moved to csv-4k2d)\n- [ ] ~~five~~\n- plain list line\n  - [ ] nested";
    expect(criteria(text)).toEqual([
      { text: "one", done: true, struck: false },
      { text: "two", done: false, struck: false },
      { text: "three", done: true, struck: false },
      { text: "four", done: false, struck: true, reason: "moved to csv-4k2d" },
      { text: "five", done: false, struck: true, reason: undefined },
      { text: "nested", done: false, struck: false },
    ]);
    expect(criteria(undefined)).toEqual([]);
    const mapped = mapCriteria(text, (box, n) =>
      n === 2
        ? { ...box, done: true }
        : n === 3
          ? { text: box.text, done: false, struck: true, reason: "not needed" }
          : n === 4
            ? { text: box.text, done: false, struck: false }
            : undefined,
    );
    expect(mapped.count).toBe(6);
    expect(mapped.text).toBe(
      "Intro line\n- [x] one\n- [x] two\n* [ ] ~~three~~ (dropped: not needed)\n- [ ] four\n- [ ] ~~five~~\n- plain list line\n  - [ ] nested",
    );
  });

  it("strikes a criterion with its reason, restores it, and counts it neither as open nor as met", () => {
    const project = tempProject();
    const goal = make(project, "goal", "CSV export", { accept: ["Users can export"] });
    const item = make(project, "task", "Export the list", { parent: goal.id, accept: ["Rows exported", "Headers localized", "Docs updated"] });
    expect(() => actions.strike(project, item.id, [2])).toThrow(/--reason is required/);
    actions.tick(project, item.id, [1]);
    const struck = actions.strike(project, item.id, [2], { reason: "moved to   another item" });
    expect(getSection(struck.body, "acceptance")).toBe("- [x] Rows exported\n- [ ] ~~Headers localized~~ (dropped: moved to another item)\n- [ ] Docs updated");
    expect(criteriaMet(struck)).toEqual({ met: 1, total: 2 });
    expect(progress(project, struck)).toEqual({ done: 1, total: 2, source: "acceptance" });
    expect(progressWords(project, struck)).toBe("1/2 criteria met");
    expect(progressWords(project, project.resolve(goal.id))).toBe("0/1 items done · 0/1 criteria met");
    // The same counts in the list and the item view.
    expect(cli(project, ["list"])).toMatch(new RegExp(`${item.id} ☐ task  Export the list  1/2 criteria met`));
    const shown = cli(project, ["show", item.id]);
    expect(shown).toContain("## Acceptance\n1. ☑ Rows exported\n2. ✗ Headers localized (struck: moved to another item)\n3. ☐ Docs updated");
    expect(shown).toContain("Before close: 1 open criterion");
    // A struck criterion cannot be ticked, a ticked one cannot be struck, and numbers must exist.
    expect(() => actions.tick(project, item.id, [2])).toThrow(
      /Criterion 2 of .* is struck \(moved to another item\); restore it with mdpt strike .* 2 --undo first/,
    );
    expect(() => actions.strike(project, item.id, [1], { reason: "r" })).toThrow(/Criterion 1 of .* is ticked; a met criterion is not struck/);
    expect(() => actions.strike(project, item.id, [4], { reason: "r" })).toThrow(/has 3 criteria/);
    expect(() => actions.tick(project, item.id, [0])).toThrow(/has 3 criteria/);
    expect(getSection(project.resolve(item.id).body, "acceptance")).toBe(getSection(struck.body, "acceptance"));
    // Through the CLI: strike, then undo.
    expect(cli(project, ["strike", item.id, "3", "--reason", "docs are generated"])).toContain(`${item.id}: struck 3.`);
    expect(criteriaMet(new Project(project.root).resolve(item.id))).toEqual({ met: 1, total: 1 });
    expect(cli(project, ["strike", item.id, "2", "3", "--undo"])).toContain(`${item.id}: restored 2, 3.`);
    expect(getSection(new Project(project.root).resolve(item.id).body, "acceptance")).toBe("- [x] Rows exported\n- [ ] Headers localized\n- [ ] Docs updated");
    expect(fails(project, ["strike", item.id, "2"])).toContain("--reason is required");
    expect(fails(project, ["strike", item.id])).toContain("Give one or more numbers");
  });

  it("closes with every criterion ticked or struck, but not when none is ticked", () => {
    const project = tempProject();
    const item = make(project, "task", "Two criteria", { accept: ["one", "two"] });
    actions.strike(project, item.id, [1, 2], { reason: "not needed any more" });
    expect(progress(project, project.resolve(item.id))).toBeUndefined();
    expect(() => actions.close(project, item.id, { outcome: "Nothing done." })).toThrow(
      /no criterion is ticked: an item whose criteria are all struck was not done \(mdpt drop/,
    );
    expect(renderShow(project, project.resolve(item.id))).toContain("Before close: no criterion is ticked");
    actions.strike(project, item.id, [1], { undo: true });
    expect(() => actions.close(project, item.id, { outcome: "x" })).toThrow(/1 open criterion:\n +1\. one\n/);
    actions.tick(project, item.id, [1]);
    const closed = actions.close(project, item.id, { outcome: "One is met; two was dropped." });
    expect(closed.status).toBe("done");
    expect(getSection(closed.body, "acceptance")).toBe("- [x] one\n- [ ] ~~two~~ (dropped: not needed any more)");
    // A goal's exit criteria strike the same way.
    const goal = make(project, "goal", "A goal", { accept: ["first", "second"] });
    actions.strike(project, goal.id, [2], { reason: "out of scope" });
    expect(getSection(project.resolve(goal.id).body, "exit-criteria")).toBe("- [ ] first\n- [ ] ~~second~~ (dropped: out of scope)");
    expect(() => actions.strike(project, make(project, "note", "No boxes").id, [1], { reason: "r" })).toThrow(/A note has no criteria/);
  });
});

describe("heading lines", () => {
  const long = `## a${" ".repeat(50_000)}x`;
  const timed = (parse: () => unknown) => {
    const start = performance.now();
    parse();
    return performance.now() - start;
  };

  it("parses long heading lines, struck criteria and table rows in linear time", () => {
    expect(timed(() => parseBody(long))).toBeLessThan(50);
    expect(timed(() => sections(long))).toBeLessThan(50);
    expect(timed(() => parseBlocks(long))).toBeLessThan(50);
    expect(timed(() => parseBody(`<!-- work:section goal -->\n${long}`))).toBeLessThan(50);
    expect(parseBody(long).parts[0]!.heading).toBe(long.slice(3));
    const spaces = " ".repeat(50_000);
    expect(timed(() => criteria(`- [ ] ~~a~~${spaces}x`))).toBeLessThan(50);
    expect(timed(() => criteria(`- [ ] ~~a~~ (dropped:${spaces}x`))).toBeLessThan(50);
    expect(timed(() => criteria(`- [ ] ${"~~a~~ (dropped: ".repeat(3125)}`))).toBeLessThan(50);
    expect(timed(() => parseBlocks(`a | b\n|--${spaces}|${spaces}x`))).toBeLessThan(50);
    expect(timed(() => parseBlocks(`a | b\n${spaces}|${spaces}x`))).toBeLessThan(50);
    expect(criteria("- [ ] ~~gone~~  (dropped:  too costly ) ")).toEqual([{ text: "gone", done: false, struck: true, reason: "too costly" }]);
    expect(parseBlocks("a | b\n  | --- | :--: |  \n1 | 2")[0]).toMatchObject({ kind: "table", align: [undefined, "center"], rows: [["1", "2"]] });
  });

  it("drops closing hashes and the spaces around them", () => {
    expect(parseBody("## Goal ##  \ntext").parts[0]!.heading).toBe("Goal");
    expect(sections("## Goal\t#\n")[0]!.heading).toBe("Goal");
    expect(parseBody("##   Spaced   out  \n").parts[0]!.heading).toBe("Spaced   out");
    expect(parseBody("### Deeper\n").parts).toEqual([]);
    expect(parseBody("##Tight\n").parts).toEqual([]);
    expect(parseBlocks("  ### Third ###\n#### \n")).toEqual([
      { kind: "heading", level: 3, text: "Third" },
      { kind: "heading", level: 4, text: "" },
    ]);
  });
});
