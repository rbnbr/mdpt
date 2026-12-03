import path from "node:path";
import { dayIn, parseTime, stamp } from "./time.ts";

/** Wildcard matching in O(n·m) time: `star` matches any run of elements, `one` decides a single element. */
function wildcard(pattern: readonly string[], text: readonly string[], star: string, one: (p: string, t: string) => boolean): boolean {
  let p = 0;
  let t = 0;
  let lastStar = -1;
  let resume = 0;
  while (t < text.length) {
    if (p < pattern.length && pattern[p] === star) {
      lastStar = p++;
      resume = t;
    } else if (p < pattern.length && one(pattern[p]!, text[t]!)) {
      p++;
      t++;
    } else if (lastStar >= 0) {
      p = lastStar + 1;
      t = ++resume;
    } else return false;
  }
  while (pattern[p] === star) p++;
  return p === pattern.length;
}

const segment = (pattern: string, name: string) => wildcard([...pattern], [...name], "*", (p, t) => p === "?" || p === t);

/**
 * A glob of `**`, `*` and `?` as a matcher that runs in O(n·m) time. A regular expression would backtrack
 * polynomially on repeated stars, and both globs and file names come from tracked files. Like
 * path.matchesGlob, such a glob matches no dot file or folder. Other syntax returns undefined.
 */
function simpleGlob(glob: string): ((file: string) => boolean) | undefined {
  if (/[[\]{}()!+@\\]/.test(glob) || glob.startsWith(".") || glob.includes("/.")) return undefined;
  const parts = glob.split("/");
  if (parts.some((part) => part.includes("**") && part !== "**")) return undefined;
  // A trailing `**` after a folder matches at least one name inside it.
  if (parts.length > 1 && parts.at(-1) === "**") parts.splice(-1, 1, "*", "**");
  return (file) => {
    const names = file.split("/");
    return !names.some((name) => name.startsWith(".")) && wildcard(parts, names, "**", segment);
  };
}

/** path.matchesGlob backtracks exponentially on extglobs and polynomially on stars: a glob beyond these bounds matches nothing. */
function bounded(glob: string): boolean {
  return !glob.includes("(") && glob.split("/").every((part) => part === "**" || (part.match(/\*/g)?.length ?? 0) <= 2);
}

/**
 * Tests paths against a fixed set of globs. Compiling the globs once matters on large repositories,
 * where path.matchesGlob re-parsed every pattern for every file.
 */
export function globMatcher(globs: readonly string[]): (file: string) => boolean {
  const compiled = globs.map((glob) => simpleGlob(glob) ?? (bounded(glob) ? (file: string) => path.matchesGlob(file, glob) : () => false));
  return (file) => compiled.some((matches) => matches(file));
}

/** The value of the environment variable `MDPT_<name>`; an empty one counts as unset. */
export function env(name: string): string | undefined {
  return process.env[`MDPT_${name}`] || undefined;
}

/** Current time; `MDPT_NOW` pins it for tests and reproducible exports. */
export function now(): Date {
  const pinned = env("NOW");
  return pinned ? new Date(pinned) : new Date();
}

/** Calendar date YYYY-MM-DD in `zone` (default: local). */
function isoDate(date: Date = now(), zone?: string): string {
  return dayIn(date, zone);
}

export function today(zone?: string): string {
  return isoDate(now(), zone);
}

export function isoTime(date: Date = now()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** "YYYY-MM-DD HH:MM" in `zone` (default: local), for human-facing lines. */
export function shortTime(date: Date = now(), zone?: string): string {
  return stamp(date.toISOString(), zone);
}

export const parseDate = parseTime;

export function daysSince(value: string | undefined, reference: Date = now()): number | undefined {
  const date = parseDate(value);
  if (!date) return undefined;
  return Math.floor((reference.getTime() - date.getTime()) / 86_400_000);
}

/** Parses durations such as `90m`, `24h`, `7d` or `2w` into milliseconds. */
export function parseDuration(value: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*(m|h|d|w)$/.exec(value.trim());
  if (!match) throw new Error(`Invalid duration "${value}"; use e.g. 90m, 24h, 7d or 2w.`);
  const unit = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[match[2] as "m" | "h" | "d" | "w"];
  return Number(match[1]) * unit;
}

export function ago(value: string | undefined, reference: Date = now()): string {
  const date = parseDate(value);
  if (!date) return "?";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value ?? "")) {
    const days = Math.round((parseDate(isoDate(reference))!.getTime() - date.getTime()) / 86_400_000);
    return days <= 0 ? "today" : `${days}d ago`;
  }
  const minutes = Math.round((reference.getTime() - date.getTime()) / 60_000);
  if (minutes < 60) return `${Math.max(minutes, 0)}m ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)}h ago`;
  return `${Math.round(minutes / 1440)}d ago`;
}

export function truncate(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

export function list(value: unknown): string[] {
  if (value === undefined || value === null || value === "") return [];
  if (Array.isArray(value)) return value.filter((v) => v !== null && v !== "").map((v) => String(v));
  return String(value)
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

export function unique<T>(values: Iterable<T>): T[] {
  return [...new Set(values)];
}

export class UserError extends Error {}

/** A relative path with forward slashes: the form mdpt stores, prints and links on every platform. */
export function slashed(file: string): string {
  return path.sep === "/" ? file : file.split(path.sep).join("/");
}

/** Text with LF line ends. A Windows checkout (core.autocrlf) holds CRLF; mdpt writes and compares LF. */
export function lf(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

/** `text` as a whole number of at least `min`; anything else is refused, naming `what` (a flag or field). */
export function wholeNumber(text: string, what: string, min = 0): number {
  const value = /^[+-]?\d+$/.test(text.trim()) ? Number(text) : NaN;
  if (!Number.isSafeInteger(value) || value < min)
    throw new UserError(`${what} takes a whole number${min > 0 ? ` of at least ${min}` : min === 0 ? " (0 or more)" : ""}, not "${text}".`);
  return value;
}

/** `text` as a finite number; anything else is refused, naming `what`. */
export function finiteNumber(text: string, what: string): number {
  const value = text.trim() ? Number(text) : NaN;
  if (!Number.isFinite(value)) throw new UserError(`${what} takes a number, not "${text}".`);
  return value;
}

/** A link target with its percent escapes decoded; a malformed one stays as written instead of failing the command. */
export function decodeLink(target: string): string {
  try {
    return decodeURI(target);
  } catch {
    return target;
  }
}
