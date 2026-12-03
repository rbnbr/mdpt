import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isProject } from "./config.ts";
import { writeAtomic } from "./fsutil.ts";
import { TOOL_PACKAGE, TOOL_ROOT } from "./migrations.ts";
import { help } from "./help.ts";
import { Project } from "./project.ts";
import { rulesInForce } from "./registry.ts";
import { renderGuide } from "./render.ts";
import { BUILTIN_SCHEMA, type Schema } from "./schema.ts";
import { lf } from "./util.ts";

const BEGIN = "<!-- work:begin (managed by `mdpt init`; edit outside these markers) -->";
const END = "<!-- work:end -->";
/** The section's markers, also with an edited comment after `work:begin`. */
const BEGIN_LIKE = /<!-- work:begin/;
const END_LIKE = /<!-- work:end -->/;
const DIGEST = /<!-- work:rules ([0-9a-f]{8}) -->/;

/**
 * Owner-wide rules plus this project's rules, as one line each. They are mirrored into
 * AGENTS.md so every session sees them without running mdpt, and Git records when they change.
 */
export function ruleLines(root: string): string[] {
  if (!isProject(root)) return [];
  const project = new Project(root);
  return rulesInForce(project)
    .filter((r) => r.origin !== project.config.key || r.item.kind === "rule")
    .map((r) => `- ${r.item.title} (${r.origin === project.config.key ? r.item.id : `${r.origin}:${r.item.id}`})`);
}

function digest(lines: string[]): string {
  return createHash("sha256").update(lines.join("\n")).digest("hex").slice(0, 8);
}

/** The public repository from package.json; never a local path or this installation's Git remote. */
function repositoryUrl(): string | undefined {
  try {
    const pkg = JSON.parse(readFileSync(path.join(TOOL_ROOT, "package.json"), "utf8")) as { repository?: string | { url?: string } };
    const url = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
    return url?.replace(/^git\+/, "").replace(/\.git$/, "") || undefined;
  } catch {
    return undefined;
  }
}

function installLine(): string {
  const url = repositoryUrl();
  return `If \`mdpt\` is not on the PATH, install it once per machine with \`npm install -g ${TOOL_PACKAGE}\` (Node 24 or newer${url ? `; source: ${url}` : ""}).`;
}

export function agentsSection(root: string): string {
  const rules = ruleLines(root);
  const rulesBlock = rules.length
    ? `
### Rules in force

Rules shared through the commons and this project's rules; \`mdpt rules\` shows their
full text. Rerun \`mdpt init\` when \`mdpt check\` reports this list as outdated.

${rules.join("\n")}
<!-- work:rules ${digest(rules)} -->
`
    : "";
  return `${BEGIN}
## Project tracker (mdpt)

Goals, issues, questions, ideas, rules, knowledge and KPIs of this repository live in \`work/\`
and are managed with the \`mdpt\` CLI (\`mdpt help\`). ${installLine()}

- Main sessions: run \`mdpt focus\` at the start, after a compaction or restart, and before
  choosing the next step; follow \`mdpt guide main\`.
- Capture owner messages that arrive mid-task with \`mdpt inbox add "…"\` and handle them at
  the next step boundary; ideas are suggestions (\`--kind idea\`), not instructions.
- Create items with \`mdpt new KIND "Title"\` and a flag per section; \`mdpt template KIND\`
  lists the sections and when each is required (\`mdpt guide items\`).
- Only the owner decides. Track a needed decision as a question (\`mdpt ask\`), ask it in the
  conversation and record the answer with \`mdpt decide\`.
- Delegate with \`mdpt brief ID\`; subagents work from the brief (\`mdpt guide subagent\`).
- Before writing code, scripts or docs, look for existing ones (\`mdpt search\`); run only
  the checks mapped to your changes (\`mdpt checks\`).
- Close work with \`mdpt close ID --outcome "…"\` (result plus evidence), record
  measurements with \`mdpt kpi add\`, and mention item IDs in commit messages.
- Never hand-pick IDs (\`--word\` sets only their topic word). The README.md files in
  \`work/\` and the Decisions and Related sections of items are generated: never edit them;
  every mdpt change rewrites them, \`mdpt views\` after a merge.
${rulesBlock}${END}
`;
}

/** Writes or refreshes the managed section of AGENTS.md; returns what happened. */
export function writeAgentsSection(root: string): "created" | "updated" | "unchanged" {
  const file = path.join(root, "AGENTS.md");
  const section = agentsSection(root);
  if (!existsSync(file)) {
    writeAtomic(root, file, `# Agent instructions\n\n${section}`);
    return "created";
  }
  const current = lf(readFileSync(file, "utf8"));
  const begin = current.search(BEGIN_LIKE);
  const end = END_LIKE.exec(current);
  const next =
    begin >= 0 && end && end.index > begin
      ? `${current.slice(0, begin)}${section.trimEnd()}${current.slice(end.index + end[0].length)}`
      : `${current.trimEnd()}\n\n${section}`;
  if (next === current) return "unchanged";
  writeAtomic(root, file, next);
  return "updated";
}

/** Whether AGENTS.md carries the managed section and its rule list matches the rules in force. */
export function agentsStatus(root: string): "missing" | "outdated" | "current" {
  const file = path.join(root, "AGENTS.md");
  if (!existsSync(file)) return "missing";
  const text = lf(readFileSync(file, "utf8"));
  if (!BEGIN_LIKE.test(text)) return "missing";
  const recorded = DIGEST.exec(text)?.[1];
  const lines = ruleLines(root);
  if (!lines.length) return recorded ? "outdated" : "current";
  return recorded === digest(lines) ? "current" : "outdated";
}

const MANAGED = "Generated by `mdpt init` from the mdpt guides; rerun `mdpt init` after updating the tool instead of editing this file.";

/** A skill carries its guide text, so an agent has the workflow and commands without another call. */
function skill(name: string, description: string, body: string): string {
  // A JSON string is a valid double-quoted YAML scalar: a ": " or a quote in the text cannot break the frontmatter,
  // which Claude Code and Codex would otherwise read without a name or description.
  return `---
name: ${name}
description: ${JSON.stringify(description)}
---

${body}

${installLine()} ${MANAGED}
`;
}

/** The kinds of the project at `root`; the built-in ones where there is no readable project. */
function schemaAt(root: string): Schema {
  if (!isProject(root)) return BUILTIN_SCHEMA;
  try {
    return new Project(root).schema;
  } catch {
    return BUILTIN_SCHEMA;
  }
}

/**
 * Skills `mdpt init` installs for Claude Code (.claude/skills) and Codex (.agents/skills). Their text
 * is the guides with the parts generated from the schema, so it follows the project's `templates:`.
 */
export function skills(schema: Schema = BUILTIN_SCHEMA): Record<string, string> {
  return {
    mdpt: skill(
      "mdpt",
      "Track goals, issues, questions, ideas, rules, knowledge and KPIs of this repository in work/ with the mdpt CLI. Use at session start, after compaction, when the owner sends a task or idea, before delegating to a subagent, and when closing work or recording measurements.",
      `${renderGuide("index", schema)}\n\n## Commands\n\n\`\`\`text\n${help(schema)}\n\`\`\``,
    ),
    "mdpt-issue": skill(
      "mdpt-issue",
      'Investigate one reported problem or requested capability in the code base and report it as the draft of an issue, with its kind\'s sections and a preferred fix direction, recorded with mdpt after the owner agrees; or work on or resolve one named issue. Use when the owner reports a bug or asks for a feature ("/mdpt-issue the CSV export drops the header row"), or names one issue to start, finish or drop ("/mdpt-issue close csv-7f3q").',
      renderGuide("issue", schema),
    ),
    "mdpt-plan": skill(
      "mdpt-plan",
      "Plan and drive the next work with mdpt: check the roadmap, propose one to three issues to work on, propose an implementation plan for them and implement it once the owner approves, keeping the roadmap in order alongside. Use when the owner asks to plan the next issues or the roadmap.",
      renderGuide("plan-issues", schema),
    ),
  };
}

/** The skills of the project at `root`. */
export function projectSkills(root: string): Record<string, string> {
  return skills(schemaAt(root));
}

export const SKILL_DIRS = [".agents", ".claude"];

/** The path of a skill below the project root, for one client folder. */
export function skillPath(client: string, name: string): string {
  return path.posix.join(client, "skills", name, "SKILL.md");
}

/** Installed mdpt skills whose text differs from what `mdpt init` would write: the tool or the project's templates changed. */
export function outdatedSkills(root: string): string[] {
  return Object.entries(projectSkills(root)).flatMap(([name, content]) =>
    SKILL_DIRS.map((client) => skillPath(client, name)).filter((relative) => {
      const file = path.join(root, relative);
      if (!existsSync(file)) return false;
      const text = readFileSync(file, "utf8");
      return isManagedSkill(text) && lf(text) !== content;
    }),
  );
}

/** True for a skill file written by `mdpt init`, which init may refresh. */
export function isManagedSkill(text: string): boolean {
  return text.includes(MANAGED);
}
