import { parseArgs } from "node:util";
import { FORMAT } from "../core/config.ts";
import { formatState, newerFormatMessage } from "../core/migrations.ts";
import { Project } from "../core/project.ts";
import { BUILTIN_SCHEMA, type Schema } from "../core/schema.ts";
import { sectionFlag } from "../core/sections.ts";
import * as sessions from "../core/sessions.ts";
import { UserError } from "../core/util.ts";
import { keyOf, resolve, type Resolved } from "./commands.ts";
import { checkFlags, convert, parserOptions, rejectStrayValues } from "./flags.ts";
import { HANDLERS, type AnyHandler } from "./handlers.ts";

interface Parsed {
  command: string;
  /** The table entry; undefined for an unknown command. */
  resolved?: Resolved;
  values: Record<string, unknown>;
  known: Schema;
}

/** The project's kinds if the command runs inside one, else the built-in kinds: section flags come from them. */
function schemaFor(argv: string[]): Schema {
  const at = argv.findIndex((a) => a === "--root" || a.startsWith("--root="));
  const root = at < 0 ? undefined : argv[at]!.includes("=") ? argv[at]!.slice(7) : argv[at + 1];
  try {
    return Project.open({ root }).schema;
  } catch {
    return BUILTIN_SCHEMA;
  }
}

/**
 * Parses the whole command line before the command is chosen, so a flag's value is never taken for the
 * command (`mdpt --port 3917 serve`), refuses the flags the command does not read and converts its numbers.
 */
function parse(argv: string[]): Parsed {
  // Every section of every kind is a flag of `mdpt new` (--symptom, --investigation, …).
  const known = schemaFor(argv);
  const sectionFlags: string[] = known.kinds.flatMap((k) => k.sections.filter((s) => !s.generated).flatMap((s) => sectionFlag(s.key) ?? []));
  const options = parserOptions(sectionFlags);
  const names = (tokens: NonNullable<ReturnType<typeof parseArgs>["tokens"]>) => tokens.flatMap((t) => (t.kind === "option" ? [t.name] : []));
  const entry = (positionals: string[]) => {
    const [command = "help", ...args] = positionals;
    return { command, resolved: resolve(command, args) };
  };
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options, allowPositionals: true, strict: true, tokens: true });
  } catch (error) {
    // A flag no command knows: name the flags of the command it was given to, when that command is known.
    if ((error as NodeJS.ErrnoException).code !== "ERR_PARSE_ARGS_UNKNOWN_OPTION") throw error;
    const loose = parseArgs({ args: argv, options, allowPositionals: true, strict: false, tokens: true });
    const { resolved } = entry(loose.positionals);
    if (resolved) checkFlags(resolved.spec, names(loose.tokens), sectionFlags);
    throw error;
  }
  const { values, positionals, tokens } = parsed;
  const { command, resolved } = entry(positionals);
  if (values.help || values.version || !resolved) return { command, resolved, values, known };
  rejectStrayValues(resolved.spec, tokens);
  checkFlags(resolved.spec, names(tokens), sectionFlags);
  return { command, resolved, values: convert(resolved.spec, values), known };
}

async function main({ command, resolved, values, known }: Parsed): Promise<number> {
  const run = async (key: string, project?: Project) => {
    const handler = HANDLERS[key as keyof typeof HANDLERS] as AnyHandler;
    const context = { values, args: resolved?.args ?? [], sub: resolved?.sub, known };
    const result = await handler(
      project ? { ...context, project, schema: project.schema, session: values.session as string | undefined } : (context as Parameters<AnyHandler>[0]),
    );
    return result ?? 0;
  };
  if (values.help) return run("help");
  if (values.version) return run("version");
  if (!resolved) throw new UserError(`Unknown command "${command}". Run \`mdpt help\`.`);
  const spec = resolved.spec;
  if (spec.project === "none") return run(keyOf(spec));

  const project = Project.open({ root: values.root as string | undefined });
  if (spec.project === "any") return run(keyOf(spec), project);
  const format = formatState(project);
  if (format === "newer") throw new UserError(newerFormatMessage(project));
  if (format === "older") {
    if (spec.writes)
      throw new UserError(
        `${project.config.name} uses work/ format ${project.config.format}; this mdpt writes format ${FORMAT}. Run \`mdpt migrate\`, review and commit the result, then retry.`,
      );
    process.stderr.write(`mdpt: work/ uses format ${project.config.format}; run \`mdpt migrate\` to upgrade it.\n`);
  }
  const committedNotice = sessions.committedSessionsNotice(project);
  if (committedNotice) process.stderr.write(`mdpt: warning: ${committedNotice}\n`);
  return run(keyOf(spec), project);
}

try {
  process.exitCode = await main(parse(process.argv.slice(2)));
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  if (error instanceof UserError || code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" || code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") {
    process.stderr.write(`mdpt: ${(error as Error).message}\n`);
    process.exitCode = 2;
  } else {
    process.stderr.write(`mdpt: ${(error as Error).stack ?? error}\n`);
    process.exitCode = 1;
  }
}
