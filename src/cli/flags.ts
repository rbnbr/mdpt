import type { parseArgs } from "node:util";
import { finiteNumber, UserError, wholeNumber } from "../core/util.ts";
import { flagName, GLOBAL_FLAGS, SPECS, TOP_FLAGS, type CommandSpec, type Flag, type GlobalFlag } from "./commands.ts";

type Option = { type: "string" | "boolean"; multiple?: boolean; short?: string };
type Tokens = NonNullable<ReturnType<typeof parseArgs>["tokens"]>;

function option(flag: Flag): Option {
  return {
    type: flag.type === "boolean" ? "boolean" : "string",
    ...(flag.type === "list" || flag.type === "strings" ? { multiple: true } : {}),
    ...(flag.short ? { short: flag.short } : {}),
  };
}

/**
 * The parser's options: every flag of the table, the global ones and a string flag per section of the
 * project's kinds. The command line is parsed before the command is known, so a flag has one type across
 * all commands.
 */
export function parserOptions(sectionFlags: readonly string[]): Record<string, Option> {
  const options: Record<string, Option> = Object.fromEntries(sectionFlags.map((flag) => [flag, { type: "string" }]));
  const defined = new Map<string, string>();
  const entries = [...Object.entries(TOP_FLAGS), ...Object.entries(GLOBAL_FLAGS), ...SPECS.flatMap((spec) => Object.entries(spec.flags))];
  for (const [name, flag] of entries) {
    const made = option(flag);
    const before = defined.get(name);
    if (before !== undefined && before !== JSON.stringify(made)) throw new Error(`internal: --${name} has two types in the command table`);
    defined.set(name, JSON.stringify(made));
    options[name] = made;
  }
  return options;
}

export function globalsOf(spec: CommandSpec): readonly GlobalFlag[] {
  return spec.globals ?? (Object.keys(GLOBAL_FLAGS) as GlobalFlag[]);
}

/** True when the entry reads `flag`; the section flags apply to the commands that create an item. */
export function takesFlag(spec: CommandSpec, flag: string, sectionFlags: readonly string[]): boolean {
  return Object.hasOwn(spec.flags, flag) || (globalsOf(spec) as readonly string[]).includes(flag) || (!!spec.creates && sectionFlags.includes(flag));
}

/** Refuses the first flag the entry does not read, naming the flags it does. */
export function checkFlags(spec: CommandSpec, flags: readonly string[], sectionFlags: readonly string[]): void {
  const wrong = flags.find((flag) => !takesFlag(spec, flag, sectionFlags));
  if (!wrong) return;
  const own = Object.entries(spec.flags).map(([name, flag]) => flagName(name, flag));
  const list = [...(spec.creates ? ["a flag per section of the kind (mdpt template KIND)"] : []), ...own];
  const hint = sectionFlags.includes(wrong) && !spec.creates ? ` Section text goes in with mdpt edit ID --section ${wrong} TEXT.` : "";
  const globals = globalsOf(spec)
    .map((f) => `--${f}`)
    .join(", ");
  const command = spec.sub ? `${spec.name} ${spec.sub}` : spec.name;
  throw new UserError(
    `mdpt ${command} does not take --${wrong}. ${list.length ? `Its flags: ${list.join(", ")}` : "It takes no flags of its own"}; global: ${globals}.${hint}`,
  );
}

/** The values as the entry's flags declare them: numbers checked and converted, choices checked. */
export function convert(spec: CommandSpec, values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...values };
  for (const [name, flag] of Object.entries(spec.flags)) {
    const raw = values[name];
    if (typeof raw !== "string") continue;
    if (flag.type === "int") out[name] = wholeNumber(raw, `--${name}`, flag.min ?? 0);
    else if (flag.type === "number") out[name] = finiteNumber(raw, `--${name}`);
    else if (flag.choices && !flag.choices.includes(raw))
      throw new UserError(`--${name} must be ${flag.choices.slice(0, -1).join(", ")} or ${flag.choices.at(-1)}.`);
  }
  return out;
}

/** In a command that creates an item, a bare word right after a list flag's value is a value the flag did not take; it must not extend the title. */
export function rejectStrayValues(spec: CommandSpec, tokens: Tokens): void {
  if (!spec.creates) return;
  tokens.forEach((token, i) => {
    const next = tokens[i + 1];
    if (token.kind !== "option" || next?.kind !== "positional") return;
    const flag = spec.flags[token.name];
    if (flag?.type !== "list" && flag?.type !== "strings") return;
    const comma = flag.type === "strings" ? "repeat the flag" : `separate them with commas (--${token.name} ${token.value},${next.value}) or repeat the flag`;
    throw new UserError(`"${next.value}" follows --${token.name} ${token.value}, which takes one value: ${comma}, and put the title or text before the flags.`);
  });
}
