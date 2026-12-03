import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";

export interface DocRule {
  path: string;
  covers: string[];
  budgetKB?: number;
}

export interface CheckRule {
  name: string;
  run: string;
  tier: "quick" | "full";
  paths: string[];
}

export interface Config {
  /** Version of the work/ layout; `mdpt migrate` brings older projects up to date. */
  format: number;
  name: string;
  key: string;
  mission: string;
  /** Time zone for showing times and calendar days: "local" (default) or an IANA name such as "Europe/Berlin". */
  timezone: string;
  budgets: { itemKB: number; outcomeLines: number; docKB: number; fileKB: number };
  stale: { activeDays: number; pausedDays: number; openDays: number; ideaDays: number; proposedDays: number };
  /** `perSession`: active items per main session; 0 (`none` in the file) means no limit. */
  wip: { perSession: number };
  scripts: string[];
  docs: DocRule[];
  search: string[];
  checks: CheckRule[];
  projects: Record<string, string>;
  /** Web address of a linked project's repository files, for clickable links to its items (`projects: { key: { path, url } }`). */
  urls: Record<string, string>;
  /** Kind overrides and a project's own kinds (`templates:`); read by buildSchema. */
  templates: unknown;
  /** Path of the shared commons project; undefined uses the user's (registry.ts userConfigFile), "none" disables it. */
  commons?: string;
  /** Where session files and their owner messages live: "local" in .mdpt/sessions (default), or "commit" in work/sessions. */
  sessions: "local" | "commit";
  /** `mdpt init` writes and refreshes the mdpt section of AGENTS.md, which Codex and Claude Code read. */
  agents: boolean;
  /** `mdpt init` writes and refreshes the skills mdpt, mdpt-issue and mdpt-plan for Claude Code and Codex. */
  skills: boolean;
}

export const WORK_DIR = "work";
/** Current version of the work/ layout. Raise it together with a new migration in migrations.ts. */
export const FORMAT = 5;
/** The oldest layout this tool reads and migrates: the first public format. */
export const OLDEST_FORMAT = 5;
export const CONFIG_FILE = "config.yaml";

/** The configuration file of the project at `root`. */
export function configPath(root: string): string {
  return path.join(root, WORK_DIR, CONFIG_FILE);
}

/** True when `dir` holds a project: a work/ folder with its configuration. */
export function isProject(dir: string): boolean {
  return existsSync(configPath(dir));
}

export const DEFAULTS: Config = {
  format: FORMAT,
  name: "",
  key: "",
  mission: "",
  timezone: "local",
  budgets: { itemKB: 8, outcomeLines: 8, docKB: 60, fileKB: 512 },
  stale: { activeDays: 7, pausedDays: 14, openDays: 45, ideaDays: 14, proposedDays: 3 },
  wip: { perSession: 2 },
  scripts: ["scripts/**", "tools/**", "bin/**"],
  docs: [],
  search: ["README.md", "AGENTS.md", "docs/**/*.md"],
  checks: [],
  projects: {},
  urls: {},
  templates: {},
  sessions: "local",
  agents: false,
  skills: false,
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function strings(value: unknown, fallback: string[]): string[] {
  return Array.isArray(value) ? value.map(String) : fallback;
}

export function parseConfig(text: string, fallbackName: string): Config {
  const raw = record(YAML.parse(text));
  const numbers = <T extends Record<string, number>>(base: T, value: unknown): T => {
    const source = record(value);
    const out = { ...base };
    for (const key of Object.keys(base)) {
      const n = Number(source[key]);
      if (source[key] !== undefined && Number.isFinite(n)) (out as Record<string, number>)[key] = n;
    }
    return out;
  };
  const name = String(raw.name ?? fallbackName);
  return {
    // Without `format:` the configuration is read as the current format.
    format: raw.format !== undefined && raw.format !== null && Number.isInteger(Number(raw.format)) && Number(raw.format) > 0 ? Number(raw.format) : FORMAT,
    name,
    key: String(raw.key ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-")),
    mission: String(raw.mission ?? "").trim(),
    timezone: String(raw.timezone ?? DEFAULTS.timezone).trim() || DEFAULTS.timezone,
    budgets: numbers(DEFAULTS.budgets, raw.budgets),
    stale: numbers(DEFAULTS.stale, raw.stale),
    wip: record(raw.wip).perSession === "none" ? { perSession: 0 } : numbers(DEFAULTS.wip, raw.wip),
    scripts: strings(raw.scripts, DEFAULTS.scripts),
    docs: (Array.isArray(raw.docs) ? raw.docs : []).map((d) => {
      const doc = record(d);
      return {
        path: String(doc.path ?? ""),
        covers: strings(doc.covers, []),
        budgetKB: doc.budgetKB === undefined ? undefined : Number(doc.budgetKB),
      };
    }),
    search: strings(raw.search, DEFAULTS.search),
    checks: (Array.isArray(raw.checks) ? raw.checks : []).map((c) => {
      const check = record(c);
      return {
        name: String(check.name ?? check.run ?? "check"),
        run: String(check.run ?? ""),
        tier: check.tier === "full" ? "full" : "quick",
        paths: strings(check.paths, []),
      };
    }),
    projects: Object.fromEntries(Object.entries(record(raw.projects)).map(([k, v]) => [k, String(typeof v === "object" && v ? (record(v).path ?? "") : v)])),
    urls: Object.fromEntries(
      Object.entries(record(raw.projects)).flatMap(([k, v]) => (typeof v === "object" && v && record(v).url ? [[k, String(record(v).url)]] : [])),
    ),
    templates: record(raw.templates),
    commons: raw.commons === undefined || raw.commons === null ? undefined : String(raw.commons),
    sessions: raw.sessions === "commit" ? "commit" : "local",
    agents: raw.agents === true,
    skills: raw.skills === true,
  };
}

/** The agent integration keys with what each makes `mdpt init` write. */
export const AGENT_KEYS = {
  agents: "the mdpt section in AGENTS.md, read by Codex and Claude Code",
  skills: "the skills mdpt, mdpt-issue and mdpt-plan in .claude/skills and .agents/skills",
};

/** The configuration line of an agent integration key, with its comment. */
export function agentKeyLine(key: keyof typeof AGENT_KEYS, value: boolean): string {
  return `${`${key}: ${value}`.padEnd(19)}# ${AGENT_KEYS[key]}`;
}

export function loadConfig(root: string): Config {
  const file = configPath(root);
  return parseConfig(existsSync(file) ? readFileSync(file, "utf8") : "", path.basename(root));
}

/** Walks up from `start` to the directory that contains `work/config.yaml`. */
export function findRoot(start: string): string | undefined {
  let dir = path.resolve(start);
  for (;;) {
    if (isProject(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

/** A value as one YAML scalar: plain when that reads back unchanged, else double-quoted. */
function scalar(value: string): string {
  return /^[A-Za-z0-9][\w.-]*$/.test(value) ? value : JSON.stringify(value);
}

export function configTemplate(name: string, key: string, mission: string): string {
  // The mission is one folded line: line breaks or control characters in it cannot start a new key.
  const line = mission.replace(/[\s\p{Cc}]+/gu, " ").trim();
  return `# mdpt project configuration. Run \`mdpt guide\` for the workflow.
format: ${FORMAT}            # layout version; \`mdpt migrate\` upgrades older projects
name: ${JSON.stringify(name)}
key: ${scalar(key)}            # short name for cross-project references (key:itemid)
mission: >
  ${line || "One or two sentences: what this project is for and what success looks like."}
timezone: local      # times in views and the viewer: local, or an IANA name such as Europe/Berlin

# Agent integration that \`mdpt init --agents\` and \`--skills\` switch on; every rerun of init refreshes it.
# ${agentKeyLine("agents", true)}
# ${agentKeyLine("skills", true)}

# Size budgets keep items and docs readable; \`mdpt check\` warns above them.
budgets:
  itemKB: 8            # item body
  outcomeLines: 8      # Outcome section
  docKB: 60            # living documents listed under docs
  fileKB: 512          # files added under work/

# Days without an update before \`mdpt triage\` flags an item.
stale:
  activeDays: 7
  pausedDays: 14
  openDays: 45
  ideaDays: 14
  proposedDays: 3      # open questions waiting for the owner

wip:
  perSession: 2        # active items per main session; 0 or none: no limit

# Script inventory for \`mdpt tools\` (purpose, references, near-duplicates).
scripts: ["scripts/**", "tools/**", "bin/**"]

# Living documents and the code they describe; \`mdpt check\` reports drift.
docs: []
#  - path: docs/design.md
#    covers: ["src/**"]

# Files searched by \`mdpt search\` besides items.
search: ["README.md", "AGENTS.md", "docs/**/*.md"]

# Which checks to run for which changed paths (\`mdpt checks\`).
checks: []
#  - name: unit
#    tier: quick
#    paths: ["src/**", "tests/**"]
#    run: npm test
#  - name: full
#    tier: full
#    run: make check

# Other projects for cross-references (key:itemid), \`mdpt search --all\` and the portfolio view.
# With a url, references to that project's items become clickable links.
projects: {}
#  app: ../MyApp
#  app: { path: ../MyApp, url: "https://git.example/owner/myapp/src/branch/main" }

# Templates: change the sections of a built-in kind or add kinds of your own (\`mdpt template\`).
# templates:
#  bug:
#    sections:
#      scope: { required: create }
#      reproduction: { heading: Reproduction, description: "Exact steps and the observed output.", required: create, after: symptom }
#  spike:
#    like: task
#    purpose: A time-boxed exploration.

# Rules and knowledge shared by all your projects (\`mdpt rules\`). By default the commons
# named in your user config (~/.config/mdpt/config.yaml, commons: PATH) is used, if any;
# set a path to use another for this project, or none.
# commons: none
`;
}
