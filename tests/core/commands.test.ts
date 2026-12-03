import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as actions from "../../src/core/actions.ts";
import { getSection } from "../../src/core/body.ts";
import { Project } from "../../src/core/project.ts";
import { scriptPurpose } from "../../src/core/tools.ts";
import { cli, fails, finish, make, tempDir, tempProject } from "./helpers.ts";

describe("mdpt declare", () => {
  it("logs the protocol's hash once, only for an experiment with a protocol", () => {
    const project = tempProject();
    const protocol = "Arms: the old and the new exporter on 40 fixture files. Metric: seconds. Decision: the new one wins below 0.8x.";
    const experiment = make(project, "experiment", "Faster export", { sections: { protocol } });
    expect(cli(project, ["declare", experiment.id])).toBe(`${experiment.id} protocol declared.\n`);
    const declared = new Project(project.root).resolve(experiment.id);
    const hash = createHash("sha256").update(protocol).digest("hex").slice(0, 12);
    expect(declared.declared).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(getSection(declared.body, "log")).toMatch(new RegExp(`^- .+ Protocol declared before any run \\(sha256 ${hash}\\)\\.$`));
    expect(fails(project, ["declare", experiment.id])).toMatch(/was already declared on .*; amend by logging the change and why/);
    expect(fails(project, ["declare", make(project, "experiment", "No protocol yet").id])).toContain("Write the Protocol section of");
    expect(fails(project, ["declare", make(project, "task", "A task").id])).toContain("is a task; only an experiment declares a protocol");
  });
});

describe("what the next status changes require", () => {
  it("lists the sections, criteria and children each verb still needs", () => {
    const project = tempProject();
    const experiment = make(project, "experiment", "Faster export");
    expect(actions.requirements(project, experiment)).toEqual([
      { verb: "start", missing: ["Protocol: is empty"] },
      { verb: "close", missing: ["Protocol: is empty", "1 open criterion"] },
    ]);
    const bug = make(project, "bug", "Export drops empty columns", { accept: ["Empty columns survive"] });
    make(project, "task", "Write the header row", { parent: bug.id });
    expect(actions.requirements(project, project.resolve(bug.id))).toEqual([
      { verb: "close", missing: ["Root cause: is empty", "1 open criterion", "1 open child"] },
    ]);
    expect(actions.requirements(project, finish(project, make(project, "task", "Done soon").id))).toEqual([]);
  });
});

describe("mdpt set", () => {
  it("names the fields it does not know and keeps them in the file", () => {
    const project = tempProject();
    const item = make(project, "task", "Probe");
    const out = cli(project, ["set", item.id, "priority=high", "colour=red"]);
    expect(out).toContain("colour is not an mdpt field: it stays in the file, but mdpt ignores it.");
    expect(out).not.toContain("priority is not");
    expect(new Project(project.root).resolve(item.id)).toMatchObject({ priority: "high", extra: { colour: "red" } });
  });
});

describe("mdpt tools", () => {
  it("lists the scripts with their purpose line", () => {
    const project = tempProject();
    expect(cli(project, ["tools"])).toContain("No scripts match the configured globs.");
    mkdirSync(path.join(project.root, "scripts"));
    writeFileSync(path.join(project.root, "scripts", "build.sh"), "#!/bin/sh\n# Builds the release bundle.\necho build\n");
    writeFileSync(path.join(project.root, "scripts", "bare.sh"), "echo bare\n");
    const out = cli(project, ["tools"]);
    expect(out).toMatch(/scripts\/build\.sh \(\d+ lines\) — Builds the release bundle\.\n {4}unreferenced\n/);
    expect(out).toMatch(/scripts\/bare\.sh \(\d+ lines\) — \?\n {4}no purpose line · unreferenced\n/);
  });

  it("takes a script's first comment or docstring after the shebang and imports as its purpose", () => {
    expect(scriptPurpose('#!/usr/bin/env python3\n"""\nCompares two KPI logs.\n"""\nimport sys\n')).toBe("Compares two KPI logs.");
    expect(scriptPurpose("import fs from 'node:fs';\n// SPDX-License-Identifier: MIT\n/** Renders the charts. */\n")).toBe("Renders the charts.");
    expect(scriptPurpose("echo no comment first\n# Too late.\n")).toBeUndefined();
  });
});

describe("planning commands", () => {
  it("brief, next and split", () => {
    const project = tempProject();
    const first = make(project, "task", "Write the exporter", { sections: { goal: "Reports leave the app as CSV." } });
    const blocked = make(project, "task", "Ship the exporter", { depends: [first.id] });
    const brief = cli(project, ["brief", first.id]);
    expect(brief).toContain(`# Brief ${first.id}: Write the exporter`);
    expect(brief).toContain("Reports leave the app as CSV.");
    const next = cli(project, ["next"]);
    expect(next).toContain(first.id);
    expect(next).not.toContain(blocked.id);
    const split = cli(project, ["split", first.id, "Write the header", "Write the rows"]).trim().split("\n");
    expect(split.map((line) => line.replace(/^\S+ /, ""))).toEqual(["Write the header", "Write the rows"]);
    expect(
      new Project(project.root)
        .children(first.id)
        .map((c) => c.id)
        .sort(),
    ).toEqual(split.map((line) => line.split(" ")[0]).sort());
    expect(fails(project, ["split", first.id])).toContain("at least one child title");
  });

  it("review and snapshot", () => {
    const project = tempProject();
    const direction = make(project, "direction", "Reliable exports");
    expect(cli(project, ["review", direction.id, "keep", "--note", "Still the main risk."])).toBe(`${direction.id} reviewed (keep).\n`);
    expect(getSection(new Project(project.root).resolve(direction.id).body, "reviews")).toContain("**keep**: Still the main risk.");
    expect(fails(project, ["review", direction.id, "rescope"])).toContain("--note is required");
    const snapshot = JSON.parse(cli(project, ["snapshot"])) as { version: number; project: { key: string }; items: { id: string }[] };
    expect(snapshot).toMatchObject({ version: 2, project: { key: "test" } });
    expect(snapshot.items.map((i) => i.id)).toContain(direction.id);
  });
});

describe("opening a project", () => {
  it("searches upwards from the working directory, but not from --root", () => {
    const project = tempProject();
    const sub = path.join(project.root, "src", "deep");
    mkdirSync(sub, { recursive: true });
    expect(Project.open({ cwd: sub }).root).toBe(project.root);
    expect(() => Project.open({ root: sub })).toThrow(`No mdpt project found at ${sub}. Run`);
    const outside = tempDir("no-project-");
    expect(() => Project.open({ cwd: outside })).toThrow(`No mdpt project found at or above ${outside}. Run`);
  });
});
