import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { symlinkOn } from "./fsutil.ts";
import { listFiles } from "./git.ts";
import { summary } from "./items.ts";
import type { Project } from "./project.ts";
import { linkedProjects } from "./registry.ts";
import { scriptPurpose } from "./tools.ts";
import { globMatcher } from "./util.ts";

export interface SearchHit {
  /** Key of the project the hit belongs to when searching beyond this project. */
  project?: string;
  kind: string;
  ref: string;
  title: string;
  status?: string;
  snippet: string;
  score: number;
}

interface Doc {
  kind: string;
  ref: string;
  title: string;
  status?: string;
  fields: { text: string; weight: number }[];
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);
}

function snippet(text: string, terms: string[]): string {
  const flat = text.replace(/\s+/g, " ");
  const lower = flat.toLowerCase();
  const at = Math.max(0, Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0), flat.length));
  const start = Math.max(0, at - 60);
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + 160).trim()}${start + 160 < flat.length ? "…" : ""}`;
}

/** BM25 over items, configured documents and scripts. */
export function search(project: Project, query: string, options: { limit?: number; kinds?: string[]; statuses?: string[] } = {}): SearchHit[] {
  const docs: Doc[] = project.items().map((item) => ({
    kind: item.type,
    ref: item.id,
    title: item.title,
    status: item.status,
    fields: [
      { text: `${item.title} ${item.id} ${item.legacy ? `#${item.legacy}` : ""}`, weight: 3 },
      { text: `${item.tags.join(" ")} ${item.kind ?? ""}`, weight: 2 },
      { text: item.body, weight: 1 },
    ],
  }));
  const files = project.isGit ? listFiles(project.root) : [];
  const docGlobs = globMatcher(project.config.search);
  const scriptGlobs = globMatcher(project.config.scripts);
  for (const file of files) {
    const isDoc = docGlobs(file);
    const isScript = scriptGlobs(file);
    if (!isDoc && !isScript) continue;
    const full = path.join(project.root, file);
    // A tracked symlink may point anywhere on the host: its target never enters the results.
    if (symlinkOn(project.root, full)) continue;
    try {
      if (statSync(full).size > 1024 * 1024) continue;
      const text = readFileSync(full, "utf8");
      if (isScript) {
        docs.push({
          kind: "script",
          ref: file,
          title: scriptPurpose(text) ?? path.basename(file),
          fields: [
            { text: `${file} ${scriptPurpose(text) ?? ""}`, weight: 3 },
            { text: text.slice(0, 4000), weight: 0.5 },
          ],
        });
      } else {
        const heading = /^#\s+(.+)$/m.exec(text)?.[1] ?? path.basename(file);
        docs.push({
          kind: "doc",
          ref: file,
          title: heading,
          fields: [
            { text: `${file} ${heading}`, weight: 2 },
            { text, weight: 1 },
          ],
        });
      }
    } catch {
      // Skip unreadable files.
    }
  }
  const filtered = docs.filter(
    (d) =>
      (!options.kinds?.length || options.kinds.includes(d.kind)) &&
      (!options.statuses?.length || (d.status !== undefined && options.statuses.includes(d.status))),
  );
  const terms = [...new Set(tokens(query))];
  if (!terms.length) return [];

  const tokenized = filtered.map((doc) => doc.fields.map((f) => ({ tokens: tokens(f.text), weight: f.weight })));
  const lengths = tokenized.map((fields) => fields.reduce((sum, f) => sum + f.tokens.length * f.weight, 0));
  const average = lengths.reduce((a, b) => a + b, 0) / Math.max(lengths.length, 1) || 1;
  const df = new Map<string, number>();
  for (const fields of tokenized) {
    const present = new Set(fields.flatMap((f) => f.tokens));
    for (const term of terms) if ([...present].some((t) => t.startsWith(term))) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const k1 = 1.2;
  const b = 0.75;
  const hits: SearchHit[] = [];
  tokenized.forEach((fields, index) => {
    let score = 0;
    for (const term of terms) {
      let tf = 0;
      for (const field of fields) for (const t of field.tokens) if (t === term || (term.length >= 4 && t.startsWith(term))) tf += field.weight;
      if (!tf) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (filtered.length - n + 0.5) / (n + 0.5));
      score += (idf * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * lengths[index]!) / average));
    }
    if (score <= 0) return;
    const doc = filtered[index]!;
    const item = doc.kind !== "doc" && doc.kind !== "script" ? project.tryResolve(doc.ref) : undefined;
    hits.push({
      kind: doc.kind,
      ref: doc.ref,
      title: doc.title,
      status: doc.status,
      score,
      snippet: item ? (summary(item) ?? "") : snippet(doc.fields.at(-1)!.text, terms),
    });
  });
  return hits.sort((a, b) => b.score - a.score).slice(0, options.limit ?? 10);
}

/** Searches this project, its linked projects and the commons; hits from elsewhere carry their key. */
export function searchAll(project: Project, query: string, options: { limit?: number; kinds?: string[]; statuses?: string[] } = {}): SearchHit[] {
  const hits = search(project, query, { ...options, limit: 50 });
  for (const [key, other] of linkedProjects(project)) {
    for (const hit of search(other, query, { ...options, limit: 50 }))
      hits.push({ ...hit, project: key, ref: hit.kind === "doc" || hit.kind === "script" ? hit.ref : `${key}:${hit.ref}` });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, options.limit ?? 10);
}
