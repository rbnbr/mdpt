import { flagName, GROUPS, SPECS, usageName, type CommandSpec, type Flag } from "../cli/commands.ts";
import { BUILTIN_SCHEMA, type Schema } from "./schema.ts";
import { sectionFlag } from "./sections.ts";

const WIDTH = 104;
const LINE = " ".repeat(10);
const MORE = " ".repeat(12);

function wrap(words: string[], indent: string, first = indent.length): string {
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const used = lines.length ? indent.length : first;
    if (line && used + line.length + 1 + word.length > WIDTH) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.join(`\n${indent}`);
}

function flagUsage(name: string, flag: Flag): string {
  const value = flag.type === "boolean" || !flag.arg ? "" : ` ${flag.arg}`;
  return `${flagName(name, flag)}${value}${flag.type === "strings" ? "…" : ""}`;
}

/** One command as the help shows it: its words, required flags, [optional flags] and (its help). */
function usage(spec: CommandSpec): string {
  const shown = Object.entries(spec.flags).filter(([name]) => !spec.helpFlags || spec.helpFlags.includes(name));
  const required = shown.filter(([, flag]) => flag.required).map(([name, flag]) => flagUsage(name, flag));
  const optional = shown.filter(([, flag]) => !flag.required).map(([name, flag]) => flagUsage(name, flag));
  return [usageName(spec), spec.args, ...required, optional.length ? `[${optional.join(" ")}]` : "", spec.help ? ` (${spec.help})` : ""]
    .filter(Boolean)
    .join(" ");
}

/**
 * The command reference printed by `mdpt help` and embedded in the mdpt skill, generated from the
 * command table (src/cli/commands.ts). The kinds and the section flags of `mdpt new` come from the
 * schema, so a project's own kinds appear in it.
 */
export function help(schema: Schema = BUILTIN_SCHEMA): string {
  const kinds = (["goal", "issue", "note"] as const)
    .map(
      (type) =>
        `${type}: ${schema.kinds
          .filter((k) => k.type === type)
          .map((k) => k.kind)
          .join("|")}`,
    )
    .map((text, i, all) => (i < all.length - 1 ? `${text} ·` : text));
  const flags = [
    ...new Set(schema.kinds.flatMap((k) => k.sections.filter((s) => !s.generated).flatMap((s) => (s.key === "options" ? [] : (sectionFlag(s.key) ?? []))))),
  ].map((f) => `--${f}`);
  const out = ["mdpt — a git-friendly Markdown project tracker (`mdpt guide` for the workflow)", ""];
  for (const group of GROUPS) {
    // Commands fill a line, separated by " · "; a long one wraps onto deeper indented lines.
    const lines: string[] = [];
    let line = "";
    const flush = () => {
      if (line) lines.push(line);
      line = "";
    };
    for (const spec of SPECS.filter((s) => s.group === group && s.name !== "help")) {
      const text = usage(spec);
      if (line && !line.includes("\n") && LINE.length + line.length + 3 + text.length <= WIDTH) line += ` · ${text}`;
      else {
        flush();
        line = wrap(text.split(" "), MORE, LINE.length);
      }
      if (spec.name === "new") {
        line += `\n${MORE}KIND    ${wrap(kinds, `${MORE}        `)}\n${MORE}section ${wrap(flags, `${MORE}        `)}\n${MORE}(template [KIND] lists a kind's sections, their flags and when each is required)`;
        flush();
      }
    }
    flush();
    out.push(`${group.padEnd(10)}${lines.join(`\n${LINE}`)}`);
  }
  out.push(
    "",
    "Global: --root DIR (project), --session NAME, --json; help (--help), version (--version).",
    "IDs are a topic word and four random characters (csv-7f3q); every creating command derives the",
    "word from the title, --word sets one or two words of up to 24 letters. IDs accept unique prefixes",
    "(csv).",
  );
  return out.join("\n");
}
