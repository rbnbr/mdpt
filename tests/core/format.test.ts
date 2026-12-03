import path from "node:path";
import { isValidElement } from "react";
import YAML from "yaml";
import { describe, expect, it } from "vitest";
import { ID_IN_TEXT, ID_PATTERN, newId, parseWord, shortId, slugify, topicWord } from "../../src/core/ids.ts";
import { parseItem, serializeItem, summary } from "../../src/core/items.ts";
import { appendToSection, checkboxes, fastFrontmatter, getSection, setSection, splitFrontmatter } from "../../src/core/markdown.ts";
import { globMatcher } from "../../src/core/util.ts";
import { inline } from "../../src/web/markdown.tsx";

describe("ids", () => {
  it("generates unique, pattern-conforming IDs: the topic word and four random characters with a digit", () => {
    const taken = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const id = newId(taken, i % 2 ? "login" : "auth-login");
      expect(id).toMatch(ID_PATTERN);
      expect(id).toMatch(/^(auth-)?login-[2-9a-z]*[2-9][2-9a-z]*$/);
      expect(taken.has(id)).toBe(false);
      taken.add(id);
    }
    expect(shortId(taken)).toMatch(ID_PATTERN);
  });

  it("finds both ID forms in text without matching hyphenated words or parts of longer words", () => {
    const text = "Close k7f3qm, login-7f3q and auth-login-x8p2 (#12); see xk7f3qmz, k7f3qm-slug, self-host, re-test and login-7f3q-form.";
    expect([...text.matchAll(ID_IN_TEXT)].map((m) => m[0])).toEqual(["k7f3qm", "login-7f3q", "auth-login-x8p2"]);
  });

  it("links in the viewer exactly the IDs the CLI recognises", () => {
    const candidates = ["k7f3qm", "login-7f3q", "auth-login-x8p2", "login-abcd", "login-7f3i", "a-7f3q", "self-host", "k7f3q", "internationalisation-2abc"];
    const linker = { ids: new Set(candidates), legacy: new Map<string, string>() };
    for (const id of candidates) {
      const linked = inline(`see ${id} here`, linker).some((node) => isValidElement(node) && (node.props as { id?: string }).id === id);
      expect(linked, id).toBe(ID_PATTERN.test(id));
    }
  });

  it("derives the topic word from a title and normalizes a chosen one", () => {
    // English: the leading verb, short and bland words and words with digits are skipped.
    expect(topicWord("Fix the export of CSV files")).toBe("export");
    expect(topicWord("Upgrade OAuth2 session tokens")).toBe("session");
    expect(topicWord("Pagination")).toBe("pagination");
    // A topic prefix wins unless it is numbered.
    expect(topicWord("auth/login: a rejected password is shown again")).toBe("auth");
    expect(topicWord("Release 2: faster search")).toBe("search");
    expect(topicWord("Do it now", "issue")).toBe("issue");
    // German: the first word counts, umlauts are spelled out and long compounds are cut.
    expect(topicWord("Benutzerverwaltung und Rechte")).toBe("benutzerverwaltung");
    expect(topicWord("Anmeldung prüfen")).toBe("anmeldung");
    expect(topicWord("Mehrbenutzerberechtigungsverwaltung einrichten")).toBe("mehrbenutzerberechtigung");
    expect(parseWord("CSV Export")).toBe("csv-export");
    expect(parseWord("Größe")).toBe("groesse");
    expect(() => parseWord("three short words")).toThrow(/one or two words/);
    expect(() => parseWord("v2")).toThrow(/one or two words/);
    expect(() => parseWord("a".repeat(25))).toThrow(/2 to 24 letters/);
  });

  it("slugifies umlauts and truncates at word boundaries", () => {
    expect(slugify("Anmeldung prüfen: Größe & Maße")).toBe("anmeldung-pruefen-groesse-masse");
    expect(slugify("a ".repeat(60)).length).toBeLessThanOrEqual(48);
  });
});

describe("markdown sections", () => {
  it("reads, replaces, appends and creates sections and ignores headings in code fences", () => {
    const body = "## Goal\nShip it.\n\n## Acceptance\n- [x] one\n- [ ] two\n\n```\n## not a heading\n```\n\n## Log\n- 2026-10-01 started";
    expect(getSection(body, ["goal"])).toBe("Ship it.");
    expect(checkboxes(getSection(body, ["Acceptance"]))).toEqual([
      { text: "one", done: true },
      { text: "two", done: false },
    ]);
    const replaced = setSection(body, "Goal", "Ship it well.");
    expect(getSection(replaced, ["Goal"])).toBe("Ship it well.");
    const appended = appendToSection(replaced, "Log", "- 2026-10-02 done");
    expect(getSection(appended, ["Log"])).toBe("- 2026-10-01 started\n- 2026-10-02 done");
    expect(setSection(appended, "Outcome", "It shipped.").trimEnd().endsWith("## Outcome\nIt shipped.")).toBe(true);
  });
});

describe("item files", () => {
  const source = `---
id: k7f3qm
type: issue
kind: feature
title: "Stage 1: faster search"
status: active
parent: b2r9tx
depends: [h4mz8c]
created: 2026-10-01
updated: 2026-10-02
review_every: 7
refs: [src/a.ts#Thing, "docs/x y.md"]
legacy: 1086
rank: 3
---

## Goal
Answer within 100 ms.

## Outcome
Latency 900 ms → 80 ms.
`;

  it("round-trips frontmatter, unknown keys and body", () => {
    const item = parseItem(source, "work/issues/k7f3qm-x.md");
    expect(item).toMatchObject({ title: "Stage 1: faster search", depends: ["h4mz8c"], reviewEvery: 7, legacy: "1086", extra: { rank: 3 } });
    expect(item.refs).toEqual(["src/a.ts#Thing", "docs/x y.md"]);
    const again = parseItem(serializeItem(item), item.file);
    expect({ ...again, file: "" }).toEqual({ ...item, file: "" });
  });

  it("always writes the core header fields, also when empty, and the others only when set", () => {
    const item = parseItem("---\nid: bare-2abc\ntype: note\ntitle: Bare\n---\n", "work/notes/bare-2abc-bare.md");
    // A missing kind and status are the type's default kind and its initial status.
    expect(item).toMatchObject({ kind: "note", status: "current" });
    expect(serializeItem(item)).toBe(
      "---\nid: bare-2abc\ntype: note\nkind: note\ntitle: Bare\nstatus: current\nparent:\ndepends: []\nrelated: []\ntags: []\ncreated:\nupdated:\n---\n",
    );
    const keys = serializeItem(parseItem(source, "f.md"))
      .split("\n---\n")[0]!
      .split("\n")
      .slice(1)
      .map((l) => l.split(":")[0]);
    expect(keys).toEqual([
      "id",
      "type",
      "kind",
      "title",
      "status",
      "parent",
      "depends",
      "related",
      "tags",
      "refs",
      "created",
      "updated",
      "review_every",
      "legacy",
      "rank",
    ]);
    // There are three types; any other is refused.
    expect(() => parseItem("---\nid: d1abcd\ntype: decision\ntitle: D\n---\n", "f.md")).toThrow(/unknown type "decision"/);
  });

  it("refuses an ID that is no plain file-name word", () => {
    for (const id of ["../../../pwned", "a/b", ".hidden", "x y", "-x"]) {
      expect(() => parseItem(`---\nid: "${id}"\ntype: note\ntitle: T\n---\n`, "f.md")).toThrow(/invalid id/);
    }
  });

  it("never writes an extra key twice when it names a field", () => {
    const item = parseItem("---\nid: bare-2abc\ntype: note\ntitle: Bare\n---\n", "f.md");
    item.extra = { id: "other", type: "task", tags: "x", rank: 3 };
    const text = serializeItem(item);
    expect(() => splitFrontmatter(text)).not.toThrow();
    expect(parseItem(text, "f.md")).toMatchObject({ id: "bare-2abc", type: "note", tags: [], extra: { rank: 3 } });
  });

  it("summarizes an open item by its lead section and a closed one by its outcome", () => {
    expect(summary(parseItem(source, "f.md"))).toBe("Answer within 100 ms.");
    expect(summary(parseItem(source.replace("status: active", "status: done"), "f.md"))).toBe("Latency 900 ms → 80 ms.");
  });

  it("shortens a long summary without splitting a Markdown link", () => {
    const lead = `${"word ".repeat(36)}see [the login goal](../goals/login-7f3q-login-form.md) and more`;
    const item = parseItem(`---\nid: long-2abc\ntype: issue\nkind: task\ntitle: Long\n---\n\n## Goal\n\n${lead}\n`, "f.md");
    expect(summary(item)).toBe(`${"word ".repeat(36)}see…`);
  });
});

describe("fast frontmatter", () => {
  it("reads the flat headers mdpt writes exactly as the YAML parser does", () => {
    for (const yaml of [
      "id: login-7f3q\ntype: issue\nkind: bug\ntitle: Login rejects valid emails, twice (again)\nstatus: active\ncreated: 2026-11-30T10:12:00Z\nupdated: 2026-10-28",
      'title: "A: quoted \\"title\\" with # and \\u00e4"\nlegacy: 1086\nreview_every: 14\nverified: yes\nparent:',
      'depends: []\nrelated: [auth-9x2p, "commons:a1b2c3"]\ntags: [auth, v1.2]\nrefs: [src/core/items.ts#parseItem, docs/]',
    ]) {
      expect(fastFrontmatter(yaml)).toEqual(YAML.parse(yaml));
    }
  });

  it("leaves everything else to the YAML parser", () => {
    for (const yaml of [
      "mission: >\n  folded text",
      "flag: true",
      "n: 1.5",
      "title: 'single'",
      "title: a: b",
      "list:\n  - a",
      "# comment\nid: x",
      "id: a\nid: b",
      "tags: [a, [b]]",
      "x: null",
      "title: ends with:",
    ]) {
      expect(fastFrontmatter(yaml), yaml).toBeUndefined();
    }
  });
});

describe("glob matcher", () => {
  it("agrees with path.matchesGlob", () => {
    const files = [
      ...[
        "README.md",
        "docs/a.md",
        "docs/sub/b.md",
        "docs/sub/.hidden.md",
        "docs/.hidden.md",
        ".github/x.md",
        "src/core/items.ts",
        "scripts/run1.sh",
        "a.json",
        "docs",
      ],
      ...["src", "src/a.ts", "src/a/b/c.ts", "src/.x/c.ts", "a", "x/a", "x/y/a", "ab", "aXbYb", "a?b"],
    ];
    const globs = [
      ...["README.md", "docs/**/*.md", "src/**", "*.json", "**/*.md", "scripts/run?.sh", "docs/*", "**", "{a,b}.json", "docs/[a-b].md"],
      ...["**/a", "*", "a*b", "*b*b", "?", "??", "x/**/a", "**/*.ts", "src/*/**", "a?b", "*.md"],
    ];
    for (const glob of globs) {
      const matches = globMatcher([glob]);
      for (const file of files) expect(matches(file), `${glob} ${file}`).toBe(path.matchesGlob(file, glob));
    }
  });
});
