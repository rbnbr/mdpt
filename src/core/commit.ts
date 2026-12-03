import { execFileSync } from "node:child_process";
import { lstatSync } from "node:fs";
import path from "node:path";
import { WORK_DIR } from "./config.ts";
import { readOwn } from "./fsutil.ts";
import { tryGit, uncommitted } from "./git.ts";
import { parseItem } from "./items.ts";
import type { Project } from "./project.ts";
import { TERMINAL, TYPE_FOLDERS } from "./types.ts";
import { UserError } from "./util.ts";

/*
 * `mdpt commit`: the tracker's writes as one commit of their own. It stages and commits work/ only and
 * leaves every other path, staged or not, as it was.
 */

export interface WorkCommit {
  files: string[];
  created: string[];
  closed: string[];
  updated: string[];
  removed: string[];
  message: string;
  hash?: string;
}

const OTHER: [RegExp, string][] = [
  [/^work\/observations\//, "KPI observations"],
  [/^work\/sessions\//, "session files"],
  [/^work\/metrics\.yaml$/, "KPI definitions"],
  [/^work\/config\.yaml$/, "the configuration"],
];

/** The files mdpt writes under work/; anything else there, such as a .env or a temporary file left by a crash, stays out of its commits. */
const FOLDERS = [...Object.values(TYPE_FOLDERS), "sessions"].join("|");
const MANAGED = new RegExp(
  `^work/(?:README\\.md|config\\.yaml|metrics\\.yaml|(?:${FOLDERS})/[^/.][^/]*\\.md|observations/[^/]+\\.jsonl|(?:${FOLDERS}|observations)/\\.gitkeep)$`,
);

/** The item file as it is now; undefined when missing, a symlink or oversized. */
function current(project: Project, file: string): string | undefined {
  try {
    return readOwn(project.root, path.join(project.root, file));
  } catch {
    return undefined;
  }
}

function itemAt(text: string | undefined, file: string): { id: string; status: string } | undefined {
  if (!text) return undefined;
  try {
    const item = parseItem(text, file);
    return { id: item.id, status: item.status };
  } catch {
    return undefined;
  }
}

/** At most six IDs, then how many more. */
function idList(ids: string[]): string {
  return ids.length <= 6 ? ids.join(", ") : `${ids.slice(0, 6).join(", ")} and ${ids.length - 6} more`;
}

/** What `mdpt commit` would commit and the message it would generate. */
function planCommit(project: Project, subject?: string, body?: string): WorkCommit {
  if (!project.isGit) throw new UserError("mdpt commit needs a Git repository.");
  const prefix = tryGit(project.root, ["rev-parse", "--show-prefix"])?.trim() ?? "";
  const files = uncommitted(project.root, WORK_DIR).map((f) => f.slice(prefix.length));
  // Deleting a file cannot carry anything unexpected into the commit; adding or changing one can.
  const foreign = files.filter((file) => !MANAGED.test(file) && lstatSync(path.join(project.root, file), { throwIfNoEntry: false }));
  if (foreign.length) {
    throw new UserError(
      `mdpt commit takes only the files mdpt manages in work/. Remove or move these first (evidence belongs outside work/, linked from an item), or commit them yourself with git:\n  ${foreign.join("\n  ")}`,
    );
  }
  const plan: WorkCommit = { files, created: [], closed: [], updated: [], removed: [], message: "" };
  const others = new Set<string>();
  for (const file of files) {
    if (/^work\/[^/]+\/[^/]+\.md$/.test(file) && !file.endsWith("/README.md")) {
      const now = itemAt(current(project, file), file);
      const before = itemAt(tryGit(project.root, ["show", `HEAD:./${file}`]), file);
      if (!now && before) plan.removed.push(before.id);
      else if (now && !before) plan.created.push(now.id);
      else if (now && TERMINAL.has(now.status) && !TERMINAL.has(before!.status)) plan.closed.push(now.id);
      else if (now) plan.updated.push(now.id);
      continue;
    }
    const other = OTHER.find(([pattern]) => pattern.test(file));
    if (other) others.add(other[1]);
  }
  const ids = [...plan.created, ...plan.closed, ...plan.updated, ...plan.removed];
  const parts = [
    plan.created.length && `created ${idList(plan.created)}`,
    plan.closed.length && `closed ${idList(plan.closed)}`,
    plan.updated.length && `updated ${idList(plan.updated)}`,
    plan.removed.length && `removed ${idList(plan.removed)}`,
    others.size && `${ids.length ? "also " : "updated "}${[...others].join(", ")}`,
  ].filter(Boolean) as string[];
  const sentence = parts.length ? `${parts.join("; ")}.` : "Regenerated the views in work/.";
  const named = ids.length > 4 ? `${ids.slice(0, 3).join(", ")} +${ids.length - 3}` : ids.join(", ");
  const title = subject?.trim() || (ids.length ? `Track work items (${named})` : "Track work/ state");
  plan.message = `${title}\n\n${body?.trim() || `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`}`;
  return plan;
}

/** Stages and commits work/ alone; Git's hooks run as usual. */
export function commitWork(project: Project, options: { subject?: string; body?: string; trailers?: string[]; dryRun?: boolean } = {}): WorkCommit {
  const top = tryGit(project.root, ["rev-parse", "--show-toplevel"])?.trim() || project.root;
  const run = (args: string[], cwd = project.root) => {
    try {
      return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      const detail = String((error as { stderr?: string; stdout?: string }).stderr || (error as { stdout?: string }).stdout || error).trim();
      throw new UserError(`git ${args[0]} failed: ${detail}`);
    }
  };
  // The lock covers planning and staging. It is released before git commit runs the hooks, which may
  // take long or run mdpt themselves, so no other session waits on them.
  const { plan, staged } = project.lock(() => {
    const plan = planCommit(project, options.subject, options.body);
    if (!plan.files.length) throw new UserError("Nothing to commit in work/.");
    const trailers = (options.trailers ?? []).map((t) => t.trim()).filter(Boolean);
    if (trailers.length) plan.message += `\n\n${trailers.join("\n")}`;
    if (options.dryRun) return { plan, staged: new Set<string>() };
    const staged = new Set(run(["diff", "--cached", "--name-only", "-z"], top).split("\0").filter(Boolean));
    run(["add", "-A", "--", ...plan.files.map((file) => `:(literal)${file}`)]);
    return { plan, staged };
  });
  if (options.dryRun) return plan;
  // A commit with a pathspec takes only those paths; changes staged elsewhere stay staged.
  run(["commit", "-q", "-m", plan.message, "--", WORK_DIR]);
  // Git builds that commit in a temporary index: files a pre-commit hook stages enter the commit but
  // not the real index. Align those paths with HEAD, leaving the user's own staging alone.
  const touched = run(["diff-tree", "--root", "--no-commit-id", "--name-only", "-r", "-z", "HEAD"], top).split("\0").filter(Boolean);
  const stale = touched.filter((file) => !staged.has(file));
  if (stale.length) run(["reset", "-q", "HEAD", "--", ...stale.map((file) => `:(top,literal)${file}`)], top);
  plan.hash = tryGit(project.root, ["rev-parse", "--short", "HEAD"])?.trim();
  return plan;
}
