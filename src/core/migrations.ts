import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configPath, FORMAT } from "./config.ts";
import { gitRoot, tryGit } from "./git.ts";
import { readOwn, STATE_DIR, writeAtomic } from "./fsutil.ts";
import { Project, unsupportedFormat } from "./project.ts";
import { ensureState } from "./state.ts";
import { UserError } from "./util.ts";

/*
 * Versioning of the work/ layout. `format:` in work/config.yaml names the layout a project uses; FORMAT
 * is the one this tool writes. `mdpt migrate` (also run by `mdpt init`) applies the pending migrations
 * in order, so every project upgrades itself with one command and one reviewable commit.
 */

export const TOOL_ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const PACKAGE = JSON.parse(readFileSync(path.join(TOOL_ROOT, "package.json"), "utf8")) as { name: string; version: string };
export const TOOL_VERSION = String(PACKAGE.version);
/** The npm package (scoped: npm refuses the bare name mdpt as too similar to others); the command is mdpt. */
export const TOOL_PACKAGE = String(PACKAGE.name);

/** Set only in the bundle of the npm package (scripts/build-cli.ts): the commit it was built from, "" when unknown. */
declare const MDPT_BUILD: string | undefined;
/** The commit an installed package was built from, with -dirty for uncommitted changes; undefined when mdpt runs from a checkout. */
export const TOOL_BUILD = typeof MDPT_BUILD === "string" ? MDPT_BUILD : undefined;

/** How to update this mdpt: npm for an installed package, Git for a checkout. */
export const UPDATE_HINT = TOOL_BUILD === undefined ? `git -C ${TOOL_ROOT} pull, npm ci, npm run build` : `npm update -g ${TOOL_PACKAGE}`;

export const UNION_ATTRIBUTE = "work/observations/*.jsonl merge=union";
/** The merge driver for generated views, named after the format rather than the tool. */
export const VIEWS_DRIVER = "work-views";
const VIEW_ATTRIBUTES = [`work/README.md linguist-generated=true merge=${VIEWS_DRIVER}`, `work/*/README.md linguist-generated=true merge=${VIEWS_DRIVER}`];
export const ATTRIBUTES = [UNION_ATTRIBUTE, ...VIEW_ATTRIBUTES];

export interface Migration {
  /** The format the project has afterwards; the step starts from the one before it. */
  to: number;
  title: string;
  /** Applies the migration, or with `dryRun` only reports what it would do. */
  run(project: Project, options: { dryRun?: boolean }): string[];
}

/**
 * The steps from one format to the next, in order. Format 5 is the first public format and needs
 * none; a later format adds its step here and raises FORMAT.
 */
export const MIGRATIONS: Migration[] = [];

/** "older" can be migrated, "newer" needs a newer tool. */
export function formatState(project: Project): "current" | "older" | "newer" {
  return project.config.format === FORMAT ? "current" : project.config.format < FORMAT ? "older" : "newer";
}

export function newerFormatMessage(project: Project): string {
  return `${project.config.name} uses work/ format ${project.config.format}, but this mdpt (${TOOL_VERSION}) knows only up to ${FORMAT}. Update the tool: ${UPDATE_HINT}`;
}

/**
 * Sets a top-level key in work/config.yaml to `line`, keeping the rest of the file and its comments: the
 * line replaces the key's line, else its commented example (`# key: …`), else goes before the first setting.
 */
export function setConfigLine(root: string, key: string, line: string): void {
  const file = configPath(root);
  const text = readOwn(root, file) ?? "";
  const pattern = [new RegExp(`^${key}:.*$`, "m"), new RegExp(`^# ${key}:.*$`, "m")].find((p) => p.test(text));
  if (pattern)
    writeAtomic(
      root,
      file,
      text.replace(pattern, () => line),
    );
  else {
    const lines = text.split("\n");
    const at = lines.findIndex((l) => !l.startsWith("#"));
    lines.splice(at < 0 ? lines.length : at, 0, line);
    writeAtomic(root, file, lines.join("\n"));
  }
}

/** Sets `format:` in work/config.yaml, keeping the rest of the file and its comments. */
function setFormat(root: string, format: number): void {
  setConfigLine(root, "format", `format: ${format}            # layout version; \`mdpt migrate\` upgrades older projects`);
}

/** Git attributes for KPI logs and views, and the merge driver that keeps either side's views on a merge. */
function ensureGitSetup(root: string): string[] {
  const log: string[] = [];
  // Without Git there is nothing to merge; no .gitattributes is written.
  if (!gitRoot(root)) return log;
  const file = path.join(root, ".gitattributes");
  const current = readOwn(root, file) ?? "";
  const missing = ATTRIBUTES.filter((line) => !current.split("\n").includes(line));
  if (missing.length) {
    writeAtomic(root, file, `${current}${current && !current.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
    log.push(".gitattributes: merge rules for KPI logs and generated views");
  }
  // Repository-local Git config: on a merge, keep this side's views; the next mdpt change or `mdpt views` regenerates them.
  if (tryGit(root, ["config", "--get", `merge.${VIEWS_DRIVER}.driver`])?.trim() !== "true") {
    tryGit(root, ["config", `merge.${VIEWS_DRIVER}.name`, "work/ views: keep this side, regenerate with mdpt views"]);
    tryGit(root, ["config", `merge.${VIEWS_DRIVER}.driver`, "true"]);
    log.push(`git config: merge driver ${VIEWS_DRIVER} (this repository only)`);
  }
  return log;
}

/** Applies the pending migrations, then makes sure attributes, merge driver and views are in place. */
export function migrate(root: string, options: { dryRun?: boolean } = {}): string[] {
  let project = new Project(root);
  const unsupported = unsupportedFormat(project);
  if (unsupported) throw new UserError(unsupported);
  if (formatState(project) === "newer") throw new UserError(newerFormatMessage(project));
  const log: string[] = [];
  const pending = MIGRATIONS.filter((m) => m.to > project.config.format && m.to <= FORMAT);
  if (options.dryRun) {
    // Only the next migration can be previewed: a later one reads what the earlier one writes.
    const next = pending[0];
    if (!next) return [];
    log.push(`format ${next.to} (dry run, nothing written): ${next.title}`, ...next.run(project, { dryRun: true }).map((line) => `  ${line}`));
    if (pending.length > 1)
      log.push(
        `then format ${pending
          .slice(1)
          .map((m) => m.to)
          .join(", ")}: run mdpt migrate --dry-run again after this step`,
      );
    return log;
  }
  // Local state first: the folder with its .gitignore.
  if (ensureState(root)) log.push(`${STATE_DIR}/.gitignore: local state (sessions, owner messages, lock, caches) stays out of Git`);
  for (const migration of pending) {
    project = new Project(root);
    const current = project;
    current.lock(() => {
      log.push(`format ${migration.to}: ${migration.title}`, ...migration.run(current, {}).map((line) => `  ${line}`));
      setFormat(root, migration.to);
    });
  }
  log.push(...ensureGitSetup(root));
  project = new Project(root);
  const views = project.lock(() => project.refreshViews());
  if (views.length) log.push(`views: ${views.join(", ")}`);
  return log;
}
