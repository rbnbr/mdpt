import { createHash } from "node:crypto";
import type { CheckRule } from "./config.ts";
import { changedFiles } from "./git.ts";
import { readState, sharedRoot, writeState } from "./state.ts";
import { globMatcher } from "./util.ts";
import type { Project } from "./project.ts";

export interface CheckSelection {
  changed: string[];
  selected: { rule: CheckRule; because: string[] }[];
  skipped: CheckRule[];
}

/**
 * Picks the configured checks for the changed paths. Quick checks run when one of their
 * paths changed; full checks only when asked for the full tier.
 */
export function selectChecks(project: Project, options: { base?: string; tier?: "quick" | "full"; all?: boolean }): CheckSelection {
  const changed = changedFiles(project.root, options.base);
  const selected: CheckSelection["selected"] = [];
  const skipped: CheckRule[] = [];
  // The full tier replaces the quick checks instead of adding to them: nothing runs twice.
  const fullRules = project.config.checks.filter((rule) => rule.tier === "full");
  if (options.tier === "full" && fullRules.length) {
    for (const rule of project.config.checks) rule.tier === "full" ? selected.push({ rule, because: [] }) : skipped.push(rule);
    return { changed, selected, skipped };
  }
  for (const rule of project.config.checks) {
    if (options.tier === "quick" && rule.tier === "full") {
      skipped.push(rule);
      continue;
    }
    if (options.all) {
      selected.push({ rule, because: [] });
      continue;
    }
    const matches = globMatcher(rule.paths);
    const because = rule.paths.length ? changed.filter(matches) : [];
    if (because.length) selected.push({ rule, because });
    else skipped.push(rule);
  }
  return { changed, selected, skipped };
}

/*
 * The check commands come from work/config.yaml, which a pull request or a cloned repository may set: they
 * run in a shell only after the user trusted exactly these commands in this checkout.
 * The record lives in the main checkout's .mdpt/, so linked worktrees share it.
 */
const TRUST_FILE = "trusted-checks";

/** Fingerprint of the configured commands; any change to a name or command needs new trust. */
function checksDigest(project: Project): string {
  const commands = project.config.checks.map((rule) => [rule.name, rule.run]);
  return createHash("sha256").update(JSON.stringify(commands)).digest("hex");
}

export function checksTrusted(project: Project): boolean {
  return readState(sharedRoot(project.root), TRUST_FILE)?.trim() === checksDigest(project);
}

export function trustChecks(project: Project): void {
  writeState(sharedRoot(project.root), TRUST_FILE, `${checksDigest(project)}\n`);
}
