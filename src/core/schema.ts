import { sectionInfo, slugKey, type SectionInfo } from "./sections.ts";
import type { ItemType } from "./types.ts";

/** The moment from which a section must be filled. */
export type RequiredBy = "create" | "start" | "close";
const STAGE: Record<RequiredBy, number> = { create: 0, start: 1, close: 2 };

export type Verb = "start" | "pause" | "close" | "drop" | "reopen";

/**
 * A lifecycle fixes the statuses of a kind and what each of the five verbs does to it. Lifecycles are
 * built in; a project's own kinds pick one of them, because the commands depend on the statuses.
 */
export interface Lifecycle {
  name: string;
  statuses: readonly string[];
  initial: string;
  /** Target status per verb; a verb that is missing does not apply to the kind. */
  verbs: Partial<Record<Verb, string | readonly string[]>>;
  /** Statuses that end the item's life. */
  terminal: readonly string[];
  /** Terminal statuses that count as resolved for dependencies and parent progress. */
  resolved: readonly string[];
}

export const LIFECYCLES: Record<string, Lifecycle> = {
  work: {
    name: "work",
    statuses: ["open", "active", "paused", "done", "dropped"],
    initial: "open",
    verbs: { start: "active", pause: "paused", close: "done", drop: "dropped", reopen: "open" },
    terminal: ["done", "dropped"],
    resolved: ["done", "dropped"],
  },
  milestone: {
    name: "milestone",
    statuses: ["open", "done", "dropped"],
    initial: "open",
    verbs: { close: "done", drop: "dropped", reopen: "open" },
    terminal: ["done", "dropped"],
    resolved: ["done", "dropped"],
  },
  ongoing: {
    name: "ongoing",
    statuses: ["active", "paused", "retired"],
    initial: "active",
    verbs: { pause: "paused", drop: "retired", reopen: "active" },
    terminal: ["retired"],
    resolved: ["retired"],
  },
  note: {
    name: "note",
    statuses: ["current", "outdated"],
    initial: "current",
    verbs: { drop: "outdated", reopen: "current" },
    terminal: ["outdated"],
    resolved: ["outdated"],
  },
  idea: {
    name: "idea",
    statuses: ["new", "adopted", "tried", "declined", "parked"],
    initial: "new",
    verbs: { pause: "parked", close: ["adopted", "tried"], drop: "declined", reopen: "new" },
    terminal: ["adopted", "tried", "declined"],
    resolved: ["adopted", "tried", "declined"],
  },
  question: {
    name: "question",
    statuses: ["proposed", "answered", "rejected"],
    initial: "proposed",
    verbs: { close: "answered", drop: "rejected", reopen: "proposed" },
    terminal: ["answered", "rejected"],
    resolved: ["answered", "rejected"],
  },
  rule: {
    name: "rule",
    statuses: ["active", "superseded"],
    initial: "active",
    verbs: { drop: "superseded", reopen: "active" },
    terminal: ["superseded"],
    resolved: ["superseded"],
  },
};

export interface SectionRule {
  key: string;
  heading: string;
  description: string;
  /** Undefined: optional. */
  required?: RequiredBy;
  /** Required only while the item has refs (Relevant files of kinds that need no refs). */
  whenRefs?: boolean;
  generated?: boolean;
  /** A checkbox section; `min` boxes are needed once it is required. */
  criteria?: boolean;
  /** A list section; `min` list lines are needed once it is required. */
  list?: boolean;
  min?: number;
}

export interface KindDef {
  kind: string;
  type: ItemType;
  lifecycle: Lifecycle;
  /** What the kind is used for; shown by `mdpt template` and in the guides. */
  purpose: string;
  sections: SectionRule[];
  /** The section whose first line summarises the item. */
  lead: string;
  /** At least one ref is required at create. */
  refsRequired: boolean;
  builtin: boolean;
}

type Spec = [key: string, required?: RequiredBy | "refs", extra?: Partial<SectionRule>];

function rules(specs: Spec[]): SectionRule[] {
  return specs.map(([key, required, extra]) => {
    const info = sectionInfo(key)!;
    return {
      key,
      heading: info.heading,
      description: info.description,
      generated: info.generated,
      ...(required === "refs" ? { whenRefs: true } : required ? { required } : {}),
      ...extra,
    };
  });
}

const BOXES = { criteria: true, min: 1 } as const;
const TAIL: Spec[] = [["outcome", "close"], ["decisions"], ["related"], ["log"]];

function builtin(kind: string, type: ItemType, lifecycle: string, purpose: string, lead: string, specs: Spec[], refsRequired = false): KindDef {
  return { kind, type, lifecycle: LIFECYCLES[lifecycle]!, purpose, lead, sections: rules(specs), refsRequired, builtin: true };
}

export const BUILTIN_KINDS: readonly KindDef[] = [
  builtin("goal", "goal", "work", "An outcome with exit criteria that groups work.", "goal", [
    ["goal", "create"],
    ["investigation", "create"],
    ["scope"],
    ["relevant-files", "refs"],
    ["exit-criteria", "create", BOXES],
    ...TAIL,
  ]),
  builtin("direction", "goal", "ongoing", "An ongoing focus without an end, reviewed periodically.", "direction", [
    ["direction", "create"],
    ["investigation", "create"],
    ["scope"],
    ["relevant-files", "refs"],
    ["outcome"],
    ["decisions"],
    ["related"],
    ["reviews"],
  ]),
  builtin("milestone", "goal", "milestone", "A release or checkpoint. It depends on the items it needs and is never started.", "goal", [
    ["goal", "create"],
    ["investigation", "create"],
    ["scope"],
    ["exit-criteria", "create", BOXES],
    ...TAIL,
  ]),
  builtin("task", "issue", "work", "Work that changes no product behaviour: migration, cleanup, documentation, operations.", "goal", [
    ["goal", "create"],
    ["investigation", "create"],
    ["scope"],
    ["relevant-files", "refs"],
    ["preferred-fix-direction"],
    ["acceptance", "create", BOXES],
    ...TAIL,
  ]),
  builtin(
    "feature",
    "issue",
    "work",
    "A new capability.",
    "goal",
    [
      ["goal", "create"],
      ["investigation", "create"],
      ["scope", "create"],
      ["relevant-files", "create"],
      ["preferred-fix-direction", "create"],
      ["acceptance", "create", BOXES],
      ...TAIL,
    ],
    true,
  ),
  builtin(
    "bug",
    "issue",
    "work",
    "Behaviour that deviates from the intended one.",
    "symptom",
    [
      ["symptom", "create"],
      ["investigation", "create"],
      ["scope"],
      ["root-cause", "close"],
      ["relevant-files", "create"],
      ["preferred-fix-direction", "create"],
      ["acceptance", "create", BOXES],
      ...TAIL,
    ],
    true,
  ),
  builtin("experiment", "issue", "work", "A question answered by measurement.", "goal", [
    ["goal", "create"],
    ["hypothesis", "create"],
    ["investigation", "create"],
    ["scope"],
    ["protocol", "start"],
    ["relevant-files", "refs"],
    ["acceptance", "create", BOXES],
    ...TAIL,
  ]),
  builtin("note", "note", "note", "Durable knowledge.", "note", [
    ["note", "create"],
    ["investigation", "create"],
    ["relevant-files", "refs"],
    ["related"],
    ["log"],
  ]),
  builtin("idea", "note", "idea", "A suggestion, not an instruction.", "idea", [
    ["idea", "create"],
    ["investigation", "create"],
    ["disposition"],
    ["related"],
    ["log"],
  ]),
  builtin("question", "note", "question", "One open question for the owner.", "question", [
    ["question", "create"],
    ["options", "create", { list: true, min: 2 }],
    ["recommendation", "create"],
    ["answer"],
    ["why"],
    ["investigation", "create"],
    ["related"],
    ["log"],
  ]),
  builtin("rule", "note", "rule", "A standing rule, listed in AGENTS.md while in force.", "rule", [
    ["rule", "create"],
    ["why", "create"],
    ["investigation", "create"],
    ["related"],
    ["log"],
  ]),
];

export const DEFAULT_KIND: Record<ItemType, string> = { goal: "goal", issue: "task", note: "note" };

/** Kind overrides and additions under `templates:` in work/config.yaml. */
interface KindOverride {
  type?: string;
  /** Built-in kind whose sections and lifecycle the new kind starts from. */
  like?: string;
  lifecycle?: string;
  purpose?: string;
  refs?: string;
  sections?: Record<string, unknown>;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export interface Schema {
  kinds: KindDef[];
  /** Problems in the project's `templates:`; `mdpt check` reports them. */
  problems: string[];
  /** The definition of an item's kind; an unknown kind falls back to the default kind of its type. */
  of(item: { type: ItemType; kind?: string }): KindDef;
  find(kind: string): KindDef | undefined;
}

function applySections(base: SectionRule[], overrides: Record<string, unknown>, kind: string, problems: string[]): SectionRule[] {
  const result = base.map((s) => ({ ...s }));
  for (const [name, raw] of Object.entries(overrides)) {
    const key = slugKey(name);
    const at = result.findIndex((s) => s.key === key);
    if (raw === false || raw === null) {
      if (at >= 0 && (result[at]!.generated || key === "log"))
        problems.push(`templates.${kind}.sections.${name}: ${key} is written by mdpt and cannot be removed`);
      else if (at >= 0) result.splice(at, 1);
      continue;
    }
    const spec = record(raw);
    const known: SectionInfo | undefined = sectionInfo(key);
    const required = spec.required === undefined ? undefined : String(spec.required);
    if (required !== undefined && !["create", "start", "close", "never", "optional"].includes(required)) {
      problems.push(`templates.${kind}.sections.${name}.required must be create, start, close or optional`);
      continue;
    }
    const current: SectionRule =
      at >= 0 ? result[at]! : { key, heading: known?.heading ?? name, description: known?.description ?? "", generated: known?.generated };
    if (spec.heading !== undefined) current.heading = String(spec.heading);
    if (spec.description !== undefined) current.description = String(spec.description);
    if (required !== undefined) {
      current.whenRefs = undefined;
      current.required = required === "never" || required === "optional" ? undefined : (required as RequiredBy);
    }
    if (spec.checkboxes === true) Object.assign(current, { criteria: true, min: Number(spec.min ?? 1) });
    else if (spec.min !== undefined) current.min = Number(spec.min);
    if (!current.description) problems.push(`templates.${kind}.sections.${name} needs a description`);
    if (at < 0) {
      // A new section goes after the one named by `after`, else before the outcome and the generated sections.
      const after = spec.after === undefined ? -1 : result.findIndex((s) => s.key === slugKey(String(spec.after)));
      const tail = result.findIndex((s) => s.key === "outcome" || s.generated || s.key === "log" || s.key === "reviews" || s.key === "disposition");
      result.splice(after >= 0 ? after + 1 : tail >= 0 ? tail : result.length, 0, current);
    }
  }
  return result;
}

export function buildSchema(templates: unknown = {}): Schema {
  const problems: string[] = [];
  const kinds = BUILTIN_KINDS.map((k) => ({ ...k, sections: k.sections.map((s) => ({ ...s })) }));
  for (const [name, raw] of Object.entries(record(templates))) {
    const kind = slugKey(name);
    const override = record(raw) as KindOverride;
    const existing = kinds.find((k) => k.kind === kind);
    const like = override.like === undefined ? existing : kinds.find((k) => k.kind === slugKey(String(override.like)));
    if (override.like !== undefined && !like) {
      problems.push(`templates.${name}.like names the unknown kind "${override.like}"`);
      continue;
    }
    if (!existing && !like && !override.type) {
      problems.push(`templates.${name} is a new kind and needs "like: KIND" or a type (goal, issue or note)`);
      continue;
    }
    const type = (override.type ?? like?.type) as ItemType;
    if (!["goal", "issue", "note"].includes(type)) {
      problems.push(`templates.${name}.type must be goal, issue or note`);
      continue;
    }
    if (existing && override.type && override.type !== existing.type) {
      problems.push(`templates.${name}.type cannot change the type of the built-in kind ${kind}`);
      continue;
    }
    const lifecycle =
      override.lifecycle === undefined ? (like?.lifecycle ?? LIFECYCLES[type === "note" ? "note" : "work"]!) : LIFECYCLES[String(override.lifecycle)];
    if (!lifecycle || (existing && override.lifecycle !== undefined && lifecycle !== existing.lifecycle)) {
      problems.push(
        `templates.${name}.lifecycle must be one of ${Object.keys(LIFECYCLES).join(", ")}${existing ? " and cannot change for a built-in kind" : ""}`,
      );
      continue;
    }
    const base =
      like?.sections ??
      rules(
        type === "note" ? [["note", "create"], ["investigation", "create"], ["related"], ["log"]] : [["goal", "create"], ["investigation", "create"], ...TAIL],
      );
    const def: KindDef = {
      kind,
      type,
      lifecycle,
      purpose: override.purpose === undefined ? (like?.purpose ?? "") : String(override.purpose),
      lead: like?.lead ?? (type === "note" ? "note" : "goal"),
      refsRequired: override.refs === undefined ? (like?.refsRequired ?? false) : String(override.refs) === "required",
      sections: applySections(base, record(override.sections), name, problems),
      builtin: !!existing,
    };
    if (!def.sections.some((s) => s.key === def.lead)) def.lead = def.sections.find((s) => !s.generated)?.key ?? def.lead;
    if (existing) kinds[kinds.indexOf(existing)] = def;
    else kinds.push(def);
  }
  const byKind = new Map(kinds.map((k) => [k.kind, k]));
  return {
    kinds,
    problems,
    find: (kind) => byKind.get(kind),
    of: (item) => {
      const def = item.kind ? byKind.get(item.kind) : undefined;
      return def && def.type === item.type ? def : byKind.get(DEFAULT_KIND[item.type])!;
    },
  };
}

/** The schema without project overrides. */
export const BUILTIN_SCHEMA = buildSchema();

/** Sections that must be filled once the item reaches `stage`, in template order. */
export function requiredAt(def: KindDef, stage: RequiredBy, hasRefs: boolean): SectionRule[] {
  return def.sections.filter((s) => (s.required !== undefined && STAGE[s.required] <= STAGE[stage]) || (s.whenRefs && hasRefs));
}

/** Every status of every lifecycle that ends an item's life, for code that has no schema at hand. */
export const ALL_TERMINAL = new Set(Object.values(LIFECYCLES).flatMap((l) => l.terminal));
export const ALL_RESOLVED = new Set(Object.values(LIFECYCLES).flatMap((l) => l.resolved));
