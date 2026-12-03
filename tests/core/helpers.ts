import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import * as actions from "../../src/core/actions.ts";
import { acceptance } from "../../src/core/items.ts";
import { Project } from "../../src/core/project.ts";
import type { Item } from "../../src/core/types.ts";
import { init } from "../../src/core/setup.ts";

const created: string[] = [];

afterEach(async () => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
  // Most tests run synchronously, so a file would never return to the event loop, and the worker would
  // read Vitest's replies only after the whole file: on slow hosts (Windows) that exceeds its 60 s RPC timeout.
  await new Promise((resolve) => setImmediate(resolve));
});

export function tempDir(prefix = "mdpt-test-"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  created.push(dir);
  return dir;
}

export function gitInit(dir: string): void {
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: dir });
}

export function commit(dir: string, message: string): void {
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", message], { cwd: dir });
}

export function tempProject(options: { git?: boolean } = {}): Project {
  const dir = tempDir();
  if (options.git !== false) gitInit(dir);
  init(dir, { name: "Test", key: "test", mission: "Test mission" });
  return new Project(dir);
}

export const CLI = path.resolve(import.meta.dirname, "../../bin/mdpt");

export function cli(project: Project, args: string[], env: Record<string, string> = {}): string {
  return execFileSync("node", [CLI, ...args], { cwd: project.root, encoding: "utf8", env: { ...process.env, ...env } });
}

/** Runs the CLI expecting a refusal; returns what it printed to standard error. */
export function fails(project: Project, args: string[], env: Record<string, string> = {}): string {
  try {
    execFileSync("node", [CLI, ...args], { cwd: project.root, encoding: "utf8", stdio: "pipe", env: { ...process.env, ...env } });
  } catch (error) {
    return String((error as { stderr?: string }).stderr);
  }
  throw new Error(`succeeded: mdpt ${args.join(" ")}`);
}

/** A file the refs of test items point to. */
export const REF_FILE = "src/code.ts";

/**
 * Creates a complete item of `kind`: every section the kind requires at create gets a short default,
 * so a test states only what it is about. Given sections, criteria, options and refs replace the defaults.
 */
export function make(project: Project, kind: string, title: string, options: actions.NewItemOptions = {}): Item {
  const def = actions.kindFor(project, kind);
  const sections: Record<string, string | undefined> = {};
  let accept: string[] | undefined;
  let choices: string[] | undefined;
  let needsRef = def.refsRequired;
  for (const section of def.sections) {
    if (section.generated || section.required !== "create") continue;
    if (section.criteria) accept = ["It works"];
    else if (section.list) choices = ["Option A: simple", "Option B: thorough"];
    else if (section.key === "relevant-files") needsRef = true;
    else sections[section.key] = `${section.heading} of ${title}.`;
  }
  let refs = options.refs;
  if (needsRef && !refs?.length) {
    const file = path.join(project.root, REF_FILE);
    if (!existsSync(file)) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, "export function parseThing() {}\n");
    }
    refs = [{ path: REF_FILE, reason: "the code it concerns" }];
  }
  return actions.newItem(project, def.kind, title, {
    ...options,
    sections: { ...sections, ...options.sections },
    accept: options.accept ?? accept,
    options: options.options ?? choices,
    refs,
    reviewEvery: options.reviewEvery ?? (def.lifecycle.name === "ongoing" ? 14 : undefined),
  });
}

/** Ticks every open criterion and closes the item with `outcome`. */
export function finish(project: Project, id: string, outcome = "Done; the test passes."): Item {
  const open = acceptance(project.resolve(id)).flatMap((box, n) => (box.done || box.struck ? [] : [n + 1]));
  if (open.length) actions.tick(project, id, open);
  return actions.close(project, id, { outcome });
}

/** The CLI arguments that create a complete task; a test appends what it is about. */
export const TASK_FLAGS = ["--goal", "G", "--investigation", "Checked: nothing similar exists.", "--accept", "A"];
