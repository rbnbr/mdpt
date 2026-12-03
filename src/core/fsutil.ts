import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { WORK_DIR } from "./config.ts";
import { lf, slashed, UserError } from "./util.ts";

const sleeper = new Int32Array(new SharedArrayBuffer(4));

function sleep(ms: number): void {
  Atomics.wait(sleeper, 0, 0, ms);
}

const held = new Set<string>();

/** A lock older than this is taken over even if its holder seems alive (a reused PID, a hung process). */
const ABANDONED_MS = 10 * 60_000;
/** A lock without an owner is taken over after this; its holder died between creating it and naming itself. */
const UNOWNED_MS = 30_000;

function readOwner(lockDir: string): string | undefined {
  try {
    return readFileSync(path.join(lockDir, "owner"), "utf8");
  } catch {
    return undefined;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** True when the lock's holder has exited, or the lock has been held far longer than any operation takes. */
function stale(lockDir: string, owner: string | undefined): boolean {
  const age = Date.now() - statSync(lockDir).mtimeMs;
  if (age > ABANDONED_MS) return true;
  const pid = Number(owner?.split(" ")[0]);
  return Number.isInteger(pid) && pid > 0 ? !alive(pid) : age > UNOWNED_MS;
}

/** Removes the lock only while it still names `owner`, so nobody removes a lock another process took meanwhile. */
function release(lockDir: string, owner: string | undefined): void {
  if (readOwner(lockDir) === owner) rmSync(lockDir, { recursive: true, force: true });
}

/**
 * Runs `fn` while holding a directory lock. Main sessions and subagents may run the CLI
 * concurrently in one checkout; read-modify-write operations go through this lock. The lock
 * names its holder's PID and a token; a waiter takes it over only once that process has exited,
 * and a holder removes only its own lock.
 */
export function withLock<T>(lockDir: string, fn: () => T, timeoutMs = 10_000): T {
  // Re-entrant within the process: an operation that holds the lock may call another that takes it.
  if (held.has(lockDir)) return fn();
  const deadline = Date.now() + timeoutMs;
  const token = `${process.pid} ${randomUUID()}`;
  mkdirSync(path.dirname(lockDir), { recursive: true });
  for (;;) {
    try {
      mkdirSync(lockDir);
      writeFileSync(path.join(lockDir, "owner"), token);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      try {
        const owner = readOwner(lockDir);
        if (stale(lockDir, owner)) {
          release(lockDir, owner);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() > deadline) throw new Error(`Timed out waiting for lock ${lockDir}`);
      sleep(25 + Math.random() * 50);
    }
  }
  held.add(lockDir);
  try {
    return fn();
  } finally {
    held.delete(lockDir);
    release(lockDir, token);
  }
}

/*
 * Every tracked file is untrusted: a pull request may change any of them or add symlinks.
 * mdpt therefore writes, renames and deletes only through the guard below, and reads its own files
 * only through readOwn, so no symlink redirects it out of the repository and no file exhausts memory.
 */

/** A write or read mdpt refuses because a symlink or the size of a file would take it beyond its paths. */
export class Refused extends UserError {}

/** Files of a project that mdpt writes besides work/: those `mdpt init` manages. */
const MANAGED = /^(?:AGENTS\.md|\.gitattributes|\.(?:agents|claude)\/skills\/[^/]+\/SKILL\.md)$/;

/** The folder of local, uncommitted state in each checkout (src/core/state.ts). */
export const STATE_DIR = ".mdpt";

/** True for a project-relative path mdpt may write: inside work/, the local state folder or a managed file. */
function writable(relative: string): boolean {
  return relative.startsWith(`${WORK_DIR}/`) || relative.startsWith(`${STATE_DIR}/`) || MANAGED.test(relative);
}

/** No item, session, KPI log or configuration comes near this size; a larger file is not read. */
export const MAX_READ_BYTES = 8 * 1024 * 1024;

function inside(root: string, file: string): string | undefined {
  const relative = path.relative(root, file);
  return relative && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative) ? relative : undefined;
}

/** The first symlink on the way from `root` (excluded) down to `file` (included), or undefined. */
export function symlinkOn(root: string, file: string): string | undefined {
  const relative = inside(root, file);
  if (!relative) return undefined;
  let current = root;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return undefined;
    if (stat.isSymbolicLink()) return current;
  }
  return undefined;
}

/**
 * The write guard: returns `file` when it lies below `root` where mdpt writes (work/, .mdpt/ and the
 * managed files) with no symlink on its way; refuses it otherwise.
 */
export function guard(root: string, file: string): string {
  const relative = inside(root, file);
  if (!relative || !writable(slashed(relative)))
    throw new Refused(`mdpt writes only in ${WORK_DIR}/, ${STATE_DIR}/ and the files mdpt init manages, not ${file}.`);
  const link = symlinkOn(root, file);
  if (link) throw new Refused(`mdpt does not write through the symlink ${slashed(path.relative(root, link))}; replace it with a regular file or folder.`);
  return file;
}

/**
 * Reads a file of the project at `root`, or undefined when it is missing. A symlink on its way or a size
 * above MAX_READ_BYTES is refused: a pull request must not make mdpt read a file outside the repository.
 */
export function readOwn(root: string, file: string): string | undefined {
  const link = symlinkOn(root, file);
  if (link) throw new Refused(`${slashed(path.relative(root, link))} is a symlink; mdpt reads and writes no file through one`);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return undefined;
  if (stat.size > MAX_READ_BYTES)
    throw new Refused(`${slashed(path.relative(root, file))} is larger than ${MAX_READ_BYTES / 1024 / 1024} MB; mdpt does not read it`);
  return lf(readFileSync(file, "utf8"));
}

/** The names in a folder of the project, none when the folder is missing or a symlink is on its way. */
export function listOwn(root: string, dir: string): string[] {
  return existsSync(dir) && !symlinkOn(root, dir) ? readdirSync(dir).sort() : [];
}

/** Writes through a temporary file and rename, so readers never see a partial file. */
export function writeAtomic(root: string, file: string, content: string): void {
  guard(root, file);
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, file);
}

/** Appends to a file, creating it and its folder when missing. */
export function appendOwn(root: string, file: string, text: string): void {
  guard(root, file);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, text);
}

/** Deletes a file if it exists. */
export function removeOwn(root: string, file: string): void {
  guard(root, file);
  rmSync(file, { force: true });
}
