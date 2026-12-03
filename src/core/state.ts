import { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { WORK_DIR } from "./config.ts";
import { appendOwn, guard, readOwn, Refused, STATE_DIR, writeAtomic } from "./fsutil.ts";
import { gitDir, gitRoot, tryGit, worktrees, type CommitCache } from "./git.ts";

/*
 * Local, uncommitted state lives in one visible folder per checkout, <project>/.mdpt/, with or without
 * Git: the lock, the commit-log cache, the current session, session
 * files with their owner messages, the board and exports. Its own .gitignore (`*`) keeps it out of Git
 * without touching the user's .gitignore. Every tracked file is untrusted: while Git
 * tracks anything in it, a pull request could plant a queue that agents would read as owner messages,
 * so mdpt neither reads nor writes the folder then.
 */

export { STATE_DIR };
const IGNORE = "# Local state of mdpt: sessions, owner messages, lock, caches. Never committed.\n*\n";

export function stateDir(root: string): string {
  return path.join(root, STATE_DIR);
}

/** Tracked files under .mdpt/, asked once per state of the index. */
const tracked = new Map<string, string[]>();
function trackedState(root: string): string[] {
  const dir = gitDir(root);
  if (!dir) return [];
  const index = statSync(path.join(dir, "index"), { throwIfNoEntry: false });
  const key = `${root}\0${index?.mtimeMs ?? 0}\0${index?.size ?? 0}`;
  const known = tracked.get(key);
  if (known) return known;
  const files = (tryGit(root, ["ls-files", "-z", "--", STATE_DIR]) ?? "").split("\0").filter(Boolean);
  tracked.set(key, files);
  return files;
}

/** Refuses the state folder of `root` while Git tracks any file in it. */
function checkState(root: string): void {
  const files = trackedState(root);
  if (!files.length) return;
  const shown = files.slice(0, 3).join(", ") + (files.length > 3 ? ` and ${files.length - 3} more` : "");
  throw new Refused(
    `Git tracks ${shown} in ${STATE_DIR}/, which holds mdpt's local state: session files with owner messages, the lock, caches. ` +
      `A commit or pull request may have added it, and mdpt would read it as your messages. ` +
      `mdpt neither reads nor writes ${STATE_DIR}/ until it is untracked: git rm -r --cached ${STATE_DIR} and commit.`,
  );
}

/** Creates the state folder with its self-ignoring .gitignore when missing. */
export function ensureState(root: string): boolean {
  checkState(root);
  const ignore = guard(root, path.join(stateDir(root), ".gitignore"));
  if (existsSync(ignore)) return false;
  mkdirSync(path.dirname(ignore), { recursive: true });
  writeFileSync(ignore, IGNORE);
  return true;
}

/** Path of a state file, checked: not tracked, no symlink on its way. With `write`, the folder exists afterwards. */
export function statePath(root: string, relative: string, write = false): string {
  if (write) ensureState(root);
  else checkState(root);
  return guard(root, path.join(stateDir(root), relative));
}

export function readState(root: string, relative: string): string | undefined {
  return readOwn(root, statePath(root, relative));
}

export function writeState(root: string, relative: string, content: string): string {
  const file = statePath(root, relative, true);
  writeAtomic(root, file, content);
  return file;
}

export function appendState(root: string, relative: string, text: string): void {
  appendOwn(root, statePath(root, relative, true), text);
}

/** The commit-log cache in .mdpt/commits.json; optional, so a refused or read-only folder only skips it. */
export function commitCache(root: string): CommitCache {
  return {
    read: () => {
      try {
        return readState(root, "commits.json");
      } catch {
        return undefined;
      }
    },
    write: (text) => {
      try {
        writeState(root, "commits.json", text);
      } catch {
        // The cache is optional.
      }
    },
  };
}

const shared = new Map<string, string>();

/**
 * The project root whose .mdpt/ holds state shared by all worktrees of a repository (the board): the
 * same project in the main checkout, the first entry of `git worktree list`. Without Git, or when that
 * checkout lacks the project, it is the project itself.
 */
export function sharedRoot(root: string): string {
  const known = shared.get(root);
  if (known) return known;
  let result = root;
  const top = gitRoot(root);
  const main = top ? worktrees(root)[0]?.path : undefined;
  if (top && main) {
    const candidate = path.join(main, path.relative(top, realpathSync(root)));
    if (path.resolve(candidate) !== realpathSync(root) && existsSync(path.join(candidate, WORK_DIR))) result = candidate;
  }
  shared.set(root, result);
  return result;
}
