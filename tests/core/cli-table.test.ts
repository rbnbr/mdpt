import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { COMMANDS, GLOBAL_FLAGS, keyOf, resolve, SPECS } from "../../src/cli/commands.ts";
import { parserOptions } from "../../src/cli/flags.ts";
import { HANDLERS, READERS } from "../../src/cli/handlers.ts";
import { shortHead } from "../../src/core/git.ts";
import { help } from "../../src/core/help.ts";
import { loadMetrics, loadObservations } from "../../src/core/metrics.ts";
import { Project } from "../../src/core/project.ts";
import { serveCommand } from "../../src/server/serve.ts";
import { cli, fails, make, tempProject } from "./helpers.ts";

describe("the command table", () => {
  it("has a handler for every entry and no other, and one type per flag name", () => {
    expect(Object.keys(HANDLERS).sort()).toEqual(SPECS.map(keyOf).sort());
    expect(() => parserOptions([])).not.toThrow();
    expect(new Set(COMMANDS.map((c) => ("sub" in c ? `${c.name} ${c.sub}` : c.name))).size).toBe(COMMANDS.length);
  });

  it("reads every flag of an entry in its handler or in a function the handler hands its values to", () => {
    const readers: Record<string, (...args: never[]) => unknown> = { ...READERS, serveCommand };
    const unread: string[] = [];
    for (const spec of SPECS) {
      const handler = HANDLERS[keyOf(spec) as keyof typeof HANDLERS].toString();
      // The readers it calls, and the readers they call.
      let source = handler;
      for (let before = ""; before !== source;) {
        before = source;
        source = [
          handler,
          ...Object.entries(readers)
            .filter(([name]) => before.includes(`${name}(`))
            .map(([, fn]) => fn.toString()),
        ].join("\n");
      }
      for (const flag of Object.keys(spec.flags)) {
        const read = source.includes(`values.${flag}`) || source.includes(`values["${flag}"]`);
        if (!read) unread.push(`${keyOf(spec)} --${flag}`);
      }
    }
    expect(unread).toEqual([]);
    // Global flags are read before dispatch.
    expect(Object.keys(GLOBAL_FLAGS)).toEqual(["root", "session", "json"]);
  });

  it("resolves subcommands, their aliases and the default entry", () => {
    expect(resolve("kpi", ["add", "m", "1"])).toMatchObject({ spec: { name: "kpi", sub: "add" }, args: ["m", "1"] });
    expect(resolve("kpi", ["show", "m"])).toMatchObject({ spec: { name: "kpi" }, sub: "show", args: ["m"] });
    expect(resolve("kpi", ["m"])).toMatchObject({ spec: { name: "kpi" }, args: ["m"] });
    expect(resolve("inbox", ["drop", "1"])).toMatchObject({ spec: { name: "inbox", sub: "done" }, sub: "drop", args: ["1"] });
    expect(resolve("session", ["next", "x"])).toMatchObject({ spec: { sub: "mission" }, sub: "next" });
    expect(resolve("tree", [])).toBeUndefined();
    expect(resolve("bogus", [])).toBeUndefined();
  });

  it("documents the flags of each subcommand in the help", () => {
    const reference = help().replace(/\n {12,}/g, " ");
    expect(reference).toMatch(/kpi add METRIC VALUE \[[^\]]*--commit SHA[^\]]*--env[^\]]*--t TIME\]/);
    expect(reference).toContain("inbox done|drop|reopen N… [--note TEXT --item ID]");
  });

  it("refuses flags of another subcommand and values outside a flag's choices", () => {
    const project = tempProject();
    expect(fails(project, ["kpi", "add", "m", "1", "--unit", "ms"])).toContain("mdpt kpi add does not take --unit. Its flags: --value");
    expect(fails(project, ["inbox", "add", "x", "--all"])).toContain("mdpt inbox add does not take --all");
    expect(fails(project, ["inbox", "add", "x", "--kind", "chore"])).toContain("--kind must be task, idea, question, correction or info.");
    expect(fails(project, ["checks", "--tier", "slow"])).toContain("--tier must be quick or full.");
    expect(fails(project, ["kpi", "define", "m", "--better", "more"])).toContain("--better must be lower, higher or none.");
    expect(fails(project, ["bogus"])).toContain('Unknown command "bogus"');
  });
});

describe("number flags", () => {
  it("refuses a value that is no number instead of writing NaN or null", () => {
    const project = tempProject();
    const item = make(project, "task", "Probe");
    expect(fails(project, ["set", item.id, "review_every=abc"])).toContain('review_every takes a whole number of at least 1, not "abc"');
    expect(new Project(project.root).resolve(item.id).reviewEvery).toBeUndefined();
    cli(project, ["set", item.id, "review_every=7"]);
    expect(new Project(project.root).resolve(item.id).reviewEvery).toBe(7);

    expect(fails(project, ["kpi", "define", "m", "--target", "x"])).toContain('--target takes a number, not "x"');
    expect(loadMetrics(project)).toEqual([]);
    cli(project, ["kpi", "define", "m", "--target", "2.5"]);
    expect(loadMetrics(new Project(project.root))[0]!.target).toBe(2.5);

    expect(fails(project, ["kpi", "add", "m", "3", "--n", "1.5"])).toContain('--n takes a whole number of at least 1, not "1.5"');
    expect(loadObservations(project)).toEqual([]);
    expect(fails(project, ["search", "probe", "--limit", "0"])).toContain("--limit takes a whole number of at least 1");
  });
});

describe("kpi import", () => {
  it("records values with --commit and --env, defaults the commit to HEAD, and refuses a missing or broken file", () => {
    const project = tempProject();
    writeFileSync(path.join(project.root, "result.json"), JSON.stringify({ a: { b: 4.5 } }));
    cli(project, ["kpi", "define", "m"]);
    cli(project, ["kpi", "import", "result.json", "--set", "m=/a/b", "--env", "ci"]);
    cli(project, ["kpi", "import", "result.json", "--set", "m=/a/b", "--commit", "abc1234"]);
    const [first, second] = loadObservations(new Project(project.root));
    expect(first).toMatchObject({ metric: "m", value: 4.5, env: "ci", commit: shortHead(project.root), source: "result.json" });
    expect(second!.commit).toBe("abc1234");

    expect(fails(project, ["kpi", "import", "nope.json", "--set", "m=/a"])).toContain("No such file nope.json.");
    writeFileSync(path.join(project.root, "broken.json"), "{ not json");
    expect(fails(project, ["kpi", "import", "broken.json", "--set", "m=/a"])).toContain("broken.json is not a JSON file");
    expect(fails(project, ["kpi", "import", "broken.json"])).toContain("Give --set METRIC=/json/pointer");
  });
});

describe("checks --changed", () => {
  it("is the default selection, and excludes --all", () => {
    const project = tempProject();
    expect(cli(project, ["checks", "--changed", "--json"])).toBe(cli(project, ["checks", "--json"]));
    expect(fails(project, ["checks", "--changed", "--all"])).toContain("--changed and --all exclude each other");
  });
});
