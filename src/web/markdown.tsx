// A small, safe Markdown renderer: it builds React elements (which escape all text) and
// never injects HTML. Supports headings, paragraphs, nested lists, task checkboxes, fenced
// code, inline code, emphasis, links, tables, block quotes and rules. Item IDs and imported
// numbers that exist in the project become item links.
import type { ReactNode } from "react";
import { ID_SOURCE } from "../core/idpattern.ts";
import { ItemLink } from "./ui.tsx";

export interface Linker {
  ids: ReadonlySet<string>;
  legacy: ReadonlyMap<string, string>;
}

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "para"; text: string }
  | { kind: "code"; lang: string; text: string }
  | { kind: "rule" }
  | { kind: "quote"; lines: string[] }
  | { kind: "list"; items: ListItem[]; ordered: boolean; start: number }
  | {
      kind: "table";
      head: string[];
      align: ("left" | "center" | "right" | undefined)[];
      rows: string[][];
    };

interface ListItem {
  text: string;
  checked?: boolean;
  children: string[];
}

const FENCE = /^\s{0,3}(```+|~~~+)\s*([\w+-]*)/;
// Two adjacent quantifiers over the same characters backtrack polynomially on a long line, so the
// closing hashes of a heading are cut by hand and a table's separator row is trimmed first.
const HEADING = /^\s{0,3}(#{1,6})\s+(.*)$/s;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_SEP = /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/;

function heading(line: string): { level: number; text: string } | undefined {
  const match = HEADING.exec(line);
  if (!match) return undefined;
  const text = match[2]!.trimEnd();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  return { level: match[1]!.length, text: text.slice(0, end).trimEnd() };
}

function isTableSep(line: string | undefined): boolean {
  return line !== undefined && TABLE_SEP.test(line.trim());
}

function cells(line: string): string[] {
  const trimmed = line
    .trim()
    .replace(/^\|/, "")
    .replace(/(?<!\\)\|$/, "");
  return trimmed.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

function startsBlock(line: string, next: string | undefined): boolean {
  return (
    FENCE.test(line) || heading(line) !== undefined || RULE.test(line) || LIST.test(line) || /^\s*>/.test(line) || (line.includes("|") && isTableSep(next))
  );
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const close = new RegExp(`^\\s{0,3}${fence[1]![0]}{${fence[1]!.length},}\\s*$`);
      const body: string[] = [];
      i++;
      while (i < lines.length && !close.test(lines[i]!)) body.push(lines[i++]!);
      i++;
      blocks.push({
        kind: "code",
        lang: fence[2] ?? "",
        text: body.join("\n"),
      });
      continue;
    }
    const title = heading(line);
    if (title) {
      blocks.push({ kind: "heading", ...title });
      i++;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: "rule" });
      i++;
      continue;
    }
    if (line.includes("|") && isTableSep(lines[i + 1])) {
      const head = cells(line);
      const align = cells(lines[i + 1]!).map((c) =>
        c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : undefined,
      );
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes("|") && lines[i]!.trim()) rows.push(cells(lines[i++]!));
      blocks.push({ kind: "table", head, align, rows });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) quote.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      blocks.push({ kind: "quote", lines: quote });
      continue;
    }
    const list = LIST.exec(line);
    if (list) {
      const indent = list[1]!.length;
      const ordered = /\d/.test(list[2]!);
      const items: ListItem[] = [];
      while (i < lines.length) {
        const current = lines[i]!;
        const match = LIST.exec(current);
        if (match && match[1]!.length <= indent && /\d/.test(match[2]!) === ordered) {
          const task = /^\[( |x|X)\]\s+(.*)$/.exec(match[3]!);
          items.push({
            text: task ? task[2]! : match[3]!,
            checked: task ? task[1] !== " " : undefined,
            children: [],
          });
          i++;
          continue;
        }
        if (match && match[1]!.length <= indent) break;
        if (!current.trim()) {
          const next = lines[i + 1];
          if (next !== undefined && (next.length - next.trimStart().length > indent || (LIST.exec(next)?.[1]!.length ?? -1) === indent)) {
            i++;
            continue;
          }
          break;
        }
        const leading = current.length - current.trimStart().length;
        if (leading > indent && items.length) {
          items.at(-1)!.children.push(current.slice(Math.min(leading, indent + 2)));
          i++;
          continue;
        }
        if (items.length && !startsBlock(current, lines[i + 1])) {
          items.at(-1)!.text += ` ${current.trim()}`;
          i++;
          continue;
        }
        break;
      }
      blocks.push({
        kind: "list",
        items,
        ordered,
        start: ordered ? Number.parseInt(list[2]!, 10) : 1,
      });
      continue;
    }
    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && lines[i]!.trim() && !startsBlock(lines[i]!, lines[i + 1])) para.push(lines[i++]!.trim());
    blocks.push({ kind: "para", text: para.join(" ") });
  }
  return blocks;
}

const URL_AT = /https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"]/y;
const ID_AT = new RegExp(`(?<![A-Za-z0-9_\\-/.#])${ID_SOURCE}(?![A-Za-z0-9_-])`, "y");
const LEGACY_AT = /(?<![\w&/])#(\d{1,5})\b/y;
const SPACE = /\s/;
const WORD = /\w/;
const LINE_END = /[\n\r\u2028\u2029]/;

/** One inline form found by `scanInline`: `[whole, ticks, code, linkText, href, bold1, bold2, em1, em2, strike, url, id, legacy]`. */
interface InlineMatch {
  index: number;
  groups: [string, ...(string | undefined)[]];
}

/**
 * The first position at or after `from` where `test` holds, or -1. The answer is kept, so calls with a
 * growing `from` look at each character once: an unclosed marker costs no rescan of the rest.
 */
function finder(text: string, test: (j: number) => boolean): (from: number) => number {
  let searched = Infinity;
  let found = -1;
  return (from) => {
    if (from >= searched && (found < 0 || found >= from)) return found;
    let j = from;
    while (j < text.length && !test(j)) j++;
    searched = from;
    found = j < text.length ? j : -1;
    return found;
  };
}

/**
 * Code spans, links, strong, emphasis, strikethrough, URLs, item IDs and imported numbers, left to right,
 * in linear time. Each form matches what one regular expression with these alternatives in this order
 * would; the expression itself took quadratic time on unclosed markers.
 */
function scanInline(text: string): InlineMatch[] {
  const out: InlineMatch[] = [];
  const finders = new Map<string, (from: number) => number>();
  const next = (key: string, test: (j: number) => boolean, from: number) => {
    let find = finders.get(key);
    if (!find) finders.set(key, (find = finder(text, test)));
    return find(from);
  };
  const lineEnd = (from: number) => next("line", (j) => LINE_END.test(text[j]!), from);
  const skipSpace = (from: number) => {
    while (from < text.length && SPACE.test(text[from]!)) from++;
    return from;
  };
  const hit = (start: number, end: number, group: number, ...values: string[]): number => {
    const groups: InlineMatch["groups"] = [text.slice(start, end), ...new Array<undefined>(12)];
    values.forEach((value, k) => (groups[group + k] = value));
    out.push({ index: start, groups });
    return end;
  };
  /** `MM(.+?)MM` for a doubled marker: the first closing pair on the same line. */
  const pair = (i: number, marker: string, group: number): number | undefined => {
    if (text[i + 1] !== marker) return undefined;
    const close = next(marker + marker, (j) => text[j] === marker && text[j + 1] === marker, i + 3);
    const end = lineEnd(i + 2);
    if (close < 0 || (end >= 0 && end < close)) return undefined;
    return hit(i, close + 2, group, text.slice(i + 2, close));
  };
  /** `*text*` or `_text_`: no space inside the markers, no word character (or `*`) outside them. */
  const emphasis = (i: number, marker: string, outside: RegExp, group: number): number | undefined => {
    if (i > 0 && outside.test(text[i - 1]!)) return undefined;
    if (i + 1 >= text.length || SPACE.test(text[i + 1]!)) return undefined;
    const close = next(`em${marker}`, (j) => text[j] === marker && !SPACE.test(text[j - 1]!) && !(j + 1 < text.length && outside.test(text[j + 1]!)), i + 2);
    const end = lineEnd(i + 1);
    if (close < 0 || (end >= 0 && end < close)) return undefined;
    return hit(i, close + 1, group, text.slice(i + 1, close));
  };
  const code = (i: number): number | undefined => {
    let ticks = 0;
    while (text[i + ticks] === "`") ticks++;
    const run = (j: number) => {
      let n = 0;
      while (text[j + n] === "`") n++;
      return n;
    };
    const close = next(`code${ticks}`, (j) => text[j] === "`" && text[j - 1] !== "`" && run(j) === ticks, i + ticks + 1);
    if (close < 0) return undefined;
    return hit(i, close + ticks, 1, text.slice(i, i + ticks), text.slice(i + ticks, close));
  };
  // A link's `(\s*<?url>?` after its `]`, then `( "title")?\s*)` after the URL. Every `[` before the
  // same `]` shares the first part and URLs that end at the same place share the second: each is parsed once.
  const targets = new Map<number, { href: string; end: number } | undefined>();
  const closings = new Map<number, number | undefined>();
  const closing = (stop: number): number | undefined => {
    const p = text[stop] === ">" ? stop + 1 : stop;
    const title = skipSpace(p);
    if (title > p && text[title] === '"') {
      const quote = next('"', (j) => text[j] === '"', title + 1);
      const close = quote < 0 ? -1 : skipSpace(quote + 1);
      if (close >= 0 && text[close] === ")") return close + 1;
    }
    return text[title] === ")" ? title + 1 : undefined;
  };
  const target = (open: number): { href: string; end: number } | undefined => {
    const p = skipSpace(open);
    let start = text[p] === "<" ? p + 1 : p;
    const found = next("url", (j) => /[)\s>]/.test(text[j]!), start);
    const stop = found < 0 ? text.length : found;
    if (stop === start) {
      // `<` followed by no URL: the `<` itself is the URL.
      if (start === p) return undefined;
      start = p;
    }
    if (!closings.has(stop)) closings.set(stop, closing(stop));
    const after = closings.get(stop);
    return after === undefined ? undefined : { href: text.slice(start, stop), end: after };
  };
  const link = (i: number): number | undefined => {
    const close = next("]", (j) => text[j] === "]", i + 1);
    if (close <= i + 1 || text[close + 1] !== "(") return undefined;
    if (!targets.has(close)) targets.set(close, target(close + 2));
    const found = targets.get(close);
    return found && hit(i, found.end, 3, text.slice(i + 1, close), found.href);
  };
  const sticky = (pattern: RegExp, i: number, group: number): number | undefined => {
    pattern.lastIndex = i;
    const match = pattern.exec(text);
    return match ? hit(i, i + match[0].length, group, match[1] ?? match[0]) : undefined;
  };

  let i = 0;
  while (i < text.length) {
    const c = text[i]!;
    let end: number | undefined;
    if (c === "`") end = code(i);
    else if (c === "[") end = link(i);
    else if (c === "*") end = pair(i, "*", 5) ?? emphasis(i, "*", /[\w*]/, 7);
    else if (c === "_") end = pair(i, "_", 6) ?? emphasis(i, "_", WORD, 8);
    else if (c === "~") end = pair(i, "~", 9);
    else if (c === "#") end = sticky(LEGACY_AT, i, 12);
    else if (c >= "a" && c <= "z") end = (c === "h" ? sticky(URL_AT, i, 10) : undefined) ?? sticky(ID_AT, i, 11);
    i = end ?? i + 1;
  }
  return out;
}

function safeHref(url: string): string | undefined {
  return /^(https?:|mailto:)/i.test(url) ? url : undefined;
}

/** The item a relative link to an item file (`../notes/<id>-<slug>.md`) points to. */
function linkedItem(href: string, linker: Linker | undefined): string | undefined {
  if (!linker || /^[a-z][a-z0-9+.-]*:/i.test(href) || !/\.md(#.*)?$/.test(href)) return undefined;
  const parts = href.split("#")[0]!.split("/").at(-1)!.replace(/\.md$/, "").split("-");
  for (let n = Math.min(3, parts.length); n >= 1; n--) {
    const id = parts.slice(0, n).join("-");
    if (linker.ids.has(id)) return id;
  }
  return undefined;
}

/** Inline Markdown. `plain` renders links as text, for use inside buttons. */
export function inline(text: string, linker?: Linker, keyPrefix = "i", plain = false): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const { index, groups: match } of scanInline(text)) {
    if (index > last) out.push(text.slice(last, index));
    const key = `${keyPrefix}${n++}`;
    const [whole, , code, linkText, href, bold1, bold2, em1, em2, strike, url, id, legacy] = match;
    if (code !== undefined) out.push(<code key={key}>{code.trim()}</code>);
    else if (linkText !== undefined) {
      const safe = plain ? undefined : safeHref(href!);
      const target = plain ? undefined : linkedItem(href!, linker);
      out.push(
        target ? (
          <ItemLink key={key} id={target} showStatus={false}>
            {inline(linkText, undefined, key, true)}
          </ItemLink>
        ) : safe ? (
          <a key={key} href={safe} target="_blank" rel="noopener noreferrer">
            {inline(linkText, linker, key, plain)}
          </a>
        ) : (
          <span key={key} className="ref" title={href}>
            {inline(linkText, linker, key, plain)}
          </span>
        ),
      );
    } else if (bold1 !== undefined || bold2 !== undefined) out.push(<strong key={key}>{inline(bold1 ?? bold2!, linker, key, plain)}</strong>);
    else if (em1 !== undefined || em2 !== undefined) out.push(<em key={key}>{inline(em1 ?? em2!, linker, key, plain)}</em>);
    else if (strike !== undefined) out.push(<s key={key}>{inline(strike, linker, key, plain)}</s>);
    else if (plain) out.push(whole);
    else if (url !== undefined)
      out.push(
        <a key={key} href={url} target="_blank" rel="noopener noreferrer">
          {url}
        </a>,
      );
    else if (id !== undefined && linker?.ids.has(id))
      out.push(
        <ItemLink key={key} id={id} showStatus={false}>
          {id}
        </ItemLink>,
      );
    else if (legacy !== undefined && linker?.legacy.has(String(Number(legacy))))
      out.push(
        <ItemLink key={key} id={linker.legacy.get(String(Number(legacy)))} showStatus={false}>
          #{legacy}
        </ItemLink>,
      );
    else out.push(whole);
    last = index + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function renderBlocks(blocks: Block[], linker: Linker | undefined, prefix: string, headingOffset: number): ReactNode[] {
  return blocks.map((block, index) => {
    const key = `${prefix}${index}`;
    switch (block.kind) {
      case "heading": {
        const level = Math.min(6, block.level + headingOffset);
        const Tag = `h${level}` as "h3";
        return (
          <Tag key={key} className="md-heading">
            {inline(block.text, linker, key)}
          </Tag>
        );
      }
      case "para":
        return <p key={key}>{inline(block.text, linker, key)}</p>;
      case "code":
        return (
          <pre key={key} className="md-code" data-lang={block.lang || undefined}>
            <code>{block.text}</code>
          </pre>
        );
      case "rule":
        return <hr key={key} />;
      case "quote":
        return <blockquote key={key}>{renderBlocks(parseBlocks(block.lines.join("\n")), linker, key, headingOffset)}</blockquote>;
      case "table":
        return (
          <div key={key} className="md-table">
            <table>
              <thead>
                <tr>
                  {block.head.map((cell, c) => (
                    <th key={c} style={{ textAlign: block.align[c] }}>
                      {inline(cell, linker, `${key}h${c}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r}>
                    {block.head.map((_, c) => (
                      <td key={c} style={{ textAlign: block.align[c] }}>
                        {inline(row[c] ?? "", linker, `${key}r${r}c${c}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "list": {
        const items = block.items.map((item, i) => (
          <li key={i} className={item.checked === undefined ? undefined : "task"}>
            {item.checked !== undefined && <input type="checkbox" checked={item.checked} readOnly disabled aria-label={item.checked ? "done" : "not done"} />}
            <span>{inline(item.text, linker, `${key}l${i}`)}</span>
            {item.children.length > 0 && renderBlocks(parseBlocks(item.children.join("\n")), linker, `${key}l${i}c`, headingOffset)}
          </li>
        ));
        return block.ordered ? (
          <ol key={key} start={block.start === 1 ? undefined : block.start}>
            {items}
          </ol>
        ) : (
          <ul key={key}>{items}</ul>
        );
      }
    }
  });
}

export function Markdown({ text, linker, headingOffset = 2 }: { text: string; linker?: Linker; headingOffset?: number }) {
  return <div className="md">{renderBlocks(parseBlocks(text), linker, "b", headingOffset)}</div>;
}
