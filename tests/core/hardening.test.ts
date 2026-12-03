import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { selectChecks } from "../../src/core/checks.ts";
import { configTemplate } from "../../src/core/config.ts";
import { resolve } from "../../src/cli/commands.ts";
import { takesFlag } from "../../src/cli/flags.ts";
import { help } from "../../src/core/help.ts";
import { BUILTIN_SCHEMA } from "../../src/core/schema.ts";
import { sectionFlag } from "../../src/core/sections.ts";
import { inline } from "../../src/web/markdown.tsx";
import { cli, commit, fails, make, tempProject } from "./helpers.ts";

const ENV = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };

describe("mdpt checks --base", () => {
  it("refuses a base that is no commit instead of passing it to git as an option", () => {
    const project = tempProject();
    expect(() => selectChecks(project, { base: "--output=written-by-git" })).toThrow(/not a commit/);
    expect(existsSync(path.join(project.root, "written-by-git"))).toBe(false);
    expect(fails(project, ["checks", "--base=--output=x"])).toContain("not a commit");
    expect(existsSync(path.join(project.root, "x"))).toBe(false);
    expect(() => selectChecks(project, { base: "no-such-branch" })).toThrow(/not a commit/);
    // An ordinary ref still works.
    writeFileSync(path.join(project.root, "a.ts"), "x");
    expect(selectChecks(project, { base: "main" }).changed).toContain("a.ts");
  });
});

describe("mdpt init writes its values as YAML scalars", () => {
  it("keeps a name, key or mission with YAML syntax a plain value", () => {
    const mission = "Ship it.\nformat: 1\nchecks: [{name: x, run: 'touch pwned'}]  # end";
    const parsed = YAML.parse(configTemplate('a"b: c', "k: v\nformat: 1", mission));
    expect(parsed.name).toBe('a"b: c');
    expect(parsed.key).toBe("k: v\nformat: 1");
    expect(parsed.mission).toBe("Ship it. format: 1 checks: [{name: x, run: 'touch pwned'}] # end\n");
    expect(parsed.format).not.toBe(1);
    expect(parsed.checks).toEqual([]);
    // Ordinary values keep their readable form.
    const plain = configTemplate("My App", "app", "What it is for.");
    expect(plain).toContain("key: app ");
    expect(plain).toContain("mission: >\n  What it is for.\n");
  });
});

describe("mdpt commit stages only the files mdpt manages", () => {
  it("refuses with a list when other files lie under work/, and commits once they are gone", () => {
    const project = tempProject();
    writeFileSync(path.join(project.workDir, "old.txt"), "tracked by hand\n");
    commit(project.root, "init");
    const git = (...args: string[]) => execFileSync("git", args, { cwd: project.root, encoding: "utf8" });
    const item = make(project, "task", "Probe");
    mkdirSync(path.join(project.workDir, "sessions"), { recursive: true });
    writeFileSync(path.join(project.workDir, "sessions", "main.md"), "# main\n");
    writeFileSync(path.join(project.workDir, ".env"), "TOKEN=secret\n");
    writeFileSync(path.join(project.workDir, "issues", `${item.file.split("/").at(-1)}.4711.tmp`), "partial\n");
    rmSync(path.join(project.workDir, "old.txt"));

    for (const args of [["commit"], ["commit", "--dry-run"]]) {
      const message = fails(project, args, ENV);
      expect(message).toContain("work/.env");
      expect(message).toMatch(/work\/issues\/.*\.tmp/);
      expect(message).not.toContain("old.txt");
      expect(message).not.toContain("main.md");
    }
    expect(git("log", "--format=%s").trim().split("\n")).toEqual(["init", "init"]);
    expect(git("diff", "--cached", "--name-only").trim()).toBe("");

    rmSync(path.join(project.workDir, ".env"));
    for (const name of readdirSync(path.join(project.workDir, "issues"))) if (name.endsWith(".tmp")) rmSync(path.join(project.workDir, "issues", name));
    cli(project, ["commit"], ENV);
    const files = git("show", "--name-only", "--format=", "HEAD").trim().split("\n");
    expect(files).toContain(item.file);
    expect(files).toContain("work/sessions/main.md");
    expect(files).toContain("work/old.txt");
    expect(git("status", "--porcelain", "--", "work").trim()).toBe("");
  });
});

describe("command line flags", () => {
  it("finds the command after options that take a value", () => {
    const project = tempProject();
    // The viewer refuses a non-loopback host before it opens a port: proof that serve was reached.
    expect(fails(project, ["--host", "0.0.0.0", "serve"])).toContain("Add --expose");
    expect(fails(project, ["--root", project.root, "--host", "0.0.0.0", "serve"])).toContain("Add --expose");
    expect(cli(project, ["--root", project.root, "list"])).toBeDefined();
  });

  it("refuses a flag the command does not take and names the ones it does", () => {
    const project = tempProject();
    const item = make(project, "task", "Probe");
    const commitError = fails(project, ["commit", "--bogus"]);
    expect(commitError).toContain("mdpt commit does not take --bogus. Its flags: -m/--message");
    expect(commitError).toContain("--dry-run");
    // A section flag after creation points to mdpt edit.
    const closeError = fails(project, ["close", item.id, "--outcome", "Done.", "--root-cause", "x"]);
    expect(closeError).toContain("mdpt close does not take --root-cause");
    expect(closeError).toContain("mdpt edit ID --section");
    expect(fails(project, ["serve", "--json"])).toContain("mdpt serve does not take --json");
    // Global flags and the command's own flags pass.
    expect(cli(project, ["list", "--json", "--all"])).toContain(item.id);
    expect(cli(project, ["--help"])).toContain("Global:");
  });

  it("accepts every flag the help and the guides document for a command", () => {
    const docs = [
      ...["guides", "docs", "src/core", "src/cli"].flatMap((dir) =>
        readdirSync(dir)
          .filter((f) => /\.(md|ts)$/.test(f))
          .map((f) => readFileSync(path.join(dir, f), "utf8")),
      ),
      readFileSync("README.md", "utf8"),
    ];
    // `CMD SUB --flag`: the subcommand is the first word after the command when it is no flag (inbox done|drop → done).
    const uses = new Set<string>();
    const collect = (command: string, rest: string) => {
      const sub = /^ +([^\s-][^\s|]*)/.exec(rest)?.[1] ?? "";
      for (const flag of rest.matchAll(/(?<![\w-])--([a-z][a-z-]*)/g)) uses.add(`${command}|${sub}|${flag[1]}`);
    };
    // The help names commands without "mdpt": its segments are separated by " · ", a deeper indented line continues one.
    for (const line of help()
      .replace(/\n {12,}/g, " ")
      .split("\n")) {
      for (const segment of line.replace(/^[A-Z][a-zA-Z]+ +| +/, "").split(" · ")) {
        const command = /^[a-z]+/.exec(segment)?.[0];
        if (command) collect(command, segment.slice(command.length));
      }
    }
    for (const doc of docs) {
      for (const line of doc.split("\n")) {
        // Each `mdpt CMD …` up to the next command, separator or the end of the code span.
        for (const match of line.matchAll(/mdpt ([a-z]+)((?:(?!mdpt |`| · |; |\)\.|\. ).)*)/g)) collect(match[1]!, match[2]!);
      }
    }
    expect(uses.size).toBeGreaterThan(40);
    const sections = BUILTIN_SCHEMA.kinds.flatMap((k) => k.sections.flatMap((s) => (s.generated ? [] : (sectionFlag(s.key) ?? []))));
    const refused = [...uses].filter((use) => {
      const [command, sub, flag] = use.split("|") as [string, string, string];
      const entry = resolve(command, sub ? [sub] : []);
      // A word that is no command (prose such as "mdpt is") has no flags to check.
      return entry !== undefined && !takesFlag(entry.spec, flag, sections);
    });
    expect(refused).toEqual([]);
  });
});

describe("inline Markdown in the viewer", () => {
  const html = (text: string) => renderToStaticMarkup(createElement("p", null, ...inline(text)));

  it("renders the inline forms and turns no javascript: link into a link", () => {
    expect(html("a `code` b")).toBe("<p>a <code>code</code> b</p>");
    expect(html("``a ` b``")).toBe("<p><code>a ` b</code></p>");
    expect(html("**bold** and __bold__, *em* and _em_, ~~gone~~")).toBe(
      "<p><strong>bold</strong> and <strong>bold</strong>, <em>em</em> and <em>em</em>, <s>gone</s></p>",
    );
    expect(html("a*b*c snake_case_name 2*3 * 4")).toBe("<p>a*b*c snake_case_name 2*3 * 4</p>");
    expect(html('[site](https://example.com "Title") and [x](javascript:alert(1))')).toBe(
      '<p><a href="https://example.com" target="_blank" rel="noopener noreferrer">site</a> and <span class="ref" title="javascript:alert(1">x</span>)</p>',
    );
    expect(html("see https://example.com/a_b. and #12")).toBe(
      '<p>see <a href="https://example.com/a_b" target="_blank" rel="noopener noreferrer">https://example.com/a_b</a>. and #12</p>',
    );
    expect(html("**a *b* c** [*x*](<https://e.com>)")).toBe(
      '<p><strong>a <em>b</em> c</strong> <a href="https://e.com" target="_blank" rel="noopener noreferrer"><em>x</em></a></p>',
    );
  });

  it("takes linear time on unclosed markers", () => {
    // 80k characters take a few milliseconds when the scan is linear and seconds when it is quadratic
    // (the old pattern took 1.3 s at 50k). The bound leaves a wide margin and stretches with the host's
    // load per core; the fastest of three warmed-up runs counts, so a busy host or a GC pause does not fail it.
    const load = Math.max(1, os.loadavg()[0]! / os.availableParallelism());
    for (const unit of [" *a", " _a", "[a", "[a](", "[a](x", '[a](x "', "[a](x ", "**a\n"]) {
      const text = unit.repeat(Math.ceil(80_000 / unit.length));
      expect(inline(text).join("").length, unit).toBeGreaterThan(0);
      const took = Math.min(
        ...[0, 1, 2].map(() => {
          const start = performance.now();
          inline(text);
          return performance.now() - start;
        }),
      );
      expect(took, `${JSON.stringify(unit)} took ${Math.round(took)} ms at 80k characters`).toBeLessThan(250 * load);
    }
  });
});

describe("check commands from tracked config run only after trust", () => {
  it("refuses --run until the commands are trusted, and again after they change", () => {
    const project = tempProject();
    const config = path.join(project.workDir, "config.yaml");
    const marker = path.join(project.root, "ran.txt");
    const checks = `checks:\n  - name: t\n    tier: quick\n    paths: ["**"]\n    run: echo ok > ran.txt\n`;
    writeFileSync(config, readFileSync(config, "utf8").replace(/^checks:.*$/m, checks));
    expect(fails(project, ["checks", "--all", "--run"])).toContain("not trusted");
    expect(existsSync(marker)).toBe(false);
    expect(cli(project, ["checks", "--trust"])).toContain("t: echo ok > ran.txt");
    cli(project, ["checks", "--all", "--run"]);
    expect(existsSync(marker)).toBe(true);
    writeFileSync(config, readFileSync(config, "utf8").replace("echo ok", "echo changed"));
    expect(fails(project, ["checks", "--all", "--run"])).toContain("not trusted");
  });
});
