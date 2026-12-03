import { criteria, getSection, parseBody, renderBody, setSection, type Criterion } from "./body.ts";
import { SAFE_ID } from "./ids.ts";
import { firstLine, splitFrontmatter, stringifyFrontmatter } from "./markdown.ts";
import { BUILTIN_SCHEMA, DEFAULT_KIND, type KindDef } from "./schema.ts";
import { ITEM_TYPES, RESOLVED, TERMINAL, type Item, type ItemType } from "./types.ts";
import { list } from "./util.ts";

type ListKey = "depends" | "related" | "supersedes" | "tags" | "metrics" | "refs";

/** Frontmatter keys in canonical order; the second entry is the YAML spelling. */
const FIELDS: [keyof Item, string][] = [
  ["id", "id"],
  ["type", "type"],
  ["kind", "kind"],
  ["title", "title"],
  ["status", "status"],
  ["parent", "parent"],
  ["depends", "depends"],
  ["related", "related"],
  ["supersedes", "supersedes"],
  ["successor", "successor"],
  ["priority", "priority"],
  ["tags", "tags"],
  ["refs", "refs"],
  ["session", "session"],
  ["created", "created"],
  ["updated", "updated"],
  ["started", "started"],
  ["closed", "closed"],
  ["reviewed", "reviewed"],
  ["rescoped", "rescoped"],
  ["reviewEvery", "review_every"],
  ["declared", "declared"],
  ["verified", "verified"],
  ["metrics", "metrics"],
  ["legacy", "legacy"],
  ["source", "source"],
];
/** Keys every item file carries, also when empty, so a reader sees that nothing is set. */
const ALWAYS = new Set(["id", "type", "kind", "title", "status", "parent", "depends", "related", "tags", "created", "updated"]);
const LIST_KEYS = new Set<keyof Item>(["depends", "related", "supersedes", "tags", "metrics", "refs"]);
const YAML_TO_KEY = new Map(FIELDS.map(([key, yaml]) => [yaml, key]));

export function fieldKey(name: string): keyof Item | undefined {
  return YAML_TO_KEY.get(name) ?? (FIELDS.some(([key]) => key === name) ? (name as keyof Item) : undefined);
}

export function isListField(key: keyof Item): key is ListKey {
  return LIST_KEYS.has(key);
}

function text(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return String(value);
}

/** Parses an item file. */
export function parseItem(source: string, file: string): Item {
  const { data, body } = splitFrontmatter(source, file);
  const id = text(data.id);
  if (!id) throw new Error(`${file}: missing id`);
  if (!SAFE_ID.test(id)) throw new Error(`${file}: invalid id "${id}" (letters, digits, - and _ only)`);
  const rawType = text(data.type) ?? "";
  const type = rawType as ItemType;
  const kind = text(data.kind);
  const status = text(data.status);
  if (!ITEM_TYPES.includes(type)) throw new Error(`${file}: unknown type "${rawType}"`);
  const item: Item = {
    id,
    type,
    kind: kind ?? DEFAULT_KIND[type],
    title: text(data.title) ?? "(untitled)",
    status: status ?? BUILTIN_SCHEMA.of({ type, kind }).lifecycle.initial,
    depends: [],
    related: [],
    supersedes: [],
    tags: [],
    metrics: [],
    refs: [],
    created: text(data.created) ?? "",
    updated: text(data.updated) ?? text(data.created) ?? "",
    extra: {},
    body,
    file,
  };
  for (const [name, value] of Object.entries(data)) {
    const key = YAML_TO_KEY.get(name);
    if (!key) {
      item.extra[name] = value;
    } else if (isListField(key)) {
      item[key] = list(value);
    } else if (key === "reviewEvery") {
      const days = Number(value);
      if (Number.isFinite(days) && days > 0) item.reviewEvery = days;
    } else if (!["id", "type", "kind", "title", "status", "created", "updated"].includes(key)) {
      (item as unknown as Record<string, unknown>)[key] = text(value);
    }
  }
  return item;
}

export function serializeItem(item: Item): string {
  const entries: [string, unknown][] = FIELDS.map(([key, yaml]) => [yaml, item[key]]);
  // A field's own key wins: an extra key of the same name would be a second, unreadable copy.
  for (const [key, value] of Object.entries(item.extra)) if (!YAML_TO_KEY.has(key)) entries.push([key, value]);
  const body = item.body.trim();
  return `${stringifyFrontmatter(entries, ALWAYS)}${body ? `\n${body}\n` : ""}`;
}

/** Keys of the checkbox sections; the first one present in an item holds its criteria. */
const ACCEPTANCE_SECTIONS = ["acceptance", "exit-criteria"];
const OUTCOME_SECTIONS = ["outcome"];
const LEAD_SECTIONS = ["goal", "symptom", "direction", "idea", "question", "rule", "note", "hypothesis", "decision", "summary"];

export function acceptance(item: Item): Criterion[] {
  return criteria(getSection(item.body, ACCEPTANCE_SECTIONS));
}

export function outcome(item: Item): string | undefined {
  return getSection(item.body, OUTCOME_SECTIONS) || undefined;
}

/** First sentence of a long line, so imported paragraphs still read as a one-line summary. */
function sentence(line: string | undefined, max = 200): string | undefined {
  if (!line || line.length <= max) return line;
  const end = /^(.{40,}?[.!?])\s/.exec(line);
  if (end && end[1]!.length <= max) return end[1];
  // Cut before a Markdown link the limit would split, so no half link shows as raw text.
  let cut = max - 1;
  for (const link of line.matchAll(/\[[^\]]*\]\([^)]*\)/g)) {
    if (link.index < cut && cut < link.index + link[0].length) cut = link.index;
  }
  return `${line.slice(0, cut).trimEnd()}…`;
}

/** One line that says what the item is about, or what came out of it once closed. */
export function summary(item: Item): string | undefined {
  if (TERMINAL.has(item.status)) {
    const result = firstLine(outcome(item)) ?? firstLine(getSection(item.body, ["answer"])) ?? firstLine(getSection(item.body, ["disposition"]));
    if (result) return sentence(result);
  }
  const body = parseBody(item.body);
  return sentence(firstLine(getSection(item.body, LEAD_SECTIONS)) ?? firstLine(body.preamble) ?? firstLine(body.parts.find((p) => !p.generated)?.content));
}

export function isLive(item: Item): boolean {
  return !TERMINAL.has(item.status);
}

export function isResolved(item: Item): boolean {
  return RESOLVED.has(item.status);
}

export function bodyBytes(item: Item): number {
  return Buffer.byteLength(item.body, "utf8");
}

const STATUS_ICON: Record<string, string> = {
  open: "☐",
  active: "▶",
  paused: "⏸",
  done: "✔",
  dropped: "✖",
  retired: "✖",
  new: "✦",
  adopted: "✔",
  tried: "✔",
  declined: "✖",
  parked: "⏸",
  proposed: "?",
  answered: "✔",
  superseded: "↷",
  rejected: "✖",
  current: "•",
  outdated: "↷",
};

/** Status icon; rules in force and active directions get a neutral mark, not "in progress". */
export function icon(status: string, kind?: string): string {
  if (status === "active" && (kind === "rule" || kind === "direction")) return "◆";
  return STATUS_ICON[status] ?? "·";
}

const CRITERIA_LABEL = /^\s*\*\*(acceptance(?: criteria)?|exit criteria|done when)(?::\*\*|\*\*:)\s*(.*)$/i;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/;

/**
 * Moves a bold "**Acceptance:**" line written inside another section, with the list right below it,
 * into the kind's empty criteria section as checkboxes.
 */
function liftCriteria(text: string, target: string | undefined): string {
  if (!target || getSection(text, target)) return text;
  const body = parseBody(text);
  for (const part of body.parts) {
    if (part.generated) continue;
    const lines = part.content.split("\n");
    const start = lines.findIndex((line) => CRITERIA_LABEL.test(line));
    if (start < 0) continue;
    const inline = CRITERIA_LABEL.exec(lines[start]!)![2]!.trim();
    let end = start + 1;
    while (end < lines.length && (LIST_ITEM.test(lines[end]!) || (!inline && end === start + 1 && !lines[end]!.trim()))) end++;
    const listed = lines.slice(start + 1, end).flatMap((line) => LIST_ITEM.exec(line)?.[1]?.trim() || []);
    const boxes = [...(inline ? [inline] : []), ...listed].map((c) => `- [ ] ${c}`).join("\n");
    if (!boxes) continue;
    part.content = [...lines.slice(0, start), ...lines.slice(end)]
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return setSection(renderBody(body), target, boxes);
  }
  return text;
}

/**
 * Builds the body of a new item from the values given per section key. Only filled sections are
 * written; `mdpt show` and the gates name what is still required.
 */
export function templateBody(def: KindDef, values: Record<string, string | undefined>): string {
  let body = "";
  for (const section of def.sections) {
    const value = values[section.key]?.trim();
    if (value && !section.generated) body = setSection(body, section.key, value, { heading: section.heading });
  }
  return body;
}

/**
 * Merges a free-form body into a new item's sections, so section flags and a --body or --body-file
 * never replace each other. Text before the body's first section joins the lead section; a section
 * the item already has is appended to it; others are added at their place.
 */
export function mergeBody(def: KindDef, template: string, extra: string): string {
  if (!extra.trim()) return template;
  const added = parseBody(extra);
  const join = (existing: string | undefined, more: string) => (existing ? `${existing}\n\n${more}` : more);
  let result = template;
  const headingOf = (key: string, fallback: string) => def.sections.find((s) => s.key === key)?.heading ?? fallback;
  if (added.preamble) result = setSection(result, def.lead, join(getSection(result, def.lead), added.preamble), { heading: headingOf(def.lead, def.lead) });
  for (const part of added.parts) {
    if (part.generated || !part.content) continue;
    result = setSection(result, part.key, join(getSection(result, part.key), part.content), { heading: headingOf(part.key, part.heading) });
  }
  return liftCriteria(result, def.sections.find((s) => s.criteria)?.key);
}
