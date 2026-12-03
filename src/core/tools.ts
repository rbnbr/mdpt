import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { globMatcher } from "./util.ts";
import { symlinkOn } from "./fsutil.ts";
import { listFiles, tryGit } from "./git.ts";
import type { Project } from "./project.ts";

const SCRIPT_EXT = /\.(py|sh|bash|mjs|cjs|js|ts|rb|pl|ps1|R|jl)$/;

export interface ScriptInfo {
  path: string;
  purpose?: string;
  lines: number;
  /** Other tracked files that mention the script's file name. */
  references: number;
  similar: { path: string; score: number }[];
}

/** First comment line or docstring: the script's one-line purpose. */
export function scriptPurpose(text: string): string | undefined {
  const lines = text.split("\n").slice(0, 40);
  let inDoc: string | undefined;
  for (const raw of lines) {
    const line = raw.trim();
    if (inDoc) {
      const body = line.replace(inDoc, "").trim();
      if (body) return body;
      if (line.includes(inDoc)) inDoc = undefined;
      continue;
    }
    if (!line || line.startsWith("#!") || /^#\s*-\*-/.test(line) || /^(import|from|use|require|set -|"use strict")/.test(line)) continue;
    const doc = /^(?:r|u)?("""|''')(.*)$/.exec(line);
    if (doc) {
      const rest = doc[2]!.replace(doc[1]!, "").trim();
      if (rest) return rest;
      inDoc = doc[1];
      continue;
    }
    const comment = /^(?:#+|\/\/+|\/\*+|\*|--|%)\s*(.*?)\s*(?:\*\/)?$/.exec(line);
    if (comment) {
      if (comment[1] && !/^(eslint|@ts-|prettier|SPDX|Copyright|©)/i.test(comment[1])) return comment[1];
      continue;
    }
    return undefined;
  }
  return undefined;
}

function shingles(text: string): Set<string> {
  const set = new Set<string>();
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (line.length < 8 || /^(#|\/\/|import |from |\}|\)|end$)/.test(line)) continue;
    set.add(createHash("sha1").update(line).digest("hex").slice(0, 12));
  }
  return set;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const value of a) if (b.has(value)) shared++;
  return shared / (a.size + b.size - shared);
}

/** Files above this size are data, not callers; the reference count skips them (halves the scan on large repositories). */
const REFERENCE_MAX_BYTES = 256 * 1024;

export function scriptInventory(project: Project, threshold = 0.5): ScriptInfo[] {
  const all = listFiles(project.root);
  const isScript = globMatcher(project.config.scripts);
  // A tracked symlink may point anywhere on the host: only the repository's own scripts are read.
  const files = all.filter((file) => SCRIPT_EXT.test(file) && isScript(file) && !symlinkOn(project.root, path.join(project.root, file)));
  const texts = new Map<string, string>();
  for (const file of files) {
    try {
      if (statSync(path.join(project.root, file)).size < 2 * 1024 * 1024) texts.set(file, readFileSync(path.join(project.root, file), "utf8"));
    } catch {
      // Unreadable files are skipped.
    }
  }
  const references = countReferences(project, all, [...texts.keys()]);
  const prints = new Map([...texts].map(([file, text]) => [file, shingles(text)]));
  const scripts = [...texts.keys()];
  const similar = new Map<string, { path: string; score: number }[]>();
  for (let i = 0; i < scripts.length; i++) {
    for (let j = i + 1; j < scripts.length; j++) {
      const a = scripts[i]!;
      const b = scripts[j]!;
      if (path.extname(a) !== path.extname(b)) continue;
      const score = jaccard(prints.get(a)!, prints.get(b)!);
      if (score < threshold) continue;
      similar.set(a, [...(similar.get(a) ?? []), { path: b, score }]);
      similar.set(b, [...(similar.get(b) ?? []), { path: a, score }]);
    }
  }
  return scripts.map((file) => ({
    path: file,
    purpose: scriptPurpose(texts.get(file)!),
    lines: texts.get(file)!.split("\n").length,
    references: references.get(file) ?? 0,
    similar: (similar.get(file) ?? []).sort((x, y) => y.score - x.score),
  }));
}

/** Counts files that mention each script's base name, excluding the script itself. */
function countReferences(project: Project, all: string[], scripts: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  if (!scripts.length) return counts;
  const names = new Map<string, string[]>();
  for (const script of scripts) {
    const base = path.basename(script);
    names.set(base, [...(names.get(base) ?? []), script]);
  }
  const large = all.filter((file) => {
    try {
      return statSync(path.join(project.root, file)).size > REFERENCE_MAX_BYTES;
    } catch {
      return false;
    }
  });
  const args = ["grep", "-I", "-o", "-F", ...[...names.keys()].flatMap((base) => ["-e", base]), "--", ".", ...large.map((file) => `:(exclude,literal)${file}`)];
  const raw = tryGit(project.root, args) ?? "";
  const seen = new Set<string>();
  for (const line of raw.split("\n")) {
    const split = line.lastIndexOf(":");
    if (split < 0) continue;
    const file = line.slice(0, split);
    const base = line.slice(split + 1);
    for (const script of names.get(base) ?? []) {
      const key = `${script}\u0000${file}`;
      if (file === script || seen.has(key)) continue;
      seen.add(key);
      counts.set(script, (counts.get(script) ?? 0) + 1);
    }
  }
  return counts;
}
