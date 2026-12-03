import { existsSync, lstatSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { aheadBehind, commitsSince, defaultBranch, lastChange, listFiles, tryGit, uncommitted, upstream, worktrees } from "./git.ts";
import { ID_PATTERN, MARKER_PREFIX } from "./ids.ts";
import { gapLabel, gaps } from "./actions.ts";
import { isLive, outcome } from "./items.ts";
import { linkBody, staleGenerated } from "./links.ts";
import { loadMetrics, loadObservations, type ObservationProblem } from "./metrics.ts";
import { WORK_DIR } from "./config.ts";
import { listOwn, readOwn, symlinkOn } from "./fsutil.ts";
import { committedSessions } from "./sessions.ts";
import type { Project } from "./project.ts";
import { agentsStatus, outdatedSkills } from "./agents.ts";
import { ATTRIBUTES, formatState, newerFormatMessage, VIEWS_DRIVER } from "./migrations.ts";
import { outdatedViews } from "./views.ts";
import { commonsRoot, tryLocate } from "./registry.ts";
import type { Finding, Item } from "./types.ts";

function findCycles(items: Item[], edges: (item: Item) => string[]): string[][] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const state = new Map<string, 1 | 2>();
  const cycles: string[][] = [];
  const stack: string[] = [];
  const visit = (id: string) => {
    state.set(id, 1);
    stack.push(id);
    for (const next of edges(byId.get(id)!)) {
      if (!byId.has(next)) continue;
      if (state.get(next) === 1) cycles.push([...stack.slice(stack.indexOf(next)), next]);
      else if (!state.has(next)) visit(next);
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const item of items) if (!state.has(item.id)) visit(item.id);
  return cycles;
}

/** True when `file`, relative to `root`, stays inside it; a tracked path must not probe the rest of the host. */
function withinRoot(root: string, file: string): boolean {
  const relative = path.relative(root, path.resolve(root, file));
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** A reference is `path`, `path#Symbol` or a URL. Line numbers drift and are reported. */
function checkRef(root: string, ref: string): string | undefined {
  if (/^[a-z]+:\/\//i.test(ref)) return undefined;
  const [file, symbol] = ref.split("#", 2) as [string, string | undefined];
  const lineRef = /^(.*?):(\d+)(?:-\d+)?$/.exec(file);
  if (!withinRoot(root, lineRef ? lineRef[1]! : file)) return "the path lies outside the repository";
  const target = path.join(root, lineRef ? lineRef[1]! : file);
  if (!existsSync(target)) return `missing file ${lineRef ? lineRef[1] : file}`;
  if (lineRef) return "line numbers drift; reference the symbol instead (path#Symbol)";
  // A symlink may point anywhere on the host; the symbol is looked up only in the repository's own files.
  if (symbol && !symlinkOn(root, target) && statSync(target).isFile()) {
    const text = readFileSync(target, "utf8");
    const name = symbol.split(/::|\./).at(-1)!;
    if (!text.includes(name)) return `symbol ${symbol} not found in ${file}`;
  }
  return undefined;
}

export interface CheckOptions {
  /** Skip slower Git-history checks (docs drift, worktrees, code markers). */
  quick?: boolean;
}

export function check(project: Project, options: CheckOptions = {}): Finding[] {
  const findings: Finding[] = [];
  const add: Add = (level, code, message, extra = {}) => findings.push({ level, code, message, ...extra });
  const format = formatState(project);
  checkSetup(project, format, add);
  const ids = checkItems(project, options, add);
  checkMetrics(project, ids, add);
  checkAgentFiles(project, format, add);
  if (project.isGit) checkGitSetup(project, add);
  if (!options.quick && project.isGit) {
    const pending = uncommitted(project.root, WORK_DIR);
    if (pending.length)
      add(
        "warn",
        "uncommitted",
        `${pending.length} uncommitted file(s) in ${WORK_DIR}/ (tracker writes); commit them on their own with mdpt commit before a script sweeps them into another commit`,
      );
    checkDocs(project, add);
    checkWorktrees(project, add);
    checkMarkers(project, ids, add);
  }
  const order = { error: 0, warn: 1, info: 2 };
  return findings.sort((a, b) => order[a.level] - order[b.level]);
}

type Add = (level: Finding["level"], code: string, message: string, extra?: Partial<Finding>) => void;

/** Unreadable files, the work/ format, stray session files and the time zone. */
function checkSetup(project: Project, format: ReturnType<typeof formatState>, add: Add): void {
  for (const problem of project.loadProblems()) {
    if (problem.skipped) add("warn", "skipped", problem.message, { file: problem.file });
    else add("error", "unreadable", problem.message, { file: problem.file });
  }
  if (format === "newer") add("error", "format", newerFormatMessage(project));
  if (format === "older") add("warn", "format", `work/ uses format ${project.config.format}; run mdpt migrate and commit the result`);
  if (!committedSessions(project)) {
    // Session files are local; ones in work/ came from a merge or a pull request and are never read.
    const stray = listOwn(project.root, path.join(project.workDir, "sessions")).filter((name) => name.endsWith(".md"));
    if (stray.length)
      add(
        "warn",
        "sessions",
        `work/sessions/ holds ${stray.join(", ")}, which mdpt ignores: session files are local in .mdpt/sessions/. Delete them (git rm), or set sessions: commit in work/config.yaml to keep sessions in Git`,
      );
  }
  if (project.config.timezone !== "local" && !project.zone)
    add("warn", "timezone", `timezone "${project.config.timezone}" in work/config.yaml is not a known IANA zone; times show in local time`);
}

/** Templates, generated sections, every item and the dependency and parent cycles; returns the item IDs. */
function checkItems(project: Project, options: CheckOptions, add: Add): Set<string> {
  for (const problem of project.schema.problems) add("error", "templates", `work/config.yaml: ${problem}`);
  const items = project.items();
  const byId = project.byId();
  const stale = staleGenerated(project);
  if (stale.length)
    add(
      "warn",
      "generated",
      `${stale.length} item(s) have outdated Related or Decisions sections (${stale.slice(0, 3).join(", ")}${stale.length > 3 ? ", …" : ""}); run mdpt views`,
    );
  const seen = new Map<string, Item>();
  for (const item of items) {
    const other = seen.get(item.id);
    if (other) {
      add("error", "duplicate-id", `${item.file} and ${other.file} share ID ${item.id}; give one a new ID`, { item: item.id });
    }
    seen.set(item.id, item);
    checkItem(project, item, byId, options, add);
  }
  for (const cycle of findCycles(items, (i) => i.depends)) add("error", "dependency-cycle", `dependency cycle: ${cycle.join(" → ")}`);
  for (const cycle of findCycles(items, (i) => (i.parent ? [i.parent] : []))) add("error", "parent-cycle", `parent cycle: ${cycle.join(" → ")}`);
  return new Set(seen.keys());
}

/** One item: its ID and file name, kind and status, completeness, links, refs and outcome length. */
function checkItem(project: Project, item: Item, byId: Map<string, Item>, options: CheckOptions, add: Add): void {
  if (!ID_PATTERN.test(item.id)) add("info", "id-format", `ID ${item.id} does not follow the generated format`, { item: item.id });
  if (!path.basename(item.file).startsWith(`${item.id}-`) && path.basename(item.file) !== `${item.id}.md`) {
    add("warn", "file-name", `${item.file} should start with its ID ${item.id}`, { item: item.id });
  }
  const def = project.schema.find(item.kind);
  if (!def || def.type !== item.type) {
    add(
      "error",
      "kind",
      `${item.id} has kind "${item.kind}", which is no ${item.type} kind (${project.schema.kinds
        .filter((k) => k.type === item.type)
        .map((k) => k.kind)
        .join(", ")}); set one with mdpt set ${item.id} kind=KIND`,
      { item: item.id },
    );
  } else if (!def.lifecycle.statuses.includes(item.status)) {
    add("error", "status", `${item.kind} ${item.id} has invalid status "${item.status}" (${def.lifecycle.statuses.join(", ")})`, { item: item.id });
  }
  // Closed items are exempt from the template's rules; a live one is completed before its next start or close.
  if (def && isLive(item)) {
    const missing = gaps(project, item, "create").map(gapLabel);
    // Kinds that are neither started nor closed never meet a gate; what they lack is information, not a blocker.
    const gated = def.lifecycle.verbs.start !== undefined || def.lifecycle.verbs.close !== undefined;
    if (missing.length) add(gated ? "warn" : "info", "incomplete", `${item.id} (${item.kind}) lacks: ${missing.join("; ")}`, { item: item.id });
  }
  const links: [string, string[]][] = [
    ["parent", item.parent ? [item.parent] : []],
    ["depends", item.depends],
    ["related", item.related],
    ["supersedes", item.supersedes],
    ["successor", item.successor ? [item.successor] : []],
  ];
  for (const [field, ids] of links) {
    for (const id of ids) {
      if (id.includes(":")) {
        if (!options.quick && !tryLocate(project, id))
          add("warn", "cross-ref", `${item.id}.${field} points to ${id}, which is not reachable (projects:/commons in work/config.yaml)`, { item: item.id });
        continue;
      }
      if (!byId.has(id)) add("error", "dangling", `${item.id}.${field} points to unknown item ${id}`, { item: item.id });
    }
  }
  if (isLive(item)) {
    for (const ref of item.refs) {
      const problem = checkRef(project.root, ref);
      if (problem) add("warn", "ref", `${item.id} ref ${ref}: ${problem}`, { item: item.id });
    }
    if (linkBody(item.body, item, byId) !== item.body)
      add("info", "unlinked", `${item.id} mentions item IDs that are not links; mdpt views links them`, { item: item.id });
  }
  const result = outcome(item);
  if (result && result.split("\n").filter((l) => l.trim()).length > project.config.budgets.outcomeLines) {
    add("warn", "long-outcome", `${item.id} outcome exceeds ${project.config.budgets.outcomeLines} lines; keep it compact`, { item: item.id });
  }
}

/** Metric definitions and observations: duplicates, unreadable lines, unknown metrics and items. */
function checkMetrics(project: Project, ids: Set<string>, add: Add): void {
  const metricIds = new Set<string>();
  for (const metric of loadMetrics(project)) {
    if (metricIds.has(metric.id)) add("error", "duplicate-metric", `metric ${metric.id} is defined twice`);
    metricIds.add(metric.id);
  }
  const problems: ObservationProblem[] = [];
  const observations = loadObservations(project, problems);
  for (const p of problems) add("error", "observation", `${p.file}:${p.line}: ${p.message}`, { file: p.file });
  const unknownMetrics = new Set(observations.filter((o) => !metricIds.has(o.metric)).map((o) => o.metric));
  for (const id of unknownMetrics) add("warn", "unknown-metric", `observations use undefined metric ${id}`);
  const unknownItems = new Set(observations.filter((o) => o.item && !ids.has(o.item)).map((o) => o.item!));
  for (const id of unknownItems) add("warn", "observation-item", `observations reference unknown item ${id}`);
}

/** The AGENTS.md section, the skills and the generated views mdpt init and views maintain. */
function checkAgentFiles(project: Project, format: ReturnType<typeof formatState>, add: Add): void {
  // Only a project that keeps the agent integration (agents:, skills: in work/config.yaml) is told to refresh it.
  if (project.config.agents && (project.config.commons !== "none" || commonsRoot(project))) {
    const status = agentsStatus(project.root);
    if (status === "outdated") add("warn", "agents-rules", "AGENTS.md lists rules that differ from the rules in force; run `mdpt init` to refresh it");
    if (status === "missing") add("warn", "agents-section", "AGENTS.md has no mdpt section; run `mdpt init` so every session learns the workflow and rules");
  }
  const skills = project.config.skills ? outdatedSkills(project.root) : [];
  if (skills.length) add("warn", "skills", `skills differ from this mdpt or the project's templates (${skills.join(", ")}); run mdpt init`);
  const outdated = format === "current" ? outdatedViews(project) : [];
  if (outdated.length) add("warn", "views", `generated views are out of date (${outdated.join(", ")}); run mdpt views`);
}

/** The merge rules in .gitattributes and the size of tracked work/ files. */
function checkGitSetup(project: Project, add: Add): void {
  let present: string[] = [];
  try {
    present = (readOwn(project.root, path.join(project.root, ".gitattributes")) ?? "").split("\n");
  } catch (error) {
    add("warn", "gitattributes", `${(error as Error).message}; mdpt migrate cannot add its merge rules`);
  }
  const lacking = ATTRIBUTES.filter((line) => !present.includes(line));
  if (lacking.length) {
    add("warn", "gitattributes", `.gitattributes lacks ${lacking.map((l) => `"${l}"`).join(", ")} (parallel work would conflict); run mdpt migrate`);
  }
  // The views driver keeps this side's file on every merge: right for the generated views, silent data loss elsewhere.
  const routed = present.map((line) => line.trim()).filter((line) => line.split(/\s+/).includes(`merge=${VIEWS_DRIVER}`) && !ATTRIBUTES.includes(line));
  if (routed.length) {
    add(
      "warn",
      "gitattributes-driver",
      `.gitattributes routes ${routed.map((l) => `"${l}"`).join(", ")} to the ${VIEWS_DRIVER} merge driver, which keeps this side on every merge; only the generated README views belong there`,
    );
  }
  for (const file of listFiles(project.root)) {
    if (!file.startsWith("work/")) continue;
    const size = lstatSync(path.join(project.root, file), { throwIfNoEntry: false })?.size ?? 0;
    if (size > project.config.budgets.fileKB * 1024) {
      add("warn", "large-file", `${file} is ${Math.round(size / 1024)} KB; keep large evidence outside Git`, { file });
    }
  }
}

function checkDocs(project: Project, add: Add): void {
  for (const doc of project.config.docs) {
    const full = path.join(project.root, doc.path);
    if (!withinRoot(project.root, doc.path) || symlinkOn(project.root, full)) {
      add("warn", "doc-missing", `configured doc ${doc.path} lies outside the repository or behind a symlink; list the repository's own files`, {
        file: doc.path,
      });
      continue;
    }
    if (!existsSync(full)) {
      add("warn", "doc-missing", `configured doc ${doc.path} does not exist`, { file: doc.path });
      continue;
    }
    const kb = statSync(full).size / 1024;
    const budget = doc.budgetKB ?? project.config.budgets.docKB;
    if (kb > budget) add("warn", "doc-size", `${doc.path} is ${Math.round(kb)} KB (budget ${budget} KB): split or condense it`, { file: doc.path });
    const changed = lastChange(project.root, doc.path);
    if (changed && doc.covers.length) {
      const count = commitsSince(project.root, doc.covers, changed);
      if (count > 0) add("warn", "doc-drift", `${doc.path}: ${count} commit(s) changed covered code since its last edit; review it`, { file: doc.path });
    }
  }
}

function checkWorktrees(project: Project, add: Add): void {
  const base = defaultBranch(project.root);
  const own = upstream(project.root);
  if (own) {
    const state = aheadBehind(project.root, "HEAD", own);
    if (state && state.behind > 0) add("warn", "behind-upstream", `this checkout is ${state.behind} commit(s) behind ${own}; pull before planning`);
  }
  for (const tree of worktrees(project.root)) {
    if (tree.prunable) {
      add("info", "worktree-prunable", `worktree ${tree.path} no longer exists (git worktree prune)`);
      continue;
    }
    if (!base || !tree.head) continue;
    const state = aheadBehind(project.root, tree.head, base);
    const label = `${tree.path}${tree.branch ? ` (${tree.branch})` : tree.detached ? " (detached)" : ""}`;
    if (state && state.ahead > 0) add("info", "worktree-unmerged", `${label} has ${state.ahead} commit(s) not in ${base}`);
    if (state && state.behind > 50) add("info", "worktree-behind", `${label} is ${state.behind} commit(s) behind ${base}`);
  }
}

function checkMarkers(project: Project, ids: Set<string>, add: Add): void {
  // Markdown is excluded: guides and docs show example markers.
  const raw =
    tryGit(project.root, ["grep", "-n", "-I", "-E", `${MARKER_PREFIX}[a-z][a-z0-9-]{5}`, "--", ".", ":(exclude)work/**", ":(exclude,glob)**/*.md"]) ?? "";
  const marker = new RegExp(`^([^:]+):(\\d+):.*?${MARKER_PREFIX}([a-z][a-z0-9-]*[a-z0-9])`);
  for (const line of raw.split("\n")) {
    const match = marker.exec(line);
    if (match && !ids.has(match[3]!) && ID_PATTERN.test(match[3]!)) {
      add("warn", "marker", `${match[1]}:${match[2]} marks unknown item ${match[3]}`, { file: match[1] });
    }
  }
}
