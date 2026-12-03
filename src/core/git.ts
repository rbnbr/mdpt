import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { UserError } from "./util.ts";

export function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  });
}

export function tryGit(cwd: string, args: string[]): string | undefined {
  try {
    return git(cwd, args);
  } catch {
    return undefined;
  }
}

/** Changed, staged or untracked files under `pathspec` (repository-relative), read without taking Git's optional index lock. */
export function uncommitted(cwd: string, pathspec: string): string[] {
  const out = tryGit(cwd, ["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=all", "--", pathspec]);
  const fields = (out ?? "").split("\0").filter(Boolean);
  const files: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    files.push(fields[i]!.slice(3));
    // A rename or copy is followed by its origin path.
    if (/^[RC]|^.[RC]/.test(fields[i]!)) i++;
  }
  return files;
}

/** Answers that cannot change while one command runs, so each is asked once per directory. */
const located = new Map<string, string>();
function locate(cwd: string, args: string[]): string | undefined {
  const key = `${cwd}\0${args.join(" ")}`;
  const known = located.get(key);
  if (known) return known;
  const found = tryGit(cwd, args)?.trim() || undefined;
  if (found) located.set(key, found);
  return found;
}

export function gitRoot(cwd: string): string | undefined {
  return locate(cwd, ["rev-parse", "--show-toplevel"]);
}

/** The worktree's own Git directory (per checkout). */
export function gitDir(root: string): string | undefined {
  return locate(root, ["rev-parse", "--absolute-git-dir"]);
}

/** The Git directory shared by all worktrees of a repository. */
export function commonDir(root: string): string | undefined {
  // Relative to `root` unless absolute; --path-format=absolute would need Git 2.31, and older Git echoes it as output.
  const dir = locate(root, ["rev-parse", "--git-common-dir"]);
  return dir === undefined ? undefined : path.resolve(root, dir);
}

/** True in a linked worktree (`git worktree add`), whose Git directory differs from the shared one. */
export function isLinkedWorktree(root: string): boolean {
  const own = gitDir(root);
  const common = commonDir(root);
  return own !== undefined && common !== undefined && real(own) !== real(common);
}

/** `file` with symlinks (and Windows short names) resolved: a checkout reached through a symlink is still the main one. */
function real(file: string): string {
  try {
    return realpathSync.native(file);
  } catch {
    return path.resolve(file);
  }
}

export function head(root: string): string | undefined {
  return tryGit(root, ["rev-parse", "HEAD"])?.trim() || undefined;
}

export function shortHead(root: string): string | undefined {
  return tryGit(root, ["rev-parse", "--short", "HEAD"])?.trim() || undefined;
}

export interface Commit {
  hash: string;
  date: string;
  subject: string;
  body: string;
  files: string[];
}

const RS = "\x1e";
const US = "\x1f";

/** Commit logs this process has read, per Git directory; a long-running viewer cannot always write the file cache. */
const COMMITS = new Map<string, { head: string; limit: number; commits: Commit[] }>();

/** Where a commit log is cached between runs (.mdpt/commits.json, src/core/state.ts#commitCache). */
export interface CommitCache {
  read(): string | undefined;
  write(text: string): void;
}

/** Recent commits with touched files, cached per HEAD in memory and in `cache`. */
export function commitLog(root: string, limit = 3000, cache?: CommitCache): Commit[] {
  const sha = head(root);
  if (!sha) return [];
  // Projects in one repository (a project and its commons folder) share the log.
  const dir = gitDir(root);
  const memo = COMMITS.get(dir ?? root);
  if (memo && memo.head === sha && memo.limit >= limit) return memo.commits.slice(0, limit);
  const commits = readCommitLog(root, cache, sha, limit);
  COMMITS.set(dir ?? root, { head: sha, limit, commits });
  return commits;
}

function readCommitLog(root: string, cache: CommitCache | undefined, sha: string, limit: number): Commit[] {
  const text = cache?.read();
  if (text) {
    try {
      const cached = JSON.parse(text) as { head: string; limit: number; commits: Commit[] };
      if (cached.head === sha && cached.limit >= limit) return cached.commits.slice(0, limit);
    } catch {
      // Rebuild a damaged cache.
    }
  }
  const raw = tryGit(root, ["log", `-n${limit}`, "--date=iso-strict", `--format=${RS}%H${US}%ad${US}%s${US}%b${US}`, "--name-only"]);
  const commits: Commit[] = [];
  for (const record of (raw ?? "").split(RS)) {
    if (!record.trim()) continue;
    const [hash, date, subject, body, files] = record.split(US);
    commits.push({
      hash: hash!,
      date: date!,
      subject: subject ?? "",
      body: (body ?? "").trim(),
      files: (files ?? "")
        .split("\n")
        .map((f) => f.trim())
        .filter(Boolean),
    });
  }
  cache?.write(JSON.stringify({ head: sha, limit, commits }));
  return commits;
}

export interface Worktree {
  path: string;
  head?: string;
  branch?: string;
  detached: boolean;
  prunable: boolean;
}

export function worktrees(root: string): Worktree[] {
  const raw = tryGit(root, ["worktree", "list", "--porcelain"]);
  if (!raw) return [];
  const result: Worktree[] = [];
  for (const block of raw.split("\n\n")) {
    const lines = block.split("\n").filter(Boolean);
    const location = lines.find((l) => l.startsWith("worktree "));
    if (!location || lines.includes("bare")) continue;
    result.push({
      path: location.slice("worktree ".length),
      head: lines.find((l) => l.startsWith("HEAD "))?.slice(5),
      branch: lines.find((l) => l.startsWith("branch "))?.slice("branch refs/heads/".length),
      detached: lines.includes("detached"),
      prunable: lines.some((l) => l.startsWith("prunable")),
    });
  }
  return result;
}

/** Commits only in `a` and only in `b`. */
export function aheadBehind(root: string, a: string, b: string): { ahead: number; behind: number } | undefined {
  const raw = tryGit(root, ["rev-list", "--left-right", "--count", `${a}...${b}`])?.trim();
  if (!raw) return undefined;
  const [ahead, behind] = raw.split(/\s+/).map(Number);
  return { ahead: ahead ?? 0, behind: behind ?? 0 };
}

export function upstream(root: string): string | undefined {
  return tryGit(root, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"])?.trim() || undefined;
}

export function defaultBranch(root: string): string | undefined {
  const remoteHead = tryGit(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])?.trim();
  if (remoteHead) return remoteHead;
  for (const candidate of ["origin/main", "origin/master", "main", "master"]) {
    if (tryGit(root, ["rev-parse", "--verify", "--quiet", candidate])) return candidate;
  }
  return undefined;
}

/** Tracked plus untracked, non-ignored files, relative to the root. */
export function listFiles(root: string): string[] {
  const raw = tryGit(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  if (raw === undefined) return [];
  return [...new Set(raw.split("\0").filter(Boolean))];
}

export function changedFiles(root: string, base?: string): string[] {
  const files = new Set<string>();
  // The base is resolved to a commit first, so a value such as --output=FILE never reaches git diff as an option.
  const commit = base === undefined ? "HEAD" : tryGit(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${base}^{commit}`])?.trim();
  if (!commit) throw new UserError(`--base ${base} is not a commit in this repository.`);
  const diff = tryGit(root, ["diff", "--name-only", "-z", commit, "--"]) ?? "";
  for (const f of diff.split("\0")) if (f) files.add(f);
  const untracked = tryGit(root, ["ls-files", "-z", "--others", "--exclude-standard"]) ?? "";
  for (const f of untracked.split("\0")) if (f) files.add(f);
  return [...files];
}

export function lastChange(root: string, file: string): number | undefined {
  const raw = tryGit(root, ["log", "-1", "--format=%ct", "--", file])?.trim();
  return raw ? Number(raw) : undefined;
}

/** Number of commits after `sinceUnix` that touch the given glob pathspecs. */
export function commitsSince(root: string, globs: string[], sinceUnix: number): number {
  if (!globs.length) return 0;
  const raw = tryGit(root, ["rev-list", "--count", `--since=${sinceUnix + 1}`, "HEAD", "--", ...globs.map((g) => `:(glob)${g}`)])?.trim();
  return raw ? Number(raw) : 0;
}
