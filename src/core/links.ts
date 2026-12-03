import path from "node:path";
import { getSection, parseBody, renderBody, setSection } from "./body.ts";
import { readOwn, writeAtomic } from "./fsutil.ts";
import { ID_SOURCE } from "./idpattern.ts";
import { parseItem, serializeItem } from "./items.ts";
import type { Project } from "./project.ts";
import { tryLocate } from "./registry.ts";
import { firstLine } from "./markdown.ts";
import { stamp } from "./time.ts";
import type { Item } from "./types.ts";

/*
 * Links between items. Every reference to an item is a clickable relative link in the Markdown:
 * the generated Related and Decisions sections, and item IDs mentioned in the text.
 */

function linkText(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/([\[\]])/g, "\\$1")
    .trim();
}

/** Relative link from one item file to another file of the repository. */
export function relativeLink(fromFile: string, toFile: string): string {
  const relative = path.posix.relative(path.posix.dirname(fromFile.split(path.sep).join("/")), toFile.split(path.sep).join("/"));
  return encodeURI(relative || path.posix.basename(toFile));
}

function itemLink(project: Project, from: Item, ref: string, byId: Map<string, Item>): string {
  if (!ref.includes(":")) {
    const target = byId.get(ref);
    return target ? `[${linkText(target.title)}](${relativeLink(from.file, target.file)})` : ref;
  }
  // Another project: plain text unless the project map gives that project a URL.
  const key = ref.slice(0, ref.indexOf(":"));
  const base = project.config.urls[key];
  const found = base ? tryLocate(project, ref) : undefined;
  return found ? `[${linkText(found.item.title)}](${base!.replace(/\/$/, "")}/${encodeURI(found.item.file.split(path.sep).join("/"))}) (${ref})` : ref;
}

export interface Index {
  byId: Map<string, Item>;
  children: Map<string, string[]>;
  neededBy: Map<string, string[]>;
  relatedFrom: Map<string, string[]>;
  supersededBy: Map<string, string[]>;
  predecessors: Map<string, string[]>;
}

function push(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function buildIndex(items: Item[]): Index {
  const index: Index = {
    byId: new Map(items.map((i) => [i.id, i])),
    children: new Map(),
    neededBy: new Map(),
    relatedFrom: new Map(),
    supersededBy: new Map(),
    predecessors: new Map(),
  };
  for (const item of items) {
    if (item.parent) push(index.children, item.parent, item.id);
    for (const id of item.depends) push(index.neededBy, id, item.id);
    for (const id of item.related) push(index.relatedFrom, id, item.id);
    for (const id of item.supersedes) push(index.supersededBy, id, item.id);
    if (item.successor) push(index.predecessors, item.successor, item.id);
  }
  return index;
}

/** The Related section: both directions of every relation, one link per line, sorted by ID. */
function relatedText(project: Project, item: Item, index: Index): string {
  const lines: string[] = [];
  const add = (label: string, ids: Iterable<string>) => {
    for (const id of [...new Set(ids)].filter((id) => id !== item.id).sort()) lines.push(`- ${label}: ${itemLink(project, item, id, index.byId)}`);
  };
  add("Parent", item.parent ? [item.parent] : []);
  add("Child", index.children.get(item.id) ?? []);
  add("Depends on", item.depends);
  add("Needed by", index.neededBy.get(item.id) ?? []);
  add("Related", [...item.related, ...(index.relatedFrom.get(item.id) ?? [])]);
  add("Supersedes", item.supersedes);
  add("Superseded by", index.supersededBy.get(item.id) ?? []);
  add("Successor", item.successor ? [item.successor] : []);
  add("Predecessor", index.predecessors.get(item.id) ?? []);
  return lines.join("\n");
}

/** The Decisions section: the item's answered questions, each as a link followed by the answer. */
function decisionsText(project: Project, item: Item, index: Index): string {
  return (index.children.get(item.id) ?? [])
    .map((id) => index.byId.get(id)!)
    .filter((child) => child.kind === "question" && child.status === "answered")
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(
      (q) =>
        `- ${itemLink(project, item, q.id, index.byId)}: ${(firstLine(getSection(q.body, "answer")) ?? "(no answer recorded)").trim()}${q.closed ? ` (${stamp(q.closed, project.zone)})` : ""}`,
    )
    .join("\n");
}

function withGenerated(project: Project, item: Item, index: Index): string {
  let body = item.body;
  const has = (key: string) => project.schema.of(item).sections.some((s) => s.key === key);
  const set = (key: string, text: string) => {
    if ((getSection(body, key) ?? "") !== text) body = setSection(body, key, text, { generated: true });
  };
  set("related", relatedText(project, item, index));
  set("decisions", has("decisions") ? decisionsText(project, item, index) : "");
  return body;
}

/** Items whose generated sections no longer match their links (after a merge or a hand edit). */
export function staleGenerated(project: Project): string[] {
  const items = project.items();
  const index = buildIndex(items);
  return items.filter((item) => withGenerated(project, item, index) !== item.body).map((item) => item.id);
}

/** Rewrites the generated sections of every item whose links changed; returns the files written. */
export function refreshGenerated(project: Project): string[] {
  const items = project.items();
  const index = buildIndex(items);
  const changed: string[] = [];
  for (const item of items) {
    const body = withGenerated(project, item, index);
    if (body === item.body) continue;
    const file = path.join(project.root, item.file);
    // Re-read, so a concurrent change of another field is not overwritten with a stale copy.
    const fresh = parseItem(readOwn(project.root, file)!, item.file);
    fresh.body = withGenerated(project, fresh, index);
    writeAtomic(project.root, file, serializeItem(fresh));
    changed.push(item.file);
  }
  if (changed.length) project.invalidate();
  return changed;
}

const TOKEN = new RegExp(
  [
    "(!?\\[[^\\]\\n]*\\]\\([^)\\n]*\\))", // 1: an existing link or image
    "(<[a-z][a-z0-9+.-]*:[^>\\s]*>|\\b[a-z][a-z0-9+.-]*://[^\\s)]+)", // 2: an autolink or a URL
    "(`+)([^`\\n]*?)\\3", // 3, 4: a code span
    `(?<![A-Za-z0-9_/#@:.-])(${ID_SOURCE})(?![A-Za-z0-9_/-]|\\.[A-Za-z0-9])`, // 5: an ID as a whole word
  ].join("|"),
  "g",
);
const BARE_ID = new RegExp(`^${ID_SOURCE}$`);

/**
 * Turns item IDs in typed text into relative links. A token is linked only when it equals the full
 * ID of an existing item and stands outside code blocks, longer code spans, links and URLs; a code
 * span that holds exactly one ID is linked as a whole.
 */
export function linkIds(text: string, from: Item, byId: Map<string, Item>): string {
  let fence = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fence = !fence;
        return line;
      }
      if (fence || /^( {4}|\t)/.test(line)) return line;
      return line.replace(TOKEN, (whole, link, url, ticks, code, id) => {
        if (link || url) return whole;
        const candidate = id ?? (ticks && BARE_ID.test(code) ? code : undefined);
        const target = candidate ? byId.get(candidate) : undefined;
        if (!target || target.id === from.id) return whole;
        return `[${ticks ? `\`${candidate}\`` : candidate}](${relativeLink(from.file, target.file)})`;
      });
    })
    .join("\n");
}

/** Links the IDs in every typed section of an item's body. */
export function linkBody(body: string, from: Item, byId: Map<string, Item>): string {
  const parsed = parseBody(body);
  let changed = false;
  for (const part of parsed.parts) {
    if (part.generated) continue;
    const next = linkIds(part.content, from, byId);
    if (next !== part.content) {
      part.content = next;
      changed = true;
    }
  }
  const preamble = linkIds(parsed.preamble, from, byId);
  if (preamble !== parsed.preamble) {
    parsed.preamble = preamble;
    changed = true;
  }
  return changed ? renderBody(parsed) : body;
}

/** One Relevant files line: the ref as a link to the file or directory, then the reason. */
export function refLine(from: Item, ref: string, reason: string): string {
  const target = ref.split("#")[0]!;
  return `- [${linkText(ref)}](${relativeLink(from.file, target) || "."}): ${reason.trim().replace(/\s+/g, " ")}`;
}

/** The refs whose Relevant files line also gives a reason. */
export function refsWithReason(text: string | undefined): string[] {
  return [...(text ?? "").matchAll(/^\s*[-*]\s+\[((?:[^\]\\]|\\.)+)\]\([^)]*\)\s*:\s*\S/gm)].map((m) => m[1]!.replace(/\\([\[\]])/g, "$1"));
}

/** The refs named by the lines of a Relevant files section. */
export function refsInSection(text: string | undefined): string[] {
  return [...(text ?? "").matchAll(/^\s*[-*]\s+\[((?:[^\]\\]|\\.)+)\]\(/gm)].map((m) => m[1]!.replace(/\\([\[\]])/g, "$1"));
}
