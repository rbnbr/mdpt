import YAML from "yaml";

export interface Frontmatter {
  data: Record<string, unknown>;
  body: string;
}

export function splitFrontmatter(text: string, file = "file"): Frontmatter {
  const normalized = text.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return { data: {}, body: normalized };
  const end = normalized.indexOf("\n---", 4);
  if (end < 0) throw new Error(`${file}: frontmatter is not closed with ---`);
  const yaml = normalized.slice(4, end);
  let data: unknown = fastFrontmatter(yaml);
  if (data === undefined) {
    try {
      data = YAML.parse(yaml) ?? {};
    } catch (error) {
      throw new Error(`${file}: invalid frontmatter: ${(error as Error).message}`);
    }
  }
  if (typeof data !== "object" || Array.isArray(data)) throw new Error(`${file}: frontmatter must be a mapping`);
  const rest = normalized.slice(end + 4).replace(/^[^\n]*\n/, "");
  return { data: data as Record<string, unknown>, body: rest.replace(/^\n+/, "") };
}

const MISS = Symbol("miss");
const FAST_LINE = /^([A-Za-z_][A-Za-z0-9_]*):(?: (.*))?$/;
/** Plain scalars that YAML's core schema reads as something other than a string. */
const FAST_TYPED = /^(true|false|null|~|[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?\.(inf|nan))$/i;

function fastScalar(raw: string, inList: boolean): unknown {
  const value = raw.trim();
  if (value === "") return inList ? MISS : null;
  if (value.startsWith('"')) {
    if (!/^"(?:[^"\\]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})*"$/.test(value)) return MISS;
    try {
      return JSON.parse(value) as string;
    } catch {
      return MISS;
    }
  }
  if (/^[0-9]{1,15}$/.test(value)) return Number(value);
  if (!/^[A-Za-z0-9_\/.(]/.test(value) || FAST_TYPED.test(value)) return MISS;
  if (value.includes(": ") || value.includes(" #") || value.endsWith(":") || value.includes("\t")) return MISS;
  if (inList && /[,\[\]{}]/.test(value)) return MISS;
  return value;
}

function fastList(inner: string): unknown {
  const items: unknown[] = [];
  if (!inner.trim()) return items;
  let rest = inner;
  while (rest.length) {
    const quoted = /^\s*("(?:[^"\\]|\\.)*")\s*(?:,|$)/.exec(rest);
    const plain = quoted ? null : /^([^,"]*)(?:,|$)/.exec(rest);
    const match = quoted ?? plain;
    if (!match) return MISS;
    const item = fastScalar(match[1]!, true);
    if (item === MISS) return MISS;
    items.push(item);
    if (match[0].length === rest.length && match[0].endsWith(",")) return MISS;
    rest = rest.slice(match[0].length);
  }
  return items;
}

/**
 * Reads the flat frontmatter mdpt itself writes (scalars and inline lists) without the general YAML
 * parser, which dominated load time on large projects; anything else returns undefined for YAML.parse.
 */
export function fastFrontmatter(yaml: string): Record<string, unknown> | undefined {
  const data: Record<string, unknown> = {};
  for (const line of yaml.split("\n")) {
    if (line === "") continue;
    const match = FAST_LINE.exec(line);
    if (!match || match[1]! in data || match[1] === "__proto__") return undefined;
    const raw = (match[2] ?? "").trim();
    const value = raw.startsWith("[") ? (raw.endsWith("]") ? fastList(raw.slice(1, -1)) : MISS) : fastScalar(raw, false);
    if (value === MISS) return undefined;
    data[match[1]!] = value;
  }
  return data;
}

const PLAIN = /^[A-Za-z0-9_][A-Za-z0-9_.\/#@+-]*$/;
const RESERVED = /^(true|false|null|yes|no|on|off|~|[-+]?[0-9][0-9_.eE+-]*)$/i;

function flowScalar(value: unknown): string {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = String(value);
  return PLAIN.test(text) && !RESERVED.test(text) ? text : JSON.stringify(text);
}

/** Serializes flat frontmatter: scalars, block strings and inline lists, in the given key order. */
export function stringifyFrontmatter(entries: [string, unknown][], always: ReadonlySet<string> = new Set()): string {
  const lines: string[] = [];
  for (const [key, value] of entries) {
    if (value === undefined || value === null || value === "") {
      if (always.has(key)) lines.push(`${key}:`);
      continue;
    }
    if (Array.isArray(value)) {
      if (value.length === 0) {
        if (always.has(key)) lines.push(`${key}: []`);
        continue;
      }
      lines.push(`${key}: [${value.map(flowScalar).join(", ")}]`);
    } else if (typeof value === "object") {
      lines.push(YAML.stringify({ [key]: value }, { lineWidth: 0 }).trimEnd());
    } else {
      lines.push(YAML.stringify({ [key]: value }, { lineWidth: 0 }).trimEnd());
    }
  }
  return `---\n${lines.join("\n")}\n---\n`;
}

export interface Section {
  heading: string;
  /** Line index of the heading. */
  start: number;
  /** Line index after the last content line. */
  end: number;
}

/**
 * The text of a `## Heading` line without its closing hashes, or undefined for any other line. The
 * closing hashes are cut by hand: a pattern for them backtracks cubically on a long line.
 */
export function level2Heading(line: string): string | undefined {
  const match = /^##\s+(.*)$/s.exec(line);
  if (!match) return undefined;
  const text = match[1]!.trimEnd();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  return text.slice(0, end).trimEnd() || undefined;
}

/** Level-2 sections of a Markdown body; headings inside code fences are ignored. */
export function sections(body: string): Section[] {
  const lines = body.split("\n");
  const found: Section[] = [];
  let fence = false;
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) return;
    const heading = level2Heading(line);
    if (heading !== undefined) {
      const previous = found.at(-1);
      if (previous) previous.end = index;
      found.push({ heading, start: index, end: lines.length });
    }
  });
  return found;
}

function matches(section: Section, names: readonly string[]): boolean {
  const heading = section.heading.toLowerCase();
  return names.some((name) => heading === name.toLowerCase());
}

export function getSection(body: string, names: readonly string[]): string | undefined {
  const lines = body.split("\n");
  const section = sections(body).find((s) => matches(s, names));
  if (!section) return undefined;
  return lines
    .slice(section.start + 1, section.end)
    .join("\n")
    .trim();
}

/** Replaces a section's content, or appends the section at the end of the body. */
export function setSection(body: string, name: string, content: string): string {
  const lines = body.split("\n");
  const section = sections(body).find((s) => matches(s, [name]));
  const block = content.trim() ? ["", content.trim(), ""] : [""];
  if (!section) return `${body.trimEnd()}\n\n## ${name}\n${block.join("\n").replace(/^\n/, "")}`.replace(/^\n+/, "");
  const next = [...lines.slice(0, section.start + 1), ...block.slice(1), ...lines.slice(section.end)];
  return next.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** Appends a line at the end of a section, creating the section if needed. */
export function appendToSection(body: string, name: string, line: string): string {
  const existing = getSection(body, [name]);
  return setSection(body, name, existing ? `${existing}\n${line}` : line);
}

export interface Checkbox {
  text: string;
  done: boolean;
}

export function checkboxes(text: string | undefined): Checkbox[] {
  if (!text) return [];
  const boxes: Checkbox[] = [];
  for (const line of text.split("\n")) {
    const match = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line);
    if (match) boxes.push({ done: match[1] !== " ", text: match[2]!.trim() });
  }
  return boxes;
}

/** First meaningful line of Markdown text, stripped of list markers and emphasis. */
export function firstLine(text: string | undefined): string | undefined {
  if (!text) return undefined;
  for (const raw of text.split("\n")) {
    if (/^\s*#/.test(raw)) continue;
    const line = raw
      .replace(/^\s*([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?/, "")
      .replace(/\*\*|__/g, "")
      .trim();
    if (line && !line.startsWith("```") && !line.startsWith("|") && !line.startsWith("<!--")) return line;
  }
  return undefined;
}
