/**
 * The command table: every command's name, subcommand, positional usage, flags with their types,
 * whether it writes, its one-line help and its group. `mdpt help`, the flag checks, the parser's
 * options and the dispatch (src/cli/handlers.ts#HANDLERS, typed by this table) all come from it.
 *
 * It holds data only: src/core/help.ts renders it into the mdpt skill, so it must not import the
 * modules the handlers use.
 */

/** How a flag's value is read: int and number are checked and converted, list splits at commas, list and strings repeat. */
export type FlagType = "string" | "boolean" | "int" | "number" | "list" | "strings";

export interface Flag {
  readonly type: FlagType;
  /** The value's placeholder in the help. */
  readonly arg?: string;
  /** The only values the flag takes. */
  readonly choices?: readonly string[];
  /** The smallest value of an int flag (default 0). */
  readonly min?: number;
  /** Shown without brackets in the help: the command needs it. */
  readonly required?: boolean;
  readonly short?: string;
}

type More = Omit<Flag, "type">;
const text = (arg?: string, more: More = {}) => ({ ...more, arg, type: "string" as const });
const oneOf = (choices: readonly string[], more: More = {}) => ({ ...more, choices, arg: choices.join("|"), type: "string" as const });
const bool = (more: More = {}) => ({ ...more, type: "boolean" as const });
const int = (arg = "N", more: More = {}) => ({ ...more, arg, type: "int" as const });
const num = (arg = "N", more: More = {}) => ({ ...more, arg, type: "number" as const });
/** Comma-separated values; the flag may repeat. */
const csv = (arg?: string, more: More = {}) => ({ ...more, arg, type: "list" as const });
/** One value per use; the flag may repeat. */
const many = (arg?: string, more: More = {}) => ({ ...more, arg, type: "strings" as const });

export const GROUPS = ["Focus", "Sessions", "Items", "KPIs", "Hygiene", "View", "Setup"] as const;
export type Group = (typeof GROUPS)[number];

export type GlobalFlag = "root" | "session" | "json";
/** Flags every command takes. */
export const GLOBAL_FLAGS = {
  root: text("DIR"),
  session: text("NAME"),
  json: bool(),
} as const satisfies Record<GlobalFlag, Flag>;

/** Read before any command: they print the help or the version instead. */
export const TOP_FLAGS = { help: bool({ short: "h" }), version: bool() } as const satisfies Record<string, Flag>;

export interface CommandSpec {
  readonly name: string;
  /** The first argument that selects this entry; an entry without one is the command's default. */
  readonly sub?: string;
  /** Other first arguments for the same entry (`inbox list` for the default `inbox`, `session next` for `session mission`). */
  readonly aliases?: readonly string[];
  /** The positional arguments in the help. */
  readonly args?: string;
  readonly flags: Readonly<Record<string, Flag>>;
  /** The flags the help lists, when not all visible ones (a command that shares the flags of `new`). */
  readonly helpFlags?: readonly string[];
  readonly help?: string;
  readonly group: Group;
  /** Writes to work/: a project on an older format must be migrated first. */
  readonly writes?: boolean;
  /** "none": runs without a project; "any": opens the project whatever its format. */
  readonly project?: "none" | "any";
  /** Global flags the command takes, when not all of them. */
  readonly globals?: readonly GlobalFlag[];
  /** Creates an item: the section flags of the item kinds apply. */
  readonly creates?: boolean;
}

/** Flags of the commands that create an item, besides a flag per section of its kind. */
const ITEM = {
  accept: many("TEXT"),
  option: many("TEXT"),
  ref: many("PATH=REASON"),
  parent: text("ID"),
  depends: csv("ID"),
  related: csv("ID"),
  priority: text(),
  tags: csv(),
  metrics: csv(),
  supersedes: text("ID"),
  "review-every": int("DAYS", { min: 1 }),
  start: bool(),
  word: text("TOPIC"),
  source: text(),
  body: text("TEXT"),
  "body-file": text("FILE|-"),
} as const;

const BODY = { body: text("TEXT"), "body-file": text("FILE|-") } as const;
const OBSERVATION = {
  subject: text(),
  case: text(),
  item: text("ID"),
  commit: text("SHA"),
  n: int("N", { min: 1 }),
  note: text(),
  source: text(),
  env: text(),
  t: text("TIME"),
} as const;
const INBOX_KINDS = ["task", "idea", "question", "correction", "info"];

export const COMMANDS = [
  // Focus
  { name: "focus", group: "Focus", flags: {} },
  { name: "overview", group: "Focus", flags: { since: text("24h") }, help: "--since: what changed" },
  { name: "next", group: "Focus", flags: { limit: int("N", { min: 1 }) } },

  // Sessions
  { name: "session", sub: "start", args: "NAME", group: "Sessions", writes: true, flags: { mission: text("TEXT") } },
  { name: "session", sub: "mission", aliases: ["next"], args: "TEXT", group: "Sessions", writes: true, flags: {} },
  { name: "session", sub: "note", args: "TEXT", group: "Sessions", writes: true, flags: {} },
  { name: "session", sub: "end", group: "Sessions", writes: true, flags: {} },
  { name: "session", sub: "list", group: "Sessions", flags: {} },
  { name: "session", group: "Sessions", flags: {}, help: "this checkout's session" },
  { name: "inbox", aliases: ["list"], group: "Sessions", flags: { all: bool() } },
  {
    name: "inbox",
    sub: "add",
    args: "TEXT",
    group: "Sessions",
    writes: true,
    flags: { kind: oneOf(INBOX_KINDS), title: text("TEXT"), investigation: text("TEXT"), word: text("TOPIC") },
    help: "--title, --investigation and --word for an idea",
  },
  { name: "inbox", sub: "done", aliases: ["drop", "reopen"], args: "N…", group: "Sessions", writes: true, flags: { note: text("TEXT"), item: text("ID") } },
  { name: "board", sub: "add", args: "TEXT", group: "Sessions", writes: true, flags: { topic: text() } },
  { name: "board", group: "Sessions", flags: { since: text("48h") } },

  // Items
  {
    name: "new",
    args: "KIND TITLE",
    group: "Items",
    writes: true,
    creates: true,
    flags: ITEM,
    help: "a flag per section; --accept adds a criterion, --option an option of a question, --ref a ref with its reason; --depends --related --tags --metrics take comma-separated values and may repeat",
  },
  {
    name: "idea",
    args: "TEXT --investigation TEXT",
    group: "Items",
    writes: true,
    creates: true,
    flags: { ...ITEM, title: text("TEXT") },
    helpFlags: ["title"],
    help: "new idea with TEXT as its idea; the flags of new",
  },
  {
    name: "ask",
    args: "QUESTION --option A --option B --recommend TEXT --investigation TEXT",
    group: "Items",
    writes: true,
    creates: true,
    flags: { ...ITEM, title: text("TEXT") },
    helpFlags: ["title"],
    help: "new question; the flags of new",
  },
  {
    name: "note",
    args: "TITLE --note TEXT --investigation TEXT",
    group: "Items",
    writes: true,
    creates: true,
    flags: ITEM,
    helpFlags: [],
    help: "new note; the flags of new",
  },
  {
    name: "decide",
    args: 'QUESTION "ANSWER"',
    group: "Items",
    writes: true,
    flags: { why: text("TEXT", { required: true }), answer: text("TEXT") },
    help: "the owner's answer to an open question",
  },
  { name: "start", args: "ID", group: "Items", writes: true, flags: {} },
  { name: "pause", args: "ID", group: "Items", writes: true, flags: { reason: text("TEXT", { required: true }), next: text("TEXT", { required: true }) } },
  { name: "reopen", args: "ID", group: "Items", writes: true, flags: {} },
  { name: "drop", args: "ID", group: "Items", writes: true, flags: { reason: text("TEXT", { required: true }) } },
  {
    name: "close",
    args: "ID",
    group: "Items",
    writes: true,
    flags: {
      outcome: text("TEXT", { required: true }),
      verified: text("yes|no|partial"),
      successor: text("ID"),
      as: text("adopted|tried"),
      reason: text("TEXT"),
      why: text("TEXT"),
      into: text("ID"),
      answer: text("TEXT"),
    },
    help: "an idea: --as adopted|tried --reason TEXT [--into ID]; a question: decide",
  },
  { name: "log", args: "ID TEXT", group: "Items", writes: true, flags: {} },
  { name: "tick", args: "ID N…", group: "Items", writes: true, flags: { undo: bool() } },
  {
    name: "strike",
    args: "ID N…",
    group: "Items",
    writes: true,
    flags: { reason: text("TEXT", { required: true }), undo: bool() },
    help: "a criterion that cannot be met; close needs every criterion ticked or struck and no open children",
  },
  {
    name: "edit",
    args: "ID [--] TEXT",
    group: "Items",
    writes: true,
    flags: { section: text("NAME", { required: true }), replace: bool(), ...BODY },
    help: "append to or replace one section",
  },
  {
    name: "set",
    args: "ID key=value|key+=value|key-=value…",
    group: "Items",
    writes: true,
    flags: {},
    help: "parent, priority, depends, related, tags, title, kind, review_every, refs+=PATH=REASON; not status",
  },
  { name: "split", args: "ID TITLE…", group: "Items", writes: true, flags: { kind: text("KIND") } },
  { name: "declare", args: "ID", group: "Items", writes: true, flags: {}, help: "experiment protocol" },
  { name: "review", args: "ID keep|rescope|drop|merge", group: "Items", writes: true, flags: { note: text("TEXT"), into: text("ID") } },
  {
    name: "show",
    args: "ID|KEY:ID",
    group: "Items",
    flags: { full: bool(), original: bool(), all: bool() },
    help: "--original: the file the item was converted from; a milestone: what it depends on, --all adds closed ones",
  },
  {
    name: "list",
    args: "[ID]",
    group: "Items",
    flags: {
      tree: bool(),
      type: text("TYPE"),
      kind: text("KIND"),
      status: text("STATUS"),
      tag: text("TAG"),
      milestone: text("M"),
      parent: text("ID"),
      all: bool(),
    },
    help: "--tree [ID]: the tree under ID; --session NAME: that session's items",
  },
  {
    name: "search",
    args: "QUERY…",
    group: "Items",
    flags: { type: text("issue,doc,script…"), status: text("open,active…"), limit: int("N", { min: 1 }), all: bool() },
    help: "--all: also linked projects and the commons",
  },
  { name: "rules", group: "Items", flags: {} },
  { name: "promote", args: "ID", group: "Items", writes: true, flags: {}, help: "to the commons" },
  { name: "brief", args: "ID", group: "Items", flags: {}, help: "prompt for a subagent" },
  {
    name: "commit",
    group: "Items",
    writes: true,
    flags: { message: text("SUBJECT", { short: "m" }), ...BODY, trailer: many('"Key: value"'), "dry-run": bool() },
    help: "commits work/ only; the subject and body default to a summary of the touched items",
  },

  // KPIs
  { name: "kpi", aliases: ["show"], args: "[METRIC]", group: "KPIs", flags: { subject: text(), group: text("G|ungrouped") } },
  {
    name: "kpi",
    sub: "define",
    args: "ID",
    group: "KPIs",
    writes: true,
    flags: {
      name: text("NAME"),
      unit: text(),
      better: oneOf(["lower", "higher", "none"]),
      scope: text("ID|project"),
      headline: bool(),
      target: num("N"),
      protocol: text(),
      group: text("G"),
    },
    help: 'rerun to change; --group "" clears',
  },
  {
    name: "kpi",
    sub: "add",
    args: "METRIC VALUE",
    group: "KPIs",
    writes: true,
    flags: { value: text("VALUE"), ...OBSERVATION },
    help: "VALUE null: not measured",
  },
  { name: "kpi", sub: "import", args: "FILE", group: "KPIs", writes: true, flags: { set: many("METRIC=/json/pointer", { required: true }), ...OBSERVATION } },
  { name: "kpi", sub: "compare", args: "METRIC", group: "KPIs", flags: { by: oneOf(["subject", "case"]) } },

  // Hygiene
  { name: "triage", group: "Hygiene", flags: {} },
  { name: "check", group: "Hygiene", flags: { quick: bool() } },
  { name: "tools", group: "Hygiene", flags: { duplicates: bool(), unreferenced: bool() } },
  {
    name: "checks",
    group: "Hygiene",
    flags: { changed: bool(), all: bool(), base: text("REF"), tier: oneOf(["quick", "full"]), run: bool(), trust: bool() },
    help: "the checks for the files changed since --base, the default (--changed), or --all",
  },

  // View
  { name: "views", group: "View", writes: true, flags: {}, help: "regenerate the README views and the generated sections" },
  {
    name: "serve",
    args: "[PROJECT_DIR…]",
    group: "View",
    project: "none",
    globals: ["root"],
    flags: { port: int("3000"), host: text("127.0.0.1"), expose: bool() },
  },
  { name: "export", args: "[PROJECT_DIR…]", group: "View", project: "none", globals: ["root"], flags: { out: text("FILE.html") } },
  { name: "snapshot", group: "View", flags: {} },

  // Setup
  {
    name: "init",
    group: "Setup",
    project: "none",
    flags: { name: text(), key: text(), mission: text(), agents: bool(), skills: bool() },
    help: "rerun to refresh the managed files; --agents and --skills switch on the AGENTS.md section and the skills",
  },
  { name: "migrate", group: "Setup", project: "any", writes: true, flags: { "dry-run": bool() }, help: "upgrade work/ to this tool's format" },
  { name: "version", group: "Setup", project: "none", flags: {} },
  { name: "help", group: "Setup", project: "none", flags: {} },
  { name: "guide", args: "[TOPIC]", group: "Setup", project: "none", flags: {} },
  { name: "template", args: "[KIND]", group: "Setup", flags: {} },
] as const satisfies readonly CommandSpec[];

/** The table's entries. */
export type Spec = (typeof COMMANDS)[number];
/** "kpi add" for a subcommand, else the command's name. */
export type KeyOf<E> = E extends { name: infer N extends string; sub: infer S extends string }
  ? `${N} ${S}`
  : E extends { name: infer N extends string }
    ? N
    : never;
export type SpecByKey = { [E in Spec as KeyOf<E>]: E };
export type CommandKey = keyof SpecByKey;

type ValueOf<F> = F extends { type: "boolean" }
  ? boolean
  : F extends { type: "int" | "number" }
    ? number
    : F extends { type: "list" | "strings" }
      ? string[]
      : string;
/** The converted values of `flags`, with the global ones. */
export type Values<F> = { -readonly [K in keyof F]?: ValueOf<F[K]> } & { [K in GlobalFlag]?: ValueOf<(typeof GLOBAL_FLAGS)[K]> };
export type ItemValues = Values<typeof ITEM>;
export type BodyValues = Values<typeof BODY>;

export const SPECS: readonly CommandSpec[] = COMMANDS;

export function keyOf(spec: CommandSpec): CommandKey {
  return (spec.sub ? `${spec.name} ${spec.sub}` : spec.name) as CommandKey;
}

export interface Resolved {
  spec: CommandSpec;
  /** The word that chose the entry (`add`, or `list` for the default `inbox`), if one did. */
  sub?: string;
  /** The positional arguments after the command and that word. */
  args: string[];
}

/** The entry `command ...args` runs: the subcommand named by the first argument, else the command's default. */
export function resolve(command: string, args: readonly string[]): Resolved | undefined {
  const entries = SPECS.filter((spec) => spec.name === command);
  const [first, ...rest] = args;
  const named = first === undefined ? undefined : entries.find((spec) => spec.sub && (spec.sub === first || spec.aliases?.includes(first)));
  if (named) return { spec: named, sub: first, args: rest };
  const fallback = entries.find((spec) => !spec.sub);
  if (!fallback) return entries[0] && { spec: entries[0], args: [...args] };
  return first !== undefined && fallback.aliases?.includes(first) ? { spec: fallback, sub: first, args: rest } : { spec: fallback, args: [...args] };
}

/** The command as the user calls it: `kpi add`, `inbox done|drop|reopen`, `inbox [list]`. */
export function usageName(spec: CommandSpec): string {
  const words = [spec.sub, ...(spec.aliases ?? [])].filter(Boolean).join("|");
  return spec.sub ? `${spec.name} ${words}` : words ? `${spec.name} [${words}]` : spec.name;
}

export function flagName(name: string, flag: Flag): string {
  return flag.short ? `-${flag.short}/--${name}` : `--${name}`;
}
