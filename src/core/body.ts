import { level2Heading } from "./markdown.ts";
import { isGeneratedSection, sectionInfo, sectionKey, sectionRank } from "./sections.ts";
import { UserError } from "./util.ts";

/**
 * The body of an item: sections separated by marker lines. mdpt splits a body only at markers, so a
 * `##` line inside typed text stays text. A body without markers (an imported or hand-written file)
 * is split at its level-2 headings instead.
 */
export interface Part {
  key: string;
  heading: string;
  generated: boolean;
  content: string;
}

export interface Body {
  /** Text before the first section. */
  preamble: string;
  parts: Part[];
  /** False for a body without markers (imported or hand-written files). */
  marked: boolean;
}

/** A section marker. */
const MARKER = /^<!-- work:(section|generated) ([a-z0-9][a-z0-9-]*) -->\s*$/;
/** Any line that looks like a marker; typed text must not contain one. */
const MARKER_LIKE = /^\s*<!--\s*work:(section|generated)\b/m;

export function hasMarker(text: string): boolean {
  return MARKER_LIKE.test(text);
}

export function marker(key: string, generated = false): string {
  return `<!-- work:${generated ? "generated" : "section"} ${key} -->`;
}

function parseMarked(lines: string[]): Body {
  const parts: Part[] = [];
  const preamble: string[] = [];
  let current: { part: Part; lines: string[] } | undefined;
  const flush = () => {
    if (!current) return;
    current.part.content = current.lines.join("\n").trim();
    parts.push(current.part);
  };
  for (let i = 0; i < lines.length; i++) {
    const match = MARKER.exec(lines[i]!);
    if (!match) {
      (current ? current.lines : preamble).push(lines[i]!);
      continue;
    }
    flush();
    const key = match[2]!;
    const heading = level2Heading(lines[i + 1] ?? "");
    if (heading !== undefined) i++;
    current = { part: { key, heading: heading ?? sectionInfo(key)?.heading ?? key, generated: match[1] === "generated", content: "" }, lines: [] };
  }
  flush();
  return { preamble: preamble.join("\n").trim(), parts, marked: true };
}

function parsePlain(lines: string[]): Body {
  const parts: Part[] = [];
  const preamble: string[] = [];
  let current: { part: Part; lines: string[] } | undefined;
  let fence = false;
  const flush = () => {
    if (!current) return;
    current.part.content = current.lines.join("\n").trim();
    parts.push(current.part);
  };
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = fence ? undefined : level2Heading(line);
    if (heading === undefined) {
      (current ? current.lines : preamble).push(line);
      continue;
    }
    flush();
    const key = sectionKey(heading);
    current = { part: { key, heading, generated: isGeneratedSection(key), content: "" }, lines: [] };
  }
  flush();
  return { preamble: preamble.join("\n").trim(), parts, marked: false };
}

export function parseBody(text: string): Body {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  return lines.some((line) => MARKER.test(line)) ? parseMarked(lines) : parsePlain(lines);
}

/** Serializes a body with markers; sections without content are left out. */
export function renderBody(body: Body): string {
  const blocks: string[] = [];
  if (body.preamble.trim()) blocks.push(body.preamble.trim());
  for (const part of body.parts) {
    if (!part.content.trim()) continue;
    blocks.push(`${marker(part.key, part.generated)}\n## ${part.heading}\n${part.content.trim()}`);
  }
  return blocks.length ? `${blocks.join("\n\n")}\n` : "";
}

function keysOf(names: string | readonly string[]): string[] {
  return (typeof names === "string" ? [names] : names).map(sectionKey);
}

/** Sections of a body in file order. */
export function sections(text: string): Part[] {
  return parseBody(text).parts;
}

/** Content of the first section that one of `names` (keys, headings or aliases) refers to. */
export function getSection(text: string, names: string | readonly string[]): string | undefined {
  const keys = keysOf(names);
  const parts = parseBody(text).parts;
  for (const key of keys) {
    const part = parts.find((p) => p.key === key);
    if (part) return part.content;
  }
  return undefined;
}

/**
 * Sets a section's content, creating the section at its place in the catalogue's order; empty content
 * removes it. `heading` names a new section whose key the catalogue does not know.
 */
export function setSection(text: string, name: string, content: string, options: { heading?: string; generated?: boolean } = {}): string {
  const key = sectionKey(name);
  const body = parseBody(text);
  const value = content.trim();
  const existing = body.parts.find((p) => p.key === key);
  if (existing) {
    existing.content = value;
    if (options.heading) existing.heading = options.heading;
  } else if (value) {
    const info = sectionInfo(key);
    const part: Part = {
      key,
      heading: options.heading ?? info?.heading ?? name.replace(/^#+\s*/, "").trim(),
      generated: options.generated ?? info?.generated ?? false,
      content: value,
    };
    const rank = sectionRank(key);
    // After the last section that ranks at or before it, so sections of equal rank keep their order.
    let at = 0;
    body.parts.forEach((p, index) => {
      if (sectionRank(p.key) <= rank) at = index + 1;
    });
    body.parts.splice(at, 0, part);
  }
  return renderBody(body);
}

export function appendToSection(text: string, name: string, line: string): string {
  const existing = getSection(text, name);
  return setSection(text, name, existing ? `${existing}\n${line}` : line);
}

/** Refuses typed text that would be read as a section marker. */
export function assertNoMarker(text: string, what = "The text"): void {
  if (hasMarker(text)) throw new UserError(`${what} contains a section marker (<!-- work:section … -->); markers are written by mdpt only.`);
}

export interface Criterion {
  text: string;
  done: boolean;
  /** Struck through with a reason: counts neither as open nor as met. */
  struck: boolean;
  reason?: string;
}

const BOX = /^(\s*[-*]\s+)\[( |x|X)\]\s+(.*)$/;

/**
 * A struck criterion's text and reason, from trimmed text. Only text that ends in a parenthesis can
 * carry a reason; trying the reason pattern on other text would rescan the line at every `~~`.
 */
function struckThrough(text: string): RegExpExecArray | null {
  return (text.endsWith(")") && /^~~(.+?)~~\s*\((?:dropped|struck):(.*)\)$/.exec(text)) || /^~~(.+?)~~$/.exec(text);
}

export function criteria(text: string | undefined): Criterion[] {
  if (!text) return [];
  const boxes: Criterion[] = [];
  for (const line of text.split("\n")) {
    const match = BOX.exec(line);
    if (!match) continue;
    const struck = struckThrough(match[3]!.trim());
    boxes.push(
      struck
        ? { text: struck[1]!.trim(), done: false, struck: true, reason: struck[2]?.trim() || undefined }
        : { text: match[3]!.trim(), done: match[2] !== " ", struck: false },
    );
  }
  return boxes;
}

/** Rewrites the numbered criteria (1-based) of a criteria section's text; returns the count found. */
export function mapCriteria(text: string, change: (box: Criterion, n: number) => Criterion | undefined): { text: string; count: number } {
  let n = 0;
  const lines = text.split("\n").map((line) => {
    const match = BOX.exec(line);
    if (!match) return line;
    n++;
    const struck = struckThrough(match[3]!.trim());
    const box: Criterion = struck
      ? { text: struck[1]!.trim(), done: false, struck: true, reason: struck[2]?.trim() || undefined }
      : { text: match[3]!.trim(), done: match[2] !== " ", struck: false };
    const next = change(box, n);
    if (!next) return line;
    return next.struck ? `${match[1]}[ ] ~~${next.text}~~ (dropped: ${next.reason ?? ""})` : `${match[1]}[${next.done ? "x" : " "}] ${next.text}`;
  });
  return { text: lines.join("\n"), count: n };
}
