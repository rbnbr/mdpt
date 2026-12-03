import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentKeyLine, configPath, configTemplate, loadConfig, WORK_DIR } from "./config.ts";
import { isManagedSkill, projectSkills, SKILL_DIRS, skillPath, writeAgentsSection } from "./agents.ts";
import { STATE_DIR, writeAtomic } from "./fsutil.ts";
import { gitRoot } from "./git.ts";
import { migrate, setConfigLine } from "./migrations.ts";
import { workWithoutConfig } from "./project.ts";
import { ensureState } from "./state.ts";
import { lf, slashed, UserError } from "./util.ts";

function sameDir(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
}

export interface InitResult {
  root: string;
  created: string[];
  skipped: string[];
  /** What `mdpt migrate` did: format upgrades, Git attributes, merge driver, views. */
  migrated: string[];
  /** Advice for the owner, such as a CLAUDE.md that does not import AGENTS.md. */
  hints: string[];
}

/**
 * Sets up or refreshes the project at `cwd`: work/, .mdpt/ and, in a Git repository, the merge rules.
 * `agents: true` and `skills: true` switch the agent integration on in work/config.yaml; without them
 * init keeps what the configuration says, and refreshes exactly the files that are switched on.
 */
export function init(cwd: string, options: { name?: string; key?: string; mission?: string; agents?: boolean; skills?: boolean; exact?: boolean }): InitResult {
  // An explicit --root may be a subdirectory (e.g. a commons inside another repository).
  const root = options.exact ? path.resolve(cwd) : (gitRoot(cwd) ?? path.resolve(cwd));
  // Without Git, a stray `mdpt init` in the home directory would make it a project for every folder below it.
  if (!gitRoot(root) && sameDir(root, os.homedir())) {
    throw new UserError(`${root} is your home directory; run mdpt init in a project folder (a Git repository, or a folder of its own).`);
  }
  // A work/ with files but no configuration is no project to adopt: writing a fresh configuration
  // into an older checkout of a migrated project would mix two formats.
  const work = path.join(root, WORK_DIR);
  if (!existsSync(configPath(root)) && existsSync(work) && readdirSync(work).length) throw new UserError(workWithoutConfig(root));
  const created: string[] = [];
  const skipped: string[] = [];
  const hints: string[] = [];
  const write = (relative: string, content: string) => {
    const file = path.join(root, relative);
    if (existsSync(file)) {
      skipped.push(relative);
      return;
    }
    writeAtomic(root, file, content);
    created.push(relative);
  };
  const name = options.name ?? path.basename(root);
  const key = options.key ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  write(slashed(path.relative(root, configPath(root))), configTemplate(name, key, options.mission ?? ""));
  write(`${WORK_DIR}/metrics.yaml`, "[]\n");
  // Session files are local (.mdpt/sessions, src/core/sessions.ts); work/ gets no sessions folder.
  write(`${WORK_DIR}/observations/.gitkeep`, "");
  if (ensureState(root)) created.push(`${STATE_DIR}/.gitignore (local state: sessions, owner messages, lock; ignored by Git)`);
  // Migrating first: the managed files are written for the current format.
  const migrated = migrate(root);
  for (const flag of ["agents", "skills"] as const) {
    if (options[flag] !== true || loadConfig(root)[flag]) continue;
    setConfigLine(root, flag, agentKeyLine(flag, true));
    created.push(`${slashed(path.relative(root, configPath(root)))} (${flag}: true)`);
  }
  const config = loadConfig(root);
  // Tool-managed files are refreshed on every init, so rerunning it updates a project.
  const refresh = (relative: string, content: string) => {
    const file = path.join(root, relative);
    if (existsSync(file) && lf(readFileSync(file, "utf8")) === content) return;
    const existed = existsSync(file);
    writeAtomic(root, file, content);
    created.push(`${relative}${existed ? " (updated)" : ""}`);
  };
  if (config.skills) {
    // Codex finds repository skills in .agents/skills, Claude Code in .claude/skills. A project's own
    // skill of the same name is never overwritten.
    for (const [name, content] of Object.entries(projectSkills(root))) {
      for (const client of SKILL_DIRS) {
        const relative = skillPath(client, name);
        const file = path.join(root, relative);
        if (existsSync(file) && !isManagedSkill(readFileSync(file, "utf8"))) skipped.push(`${relative} (the project's own skill)`);
        else refresh(relative, content);
      }
    }
  }
  if (config.agents) {
    const result = writeAgentsSection(root);
    if (result !== "unchanged") created.push(`AGENTS.md (${result} the mdpt section)`);
    // Claude Code and Codex both read AGENTS.md; Claude Code skips it when a CLAUDE.md exists that does not
    // import it. The owner's CLAUDE.md is never edited.
    const claude = path.join(root, "CLAUDE.md");
    if (existsSync(claude) && !/^\s*@AGENTS\.md\s*$/m.test(readFileSync(claude, "utf8"))) {
      hints.push("CLAUDE.md does not import AGENTS.md, so Claude Code does not read the mdpt section; add a line @AGENTS.md to it");
    }
  }
  return { root, created, skipped, migrated, hints };
}
