import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { appendToSection, assertNoMarker, criteria, getSection, mapCriteria, setSection } from "./body.ts";
import { parseWord } from "./ids.ts";
import { acceptance, bodyBytes, fieldKey, isListField, mergeBody, templateBody } from "./items.ts";
import { refLine, refsInSection, refsWithReason } from "./links.ts";
import { loadMetrics, loadObservations, metricStats, formatValue } from "./metrics.ts";
import type { Project } from "./project.ts";
import { requiredAt, type KindDef, type RequiredBy, type SectionRule, type Verb } from "./schema.ts";
import { sectionKey } from "./sections.ts";
import { currentSessionName } from "./sessions.ts";
import { ITEM_TYPES, TERMINAL, type Item, type ItemType } from "./types.ts";
import { isoTime, list, now, shortTime, slashed, unique, UserError, wholeNumber } from "./util.ts";

export interface NewRef {
  path: string;
  reason: string;
}

export interface NewItemOptions {
  /** Text per section key (`--symptom`, `--investigation`, …). */
  sections?: Record<string, string | undefined>;
  /** Criteria for the kind's checkbox section. */
  accept?: string[];
  /** Options of a question. */
  options?: string[];
  refs?: NewRef[];
  parent?: string;
  depends?: string[];
  related?: string[];
  priority?: string;
  tags?: string[];
  metrics?: string[];
  body?: string;
  reviewEvery?: number;
  session?: string;
  start?: boolean;
  source?: string;
  supersedes?: string[];
  word?: string;
  /** Creates the item although required sections are missing; `mdpt check` then lists them (split, inbox). */
  incomplete?: boolean;
}

function resolveIds(project: Project, refs: string[] | undefined): string[] {
  return unique((refs ?? []).map((ref) => (ref.includes(":") ? ref : project.resolve(ref).id)));
}

/** The kind a first argument of `mdpt new` names: a kind, or a type for its default kind. */
export function kindFor(project: Project, name: string): KindDef {
  const schema = project.schema;
  const def = schema.find(name) ?? (ITEM_TYPES.includes(name as ItemType) ? schema.of({ type: name as ItemType }) : undefined);
  if (!def) throw new UserError(`Unknown kind "${name}". Kinds: ${schema.kinds.map((k) => k.kind).join(", ")} (mdpt template KIND shows one).`);
  return def;
}

/** "A bug", "An idea". */
function a(kind: string, capital = true): string {
  const article = /^[aeiou]/i.test(kind) ? "an" : "a";
  return `${capital ? article[0]!.toUpperCase() + article.slice(1) : article} ${kind}`;
}

function listLines(text: string | undefined): number {
  return (text ?? "").split("\n").filter((line) => /^\s*([-*+]|\d+[.)])\s+\S/.test(line)).length;
}

/** One thing an item lacks: the section (or field) by heading, the problem, and how to fill it. */
export interface Gap {
  section: string;
  problem: string;
  hint?: string;
}

function gapOf(section: SectionRule, problem: string): Gap {
  return { section: section.heading, problem, hint: section.description };
}

/** "Heading: problem", with the fill hint on an indented second line when `full`. */
function formatGap(gap: Gap, full = true): string {
  const line = `${gap.section}: ${gap.problem}`;
  return full && gap.hint !== undefined ? `${line}\n      ${gap.hint}` : line;
}

/** The section alone when it is just empty, else "Heading: problem" (`mdpt check`, migrations). */
export function gapLabel(gap: Gap): string {
  return gap.problem === "is empty" ? gap.section : formatGap(gap, false);
}

/** What an item still lacks to reach `stage`, one entry per section, in template order. */
export function gaps(project: Project, item: Item, stage: RequiredBy): Gap[] {
  const def = project.schema.of(item);
  const found: Gap[] = [];
  if (def.refsRequired && !item.refs.length) {
    found.push({
      section: "refs",
      problem: "at least one existing file or directory the item concerns (--ref PATH=REASON)",
      hint: "A path the work will create goes into Scope or Preferred fix direction instead.",
    });
  }
  if (def.lifecycle.name === "ongoing" && !item.reviewEvery) found.push({ section: "review_every", problem: "the review interval in days (--review-every N)" });
  for (const section of requiredAt(def, stage, item.refs.length > 0)) {
    if (section.generated) continue;
    const content = getSection(item.body, section.key);
    if (section.key === "relevant-files") {
      const named = new Set(refsWithReason(content));
      const missing = item.refs.filter((ref) => !named.has(ref));
      if (missing.length) found.push(gapOf(section, `no reason line for ${missing.join(", ")}`));
    } else if (section.criteria) {
      if (criteria(content).length < (section.min ?? 1))
        found.push(gapOf(section, `needs at least ${section.min ?? 1} checkbox${(section.min ?? 1) === 1 ? "" : "es"} (--accept)`));
    } else if (section.list) {
      if (listLines(content) < (section.min ?? 1)) found.push(gapOf(section, `needs at least ${section.min ?? 1} list entries`));
    } else if (!content?.trim()) {
      found.push(gapOf(section, "is empty"));
    }
  }
  return found;
}

function refuse(item: Item, action: string, missing: string[]): never {
  throw new UserError(
    `${item.id} cannot ${action} yet. Missing:\n  - ${missing.join("\n  - ")}\nFill a section with mdpt edit ${item.id} --section NAME "…" (a required section may hold only the reason why it has no more).`,
  );
}

/** What the next status changes of a live item still require; `mdpt show` prints it. */
export function requirements(project: Project, item: Item): { verb: Verb; missing: string[] }[] {
  if (TERMINAL.has(item.status)) return [];
  const def = project.schema.of(item);
  const out: { verb: Verb; missing: string[] }[] = [];
  const short = (entries: Gap[]) => entries.map((g) => formatGap(g, false));
  if (def.lifecycle.verbs.start && item.status !== "active") {
    const missing = short(gaps(project, item, "start"));
    if (missing.length) out.push({ verb: "start", missing });
  }
  if (def.lifecycle.verbs.close) {
    const missing = short(gaps(project, item, "close").filter((g) => !["Outcome", "Answer", "Why"].includes(g.section)));
    const boxes = acceptance(item);
    const open = boxes.filter((b) => !b.done && !b.struck).length;
    if (open) missing.push(`${open} open criteri${open === 1 ? "on" : "a"}`);
    else if (boxes.length && !boxes.some((b) => b.done)) missing.push("no criterion is ticked");
    const children = liveWork(project, item);
    if (children.length) missing.push(`${children.length} open child${children.length === 1 ? "" : "ren"}`);
    if (missing.length) out.push({ verb: "close", missing });
  }
  return out;
}

export function newItem(project: Project, kindName: string, title: string, options: NewItemOptions = {}): Item {
  const def = kindFor(project, kindName);
  if (!title.trim()) throw new UserError("A title is required.");
  if (options.start && !def.lifecycle.verbs.start)
    throw new UserError(
      `${a(def.kind)} is not started; --start applies to ${project.schema.kinds
        .filter((k) => k.lifecycle.verbs.start)
        .map((k) => k.kind)
        .join(", ")}.`,
    );
  const values: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(options.sections ?? {})) {
    if (value === undefined) continue;
    const key = sectionKey(name);
    const section = def.sections.find((s) => s.key === key);
    if (!section)
      throw new UserError(
        `${a(def.kind)} has no section "${name}". Its sections: ${def.sections
          .filter((s) => !s.generated)
          .map((s) => s.heading)
          .join(", ")} (mdpt template ${def.kind}).`,
      );
    if (section.generated || key === "log" || key === "reviews") throw new UserError(`${section.heading} is written by mdpt.`);
    assertNoMarker(value, section.heading);
    values[key] = value;
  }
  if (options.body) assertNoMarker(options.body, "--body");
  const box = def.sections.find((s) => s.criteria);
  if (options.accept?.length) {
    if (!box) throw new UserError(`${a(def.kind)} has no criteria section; --accept does not apply.`);
    values[box.key] = [values[box.key], ...options.accept.map((c) => `- [ ] ${c.trim()}`)].filter(Boolean).join("\n");
  }
  if (options.options?.length) {
    if (!def.sections.some((s) => s.key === "options")) throw new UserError(`${a(def.kind)} has no Options section; --option applies to a question.`);
    values.options = [values.options, ...options.options.map((o) => `- ${o.trim()}`)].filter(Boolean).join("\n");
  }
  const refs = options.refs ?? [];
  for (const ref of refs) {
    const target = ref.path.split("#")[0]!;
    if (!target || path.isAbsolute(target) || !existsSync(path.join(project.root, target))) {
      throw new UserError(
        `--ref ${ref.path}: ${target || "(empty)"} does not exist in the repository. Refs point to existing files or directories; write a path the work will create into Scope or Preferred fix direction.`,
      );
    }
    if (!ref.reason.trim() && !options.incomplete) throw new UserError(`--ref ${ref.path} needs a reason: --ref "${ref.path}=why this file matters".`);
  }
  const parent = options.parent ? project.resolve(options.parent).id : undefined;
  const session = options.start ? currentSessionName(project, options.session) : undefined;
  const superseded = resolveIds(project, options.supersedes);
  const draft: Item = {
    id: "new",
    type: def.type,
    kind: def.kind,
    title: title.trim(),
    status: def.lifecycle.initial,
    depends: [],
    related: [],
    supersedes: [],
    tags: [],
    metrics: [],
    refs: refs.map((r) => r.path),
    reviewEvery: options.reviewEvery,
    created: "",
    updated: "",
    extra: {},
    body: mergeBody(def, templateBody(def, values), options.body ?? ""),
    // The folder is known before the ID, so the Relevant files links are already right.
    file: path.posix.join(slashed(path.relative(project.root, project.folder(def.type))), "new.md"),
  };
  if (refs.length)
    draft.body = setSection(
      draft.body,
      "relevant-files",
      [getSection(draft.body, "relevant-files"), ...refs.filter((r) => r.reason.trim()).map((r) => refLine(draft, r.path, r.reason))]
        .filter(Boolean)
        .join("\n"),
    );
  if (!options.incomplete) {
    const missing = gaps(project, draft, options.start ? "start" : "create").map((g) => formatGap(g));
    if (missing.length) {
      throw new UserError(
        `${a(def.kind)} needs these sections when it is created. Missing:\n  - ${missing.join("\n  - ")}\nA required section may hold only the reason why it has no more. mdpt template ${def.kind} lists every section and its flag.`,
      );
    }
  }
  const item = project.create({
    type: def.type,
    kind: def.kind,
    title: draft.title,
    word: options.word === undefined ? undefined : parseWord(options.word),
    parent,
    depends: resolveIds(project, options.depends),
    related: resolveIds(project, options.related),
    supersedes: superseded,
    priority: options.priority,
    tags: options.tags ?? [],
    metrics: options.metrics ?? [],
    refs: draft.refs,
    reviewEvery: options.reviewEvery,
    source: options.source,
    ...(options.start ? { status: def.lifecycle.verbs.start as string, started: isoTime(), session } : {}),
    body: draft.body,
  });
  // A newer rule replaces the local ones it names; a cross-project reference (commons:id) overrides for this project only.
  for (const old of superseded.filter((id) => !id.includes(":"))) {
    project.update(old, (i) => {
      const target = project.schema.of(i).lifecycle.verbs.drop;
      if (typeof target === "string" && !TERMINAL.has(i.status)) i.status = target;
      i.successor = item.id;
      i.closed = isoTime();
    });
  }
  return project.byId().get(item.id) ?? item;
}

/** "- YYYY-MM-DD HH:MM text" in the project's display time zone. */
function logLine(project: Project, text: string): string {
  return `- ${shortTime(now(), project.zone)} ${text.trim().replace(/\n+/g, " ")}`;
}

/** The dated section of a kind: Reviews for a direction, Log otherwise. */
function journal(project: Project, item: Item): string {
  return project.schema.of(item).sections.some((s) => s.key === "reviews") ? "reviews" : "log";
}

const LIST_LINE = /^\s*([-*+]|\d+[.)])\s/;

/**
 * Appends to or replaces one section of an item's body, creating it when missing. Appended list
 * lines continue a list the section ends with; other text starts a new paragraph.
 */
export function editSection(
  project: Project,
  ref: string,
  name: string,
  text: string,
  options: { replace?: boolean } = {},
): { item: Item; warnings: string[] } {
  const heading = name.replace(/^#+\s*/, "").trim();
  if (!heading) throw new UserError('edit needs --section NAME, such as --section "Preferred fix direction".');
  const content = text.trim();
  assertNoMarker(content);
  if (!content && !options.replace) throw new UserError("Nothing to append: give TEXT, --body or --body-file.");
  const item = project.update(ref, (i) => {
    const def = project.schema.of(i);
    const key = def.sections.find((s) => s.heading.toLowerCase() === heading.toLowerCase())?.key ?? sectionKey(heading);
    const section = def.sections.find((s) => s.key === key);
    if (section?.generated || key === "related" || key === "decisions")
      throw new UserError(`${section?.heading ?? heading} is generated by mdpt from the item's links and answered questions; change those instead.`);
    if (!content && !TERMINAL.has(i.status) && section?.required === "create") {
      throw new UserError(`Refusing to empty ${section.heading}: ${a(def.kind, false)} needs it. Give the new text instead.`);
    }
    const current = getSection(i.body, key) ?? "";
    const joined =
      options.replace || !current ? content : `${current}${LIST_LINE.test(current.split("\n").at(-1)!) && LIST_LINE.test(content) ? "\n" : "\n\n"}${content}`;
    i.body = setSection(i.body, key, joined, { heading: section?.heading ?? heading });
  });
  const budget = project.config.budgets.itemKB;
  const size = bodyBytes(item);
  const warnings =
    size > budget * 1024
      ? [`${item.id} body is ${(size / 1024).toFixed(1)} KB (budget ${budget} KB): split it (mdpt split) or move detail to notes and KPIs.`]
      : [];
  return { item, warnings };
}

export function log(project: Project, ref: string, text: string): Item {
  assertNoMarker(text);
  return project.update(ref, (item) => {
    item.body = appendToSection(item.body, journal(project, item), logLine(project, text));
  });
}

function verbTarget(project: Project, item: Item, verb: Verb): string | readonly string[] {
  const def = project.schema.of(item);
  const target = def.lifecycle.verbs[verb];
  if (target === undefined) {
    const allowed = (Object.keys(def.lifecycle.verbs) as Verb[]).join(", ");
    throw new UserError(
      `${a(def.kind)} is not ${verb === "close" ? "closed" : verb === "drop" ? "dropped" : `${verb}ed`.replace("pauseed", "paused")}: ${item.id} takes ${allowed}.`,
    );
  }
  return target;
}

/** Live work under an item: children that can still be closed or dropped as work. */
function liveWork(project: Project, item: Item): Item[] {
  return project.children(item.id).filter((c) => !TERMINAL.has(c.status) && c.type !== "note" && project.schema.of(c).lifecycle.name !== "ongoing");
}

export function start(project: Project, ref: string, sessionName?: string): { item: Item; wip: Item[] } {
  const session = currentSessionName(project, sessionName);
  const target = project.resolve(ref);
  const status = verbTarget(project, target, "start") as string;
  if (TERMINAL.has(target.status)) throw new UserError(`${target.id} is ${target.status}; reopen it first.`);
  const missing = gaps(project, target, "start").map((g) => formatGap(g));
  if (missing.length) refuse(target, "be started", missing);
  const item = project.update(ref, (i) => {
    i.status = status;
    i.started ??= isoTime();
    if (session) i.session = session;
  });
  const wip = session ? project.items().filter((i) => i.status === "active" && i.type === "issue" && i.session === session) : [];
  return { item, wip };
}

/** Pauses work or a direction (reason and next step go to the Log), or parks an idea (reason goes to its Disposition). */
export function pause(project: Project, ref: string, options: { reason?: string; next?: string } = {}): Item {
  const target = project.resolve(ref);
  const status = verbTarget(project, target, "pause") as string;
  if (TERMINAL.has(target.status) || target.status === status) throw new UserError(`${target.id} is ${target.status}.`);
  const reason = options.reason?.trim();
  const next = options.next?.trim();
  const isIdea = project.schema.of(target).lifecycle.name === "idea";
  if (!reason) throw new UserError(`--reason is required: why ${target.id} is ${isIdea ? "parked" : "paused"}.`);
  if (!isIdea && !next) throw new UserError(`--next is required: the next step when ${target.id} is resumed.`);
  assertNoMarker(`${reason}\n${next ?? ""}`);
  return project.update(ref, (i) => {
    i.status = status;
    if (isIdea) i.body = setSection(i.body, "disposition", `parked: ${reason}`);
    else i.body = appendToSection(i.body, journal(project, i), logLine(project, `Paused: ${reason} Next: ${next}`));
  });
}

export function reopen(project: Project, ref: string): Item {
  const target = project.resolve(ref);
  const status = verbTarget(project, target, "reopen") as string;
  // A kind that is never started (a direction) has no other way back from a pause.
  const resumable = target.status === "parked" || (target.status === "paused" && !project.schema.of(target).lifecycle.verbs.start);
  if (!TERMINAL.has(target.status) && !resumable) throw new UserError(`${target.id} is ${target.status}, not finished; reopen applies to finished items.`);
  return project.update(ref, (i) => {
    i.status = status;
    i.closed = undefined;
    i.body = appendToSection(i.body, journal(project, i), logLine(project, `Reopened (was ${target.status}).`));
  });
}

function criteriaKey(project: Project, item: Item): string {
  const key = project.schema.of(item).sections.find((s) => s.criteria)?.key;
  if (!key) throw new UserError(`${a(item.kind)} has no criteria.`);
  return getSection(item.body, key) !== undefined ? key : (["acceptance", "exit-criteria"].find((k) => getSection(item.body, k) !== undefined) ?? key);
}

export function tick(project: Project, ref: string, numbers: number[], done = true): Item {
  return project.update(ref, (item) => {
    const key = criteriaKey(project, item);
    const result = mapCriteria(getSection(item.body, key) ?? "", (box, n) => {
      if (!numbers.includes(n)) return undefined;
      if (box.struck)
        throw new UserError(`Criterion ${n} of ${item.id} is struck (${box.reason ?? "no reason"}); restore it with mdpt strike ${item.id} ${n} --undo first.`);
      return { ...box, done };
    });
    if (numbers.some((n) => n < 1 || n > result.count)) throw new UserError(`${item.id} has ${result.count} criteria.`);
    item.body = setSection(item.body, key, result.text);
  });
}

/** Strikes criteria that cannot be met, with the reason; struck criteria count neither as open nor as met. */
export function strike(project: Project, ref: string, numbers: number[], options: { reason?: string; undo?: boolean } = {}): Item {
  const reason = options.reason?.trim().replace(/\s+/g, " ");
  if (!options.undo && !reason) throw new UserError("--reason is required: why the criterion cannot be met, or where it moved.");
  if (reason) assertNoMarker(reason);
  return project.update(ref, (item) => {
    const key = criteriaKey(project, item);
    const result = mapCriteria(getSection(item.body, key) ?? "", (box, n) => {
      if (!numbers.includes(n)) return undefined;
      if (options.undo) return { text: box.text, done: false, struck: false };
      if (box.done) throw new UserError(`Criterion ${n} of ${item.id} is ticked; a met criterion is not struck (mdpt tick ${item.id} ${n} --undo first).`);
      return { text: box.text, done: false, struck: true, reason };
    });
    if (numbers.some((n) => n < 1 || n > result.count)) throw new UserError(`${item.id} has ${result.count} criteria.`);
    item.body = setSection(item.body, key, result.text);
  });
}

export interface CloseOptions {
  /** Work kinds: what came out of it, with evidence. */
  outcome?: string;
  verified?: string;
  successor?: string;
  /** Idea: `adopted` (default) or `tried`. */
  as?: string;
  /** Idea: the reason; question: the reason behind the answer. */
  reason?: string;
  /** Idea: the item that adopts it. */
  into?: string;
  /** Question: the owner's decision. */
  answer?: string;
}

/**
 * Ends an item successfully: work is done (every criterion ticked or struck, an outcome, no open
 * children), an idea is adopted or tried, a question is answered. There is no way to force it.
 */
export function close(project: Project, ref: string, options: CloseOptions): Item {
  const target = project.resolve(ref);
  const def = project.schema.of(target);
  const to = verbTarget(project, target, "close");
  if (TERMINAL.has(target.status)) throw new UserError(`${target.id} is already ${target.status}; reopen it first.`);
  for (const value of [options.outcome, options.reason, options.answer]) if (value) assertNoMarker(value);
  if (def.lifecycle.name === "idea") {
    const status = options.as ?? "adopted";
    if (!(to as readonly string[]).includes(status))
      throw new UserError(`An idea is closed --as ${(to as readonly string[]).join(" or ")}; decline it with mdpt drop, park it with mdpt pause.`);
    if (!options.reason?.trim()) throw new UserError("--reason is required: what became of the idea.");
    const into = options.into ? project.resolve(options.into).id : undefined;
    return project.update(ref, (i) => {
      i.status = status;
      i.closed = isoTime();
      if (into) i.related = unique([...i.related, into]);
      i.body = setSection(i.body, "disposition", `${status}${into ? ` → ${into}` : ""}: ${options.reason!.trim()}`);
    });
  }
  if (def.lifecycle.name === "question") {
    if (!options.answer?.trim()) throw new UserError(`An open question is closed with the owner's answer: mdpt decide ${target.id} "ANSWER" --why "…".`);
    if (!options.reason?.trim()) throw new UserError("--why is required: the reason behind the answer.");
    return project.update(ref, (i) => {
      i.status = to as string;
      i.closed = isoTime();
      i.body = setSection(i.body, "answer", options.answer!.trim());
      i.body = setSection(i.body, "why", options.reason!.trim());
    });
  }
  const problems: string[] = [];
  const live = liveWork(project, target);
  if (live.length) problems.push(`open children: ${live.map((c) => c.id).join(", ")} (close or drop them first)`);
  if (def.lifecycle.name === "milestone") {
    const byId = project.byId();
    const unresolved = target.depends.filter((id) => !id.includes(":") && byId.get(id) && !TERMINAL.has(byId.get(id)!.status));
    if (unresolved.length) problems.push(`not reached: it still depends on ${unresolved.join(", ")}`);
  }
  const boxes = acceptance(target);
  const open = boxes.flatMap((box, n) => (box.done || box.struck ? [] : [`${n + 1}. ${box.text}`]));
  if (open.length)
    problems.push(
      `${open.length} open criteri${open.length === 1 ? "on" : "a"}:\n      ${open.join("\n      ")}\n      Tick the met ones (mdpt tick ${target.id} N); strike one that cannot be met with its reason (mdpt strike ${target.id} N --reason "…").`,
    );
  else if (boxes.length && !boxes.some((b) => b.done))
    problems.push(`no criterion is ticked: an item whose criteria are all struck was not done (mdpt drop ${target.id} --reason "…")`);
  if (!options.outcome?.trim()) problems.push("--outcome is required: what came out of it, with evidence");
  if (options.verified && !["yes", "no", "partial"].includes(options.verified)) throw new UserError("--verified must be yes, no or partial.");
  const successor = options.successor ? project.resolve(options.successor).id : undefined;
  const draft = { ...target, body: options.outcome?.trim() ? setSection(target.body, "outcome", options.outcome) : target.body };
  problems.push(
    ...gaps(project, draft, "close")
      .filter((g) => g.section !== "Outcome")
      .map((g) => formatGap(g)),
  );
  if (problems.length) refuse(target, "be closed", problems);
  return project.update(ref, (i) => {
    i.status = to as string;
    i.closed = isoTime();
    i.verified = options.verified ?? i.verified;
    if (successor) i.successor = successor;
    i.body = setSection(i.body, "outcome", options.outcome!);
  });
}

/** Ends an item without success, with the reason: dropped, retired, declined, rejected, superseded or outdated. */
export function drop(project: Project, ref: string, reason: string): Item {
  if (!reason.trim()) throw new UserError("--reason is required.");
  assertNoMarker(reason);
  const target = project.resolve(ref);
  const status = verbTarget(project, target, "drop") as string;
  if (TERMINAL.has(target.status)) throw new UserError(`${target.id} is already ${target.status}; reopen it first.`);
  const live = liveWork(project, target);
  if (live.length) throw new UserError(`${target.id} still has open children (${live.map((c) => c.id).join(", ")}); close or drop them first.`);
  const word = status[0]!.toUpperCase() + status.slice(1);
  return project.update(ref, (i) => {
    const def = project.schema.of(i);
    i.status = status;
    i.closed = isoTime();
    if (def.sections.some((s) => s.key === "disposition")) i.body = setSection(i.body, "disposition", `${status}: ${reason.trim()}`);
    else if (def.sections.some((s) => s.key === "outcome")) i.body = setSection(i.body, "outcome", `${word}: ${reason.trim()}`);
    else i.body = appendToSection(i.body, journal(project, i), logLine(project, `${word}: ${reason.trim()}`));
  });
}

/** Records the owner's answer to an open question; only an open question can be decided. */
export function decide(project: Project, ref: string, answer: string, why?: string): Item {
  const target = project.resolve(ref);
  if (target.kind !== "question") {
    throw new UserError(
      `${target.id} is ${a(target.kind, false)}, not a question. Only an open question can be decided: track one with mdpt ask "…" --parent ${target.id} --option A --option B --recommend "…", or record a standing rule with mdpt new rule.`,
    );
  }
  if (target.status !== "proposed")
    throw new UserError(`${target.id} is already ${target.status}. To change the decision, ask again (mdpt ask "…" --related ${target.id}).`);
  return close(project, ref, { answer, reason: why });
}

export function split(project: Project, ref: string, titles: string[], kind?: string): Item[] {
  const parent = project.resolve(ref);
  if (!titles.length) throw new UserError("Give at least one child title.");
  const childKind = kind ?? (parent.type === "issue" ? parent.kind : "task");
  if (kindFor(project, childKind).type !== "issue") throw new UserError(`Children of a split are issues; ${childKind} is not an issue kind.`);
  const children = titles.map((title) =>
    newItem(project, childKind, title, {
      parent: parent.id,
      priority: parent.priority,
      tags: parent.tags,
      metrics: parent.metrics,
      sections: { investigation: `Split from ${parent.id}; its investigation and context apply. Not investigated separately yet.` },
      // The parts are named first and filled in before they are started; mdpt check lists what each lacks.
      incomplete: true,
    }),
  );
  log(project, parent.id, `Split into ${children.map((c) => c.id).join(", ")}.`);
  return children;
}

/** Names in key=value assignments that are no item field; setFields keeps them as extra frontmatter. */
export function unknownFields(assignments: string[]): string[] {
  return assignments.map((a) => /^([a-z_A-Z]+)(?:\+=|-=|=)/.exec(a)?.[1]).filter((name): name is string => !!name && !fieldKey(name));
}

/** The command that moves an item into `status`. */
function statusCommand(project: Project, item: Item, status: string): string {
  const verbs = project.schema.of(item).lifecycle.verbs;
  const verb = (Object.keys(verbs) as Verb[]).find((v) => (typeof verbs[v] === "string" ? verbs[v] === status : verbs[v]!.includes(status)));
  if (!verb) return `no command leads a ${item.kind} to "${status}"`;
  return verb === "close" && item.kind === "question" ? `mdpt decide ${item.id} "ANSWER" --why "…"` : `mdpt ${verb} ${item.id}`;
}

export function setFields(project: Project, ref: string, assignments: string[]): Item {
  return project.update(
    ref,
    (item) => {
      for (const assignment of assignments) {
        const match = /^([a-z_A-Z]+)(\+=|-=|=)([\s\S]*)$/.exec(assignment);
        if (!match) throw new UserError(`Use key=value, key+=value or key-=value (got "${assignment}").`);
        const [, name, op, raw] = match as unknown as [string, string, string, string];
        if (name === "milestone") {
          throw new UserError(
            `A milestone is an item: create it with mdpt new milestone "…" and add what it needs with mdpt set MILESTONE depends+=${item.id}.`,
          );
        }
        const key = fieldKey(name);
        if (key === "id") throw new UserError(`An item's ID never changes; create a new item instead of setting id.`);
        if (!key) {
          if (op !== "=") throw new UserError(`Unknown list field ${name}.`);
          if (raw === "") delete item.extra[name];
          else item.extra[name] = raw;
          continue;
        }
        if (key === "refs") {
          setRefs(project, item, op, raw);
          continue;
        }
        const resolve = (values: string[]) =>
          ["depends", "related", "supersedes"].includes(key) ? values.map((v) => (v.includes(":") ? v : project.resolve(v).id)) : values;
        if (isListField(key)) {
          const values = resolve(list(raw));
          if (op === "=") item[key] = values;
          else if (op === "+=") item[key] = unique([...item[key], ...values]);
          else item[key] = item[key].filter((v) => !values.includes(v));
          continue;
        }
        if (op !== "=") throw new UserError(`${name} is not a list field.`);
        // Status changes go through the verbs, which enforce their rules.
        if (key === "status") {
          if (item.status === raw) continue;
          throw new UserError(`mdpt set does not change statuses; use ${statusCommand(project, item, raw)}.`);
        }
        if (key === "kind" || key === "type") {
          const def = kindFor(project, raw);
          const before = project.schema.of(item).lifecycle;
          item.type = def.type;
          item.kind = def.kind;
          if (def.lifecycle !== before && !def.lifecycle.statuses.includes(item.status)) {
            if (TERMINAL.has(item.status))
              throw new UserError(`${item.id} is ${item.status}, which ${a(def.kind, false)} cannot be; reopen it before changing its kind.`);
            item.status = def.lifecycle.initial;
          }
          continue;
        }
        if (key === "parent" && raw) {
          item.parent = project.resolve(raw).id;
          continue;
        }
        if (key === "reviewEvery") {
          item.reviewEvery = raw ? wholeNumber(raw, "review_every", 1) : undefined;
          continue;
        }
        (item as unknown as Record<string, unknown>)[key] = raw === "" ? undefined : raw;
      }
    },
    { rename: assignments.some((a) => a.startsWith("title=")) },
  );
}

/** `refs+=PATH=REASON` adds a ref with its Relevant files line; `refs-=PATH` removes both. */
function setRefs(project: Project, item: Item, op: string, raw: string): void {
  if (op === "=") throw new UserError("Change refs one at a time: mdpt set ID refs+=PATH=REASON or refs-=PATH (each ref has its reason line).");
  const [target, ...rest] = raw.split("=");
  const ref = target!.trim();
  const lines = (getSection(item.body, "relevant-files") ?? "").split("\n").filter((l) => l.trim());
  if (op === "-=") {
    item.refs = item.refs.filter((r) => r !== ref);
    item.body = setSection(item.body, "relevant-files", lines.filter((l) => !refsInSection(l).includes(ref)).join("\n"));
    return;
  }
  const reason = rest.join("=").trim();
  const file = ref.split("#")[0]!;
  if (!file || path.isAbsolute(file) || !existsSync(path.join(project.root, file)))
    throw new UserError(`${file || "(empty)"} does not exist in the repository; refs point to existing files or directories.`);
  if (!reason) throw new UserError(`A ref needs its reason: mdpt set ${item.id} "refs+=${ref}=why this file matters".`);
  assertNoMarker(reason);
  item.refs = unique([...item.refs, ref]);
  item.body = setSection(item.body, "relevant-files", [...lines.filter((l) => !refsInSection(l).includes(ref)), refLine(item, ref, reason)].join("\n"));
}

/** Review verdicts keep, rescope, drop and merge for every kind; a direction's review records a KPI snapshot. */
export function review(project: Project, ref: string, verdict: string, options: { note?: string; into?: string } = {}): Item {
  const target = project.resolve(ref);
  const note = options.note?.trim();
  if (note) assertNoMarker(note);
  const section = journal(project, target);
  let snapshot = "";
  if (section === "reviews") {
    const metrics = loadMetrics(project).filter((m) => target.metrics.includes(m.id) || m.scope === target.id);
    const observations = loadObservations(project);
    const kpis = metrics
      .map((m) => `${m.id} ${formatValue(metricStats(m, observations).best?.value ?? metricStats(m, observations).latest?.value, m.unit)}`)
      .join(", ");
    snapshot = kpis ? ` (KPIs: ${kpis})` : "";
  }
  switch (verdict) {
    case "keep":
      return project.update(
        ref,
        (i) => {
          i.reviewed = isoTime();
          if (note || section === "reviews") i.body = appendToSection(i.body, section, logLine(project, `**keep**${note ? `: ${note}` : ""}${snapshot}`));
        },
        { touch: section === "reviews" },
      );
    case "rescope":
      if (!note) throw new UserError("--note is required: what changed in scope.");
      return project.update(ref, (i) => {
        i.reviewed = isoTime();
        i.rescoped = isoTime();
        i.body = appendToSection(i.body, section, logLine(project, `**rescope**: ${note}${snapshot}`));
      });
    case "drop":
      // Dropping can be refused (open children); the review line is written only once it went through.
      drop(project, ref, note ?? "no longer relevant after review");
      return project.update(ref, (i) => {
        i.reviewed = isoTime();
        if (section === "reviews") i.body = appendToSection(i.body, section, logLine(project, `**drop**${note ? `: ${note}` : ""}${snapshot}`));
      });
    case "merge": {
      if (!options.into) throw new UserError("--into ITEM is required for merge.");
      const into = project.resolve(options.into);
      log(project, into.id, `Merged ${target.id} (${target.title})${note ? `: ${note}` : ""}.`);
      project.update(ref, (i) => {
        i.related = unique([...i.related, into.id]);
      });
      return project.schema.of(target).lifecycle.name === "idea"
        ? close(project, ref, { as: "adopted", into: into.id, reason: `Merged into ${into.id}${note ? `: ${note}` : ""}.` })
        : drop(project, ref, `Merged into ${into.id}${note ? `: ${note}` : ""}.`);
    }
    default:
      throw new UserError("Review verdicts: keep, rescope, drop or merge.");
  }
}

/** Records that an experiment's protocol was fixed before any run, with a hash of its text. */
export function declare(project: Project, ref: string): Item {
  return project.update(ref, (i) => {
    const protocol = getSection(i.body, "protocol");
    if (i.kind !== "experiment") throw new UserError(`${i.id} is ${a(i.kind, false)}; only an experiment declares a protocol.`);
    if (!protocol) throw new UserError(`Write the Protocol section of ${i.id} first.`);
    if (i.declared) throw new UserError(`${i.id} was already declared on ${i.declared}; amend by logging the change and why.`);
    const hash = createHash("sha256").update(protocol).digest("hex").slice(0, 12);
    i.declared = isoTime();
    i.body = appendToSection(i.body, "log", logLine(project, `Protocol declared before any run (sha256 ${hash}).`));
  });
}

/**
 * Moves an owner-wide decision or note into the commons. The local item stays as a pointer
 * (superseded or outdated, successor `commons:id`), so existing references still lead somewhere.
 */
export function promote(project: Project, commons: Project, ref: string): { local: Item; shared: Item; commonsKey: string } {
  const item = project.resolve(ref);
  if (item.kind !== "rule" && item.kind !== "note") throw new UserError("Only rules and notes are promoted to the commons.");
  if (TERMINAL.has(item.status)) throw new UserError(`${item.id} is ${item.status}; promote only knowledge that is in force.`);
  const key = project.config.key;
  const commonsKey = commons.config.key || "commons";
  const taken = new Set(commons.items().map((i) => i.id));
  const [shared] = commons.createMany([
    {
      ...item,
      id: taken.has(item.id) ? undefined : item.id,
      parent: undefined,
      depends: [],
      // Links into the origin project are not reachable from the commons; `source` keeps the origin.
      related: item.related.filter((id) => id.includes(":")),
      supersedes: item.supersedes.filter((id) => id.includes(":")),
      session: undefined,
      source: `${key}:${item.id}`,
      updated: isoTime(),
    },
  ]);
  const local = project.update(item.id, (i) => {
    i.status = project.schema.of(i).lifecycle.verbs.drop as string;
    i.successor = `${commonsKey}:${shared!.id}`;
    i.closed = isoTime();
    i.body = appendToSection(i.body, "log", logLine(project, `Promoted to the commons as ${commonsKey}:${shared!.id}.`));
  });
  return { local, shared: shared!, commonsKey };
}
