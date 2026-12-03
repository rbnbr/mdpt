import { existsSync, readdirSync, readFileSync } from "node:fs";
import { commitLog, shortHead, tryGit, uncommitted } from "./git.ts";
import { commitsByItem, isWork, milestoneReport, milestones, milestonesOf, nextItems, openBlockers, progressWords, type MilestoneEntry } from "./graph.ts";
import { requirements } from "./actions.ts";
import { criteria as criteriaOf, getSection, sections } from "./body.ts";
import { acceptance, icon, isLive, summary } from "./items.ts";
import { formatValue, itemDeltas, loadMetrics, loadObservations, metricStats, sparkline } from "./metrics.ts";
import type { Project } from "./project.ts";
import { agentsStatus, outdatedSkills } from "./agents.ts";
import { formatState, newerFormatMessage } from "./migrations.ts";
import { outdatedViews } from "./views.ts";
import { commonsRoot, openCommons, rulesInForce, tryLocate } from "./registry.ts";
import { allSessions, currentSessionName, readBoard } from "./sessions.ts";
import { commitCache } from "./state.ts";
import { firstLine } from "./markdown.ts";
import { BUILTIN_SCHEMA, LIFECYCLES, type KindDef, type Lifecycle, type Schema, type SectionRule, type Verb } from "./schema.ts";
import { sectionFlag, sectionRank } from "./sections.ts";
import { triage } from "./triage.ts";
import { staleGenerated } from "./links.ts";
import { groupMetrics, TERMINAL, type Finding, type Item, type Metric, type Observation } from "./types.ts";
import { onOrAfter, stamp, timeOf } from "./time.ts";
import { ago, lf, now, shortTime, truncate, UserError } from "./util.ts";

function itemLine(project: Project, item: Item, options: { width?: number; showParent?: boolean } = {}): string {
  const parts = [`${item.id} ${icon(item.status, item.kind)} ${item.kind}`];
  if (item.priority && item.priority !== "medium") parts.push(`[${item.priority}]`);
  parts.push(truncate(item.title, options.width ?? 72));
  const p = progressWords(project, item);
  if (p) parts.push(p);
  const blockers = isLive(item) ? openBlockers(project, item) : [];
  if (blockers.length) parts.push(`⛔ ${blockers.map((b) => b.id).join(",")}`);
  if (options.showParent && item.parent) parts.push(`(in ${item.parent})`);
  if (item.legacy) parts.push(`#${item.legacy}`);
  return parts.join("  ");
}

export function renderFindings(findings: Finding[], limit = 40): string {
  if (!findings.length) return "No findings.";
  const mark = { error: "✖", warn: "!", info: "·" };
  // Collapse repeated informational findings (e.g. many old worktrees) into one line each.
  const infoCounts = new Map<string, Finding[]>();
  for (const f of findings) if (f.level === "info") infoCounts.set(f.code, [...(infoCounts.get(f.code) ?? []), f]);
  const collapsed: Finding[] = [];
  for (const f of findings) {
    const same = infoCounts.get(f.code);
    if (f.level !== "info" || !same || same.length <= 3) collapsed.push(f);
    else if (same[0] === f) collapsed.push({ ...f, item: undefined, message: `${same.length}× e.g. ${f.message} (--json for all)` });
  }
  findings = collapsed;
  const lines = findings
    .slice(0, limit)
    .map((f) => `${mark[f.level]} ${f.code.padEnd(18)} ${f.item && !f.message.startsWith(f.item) ? `${f.item} ` : ""}${f.message}`);
  if (findings.length > limit) lines.push(`… ${findings.length - limit} more (--json for all)`);
  return lines.join("\n");
}

function section(title: string, lines: string[], empty?: string): string[] {
  if (!lines.length) return empty ? [`${title}: ${empty}`] : [];
  return [`${title}:`, ...lines.map((l) => `  ${l}`)];
}

function headLabel(project: Project): string {
  if (!project.isGit) return "";
  const branch = tryGit(project.root, ["branch", "--show-current"])?.trim();
  return ` · ${shortHead(project.root) ?? "?"}${branch ? ` ${branch}` : " detached"}`;
}

/** The one screen an agent reads after a restart, a compaction or before choosing its next step. */
export function renderFocus(project: Project, explicitSession?: string): string {
  const items = project.items();
  const name = currentSessionName(project, explicitSession);
  const sessions = allSessions(project);
  const session = sessions.find((s) => s.name === name && !s.worktree);
  const out: string[] = [`${project.config.name} · ${name ? `session ${name}` : "no session"} · ${shortTime(now(), project.zone)}${headLabel(project)}`];
  out.push(`Mission: ${truncate(session?.mission ?? project.config.mission ?? "—", 300)}`);
  if (session?.next) out.push(`Next: ${truncate(session.next, 300)}`);
  if (!name) out.push('Start a session: mdpt session start NAME --mission "…"');

  const active = items.filter((i) => i.status === "active" && isWork(project, i));
  const mine = name ? active.filter((i) => i.session === name) : active;
  const activeLines: string[] = [];
  for (const item of mine.slice(0, 6)) {
    activeLines.push(`${itemLine(project, item)}  · ${ago(item.started ?? item.updated)}`);
    const goal = getSection(item.body, project.schema.of(item).lead) || summary(item);
    if (goal) activeLines.push(`   ${truncate(goal, 160)}`);
    for (const box of acceptance(item)
      .filter((b) => !b.done && !b.struck)
      .slice(0, 4))
      activeLines.push(`   ☐ ${truncate(box.text, 120)}`);
  }
  const limit = project.config.wip.perSession;
  out.push(...section(`Active (${mine.length}${limit ? `/${limit}` : ""})`, activeLines, "none — pick one with `mdpt next`"));
  if (limit && mine.length > limit) out.push("  ! Over the WIP limit: finish or pause before starting more.");

  if (session) {
    const open = session.queue.filter((q) => q.state === "open");
    out.push(
      ...section(
        `Queue (${open.length} open)`,
        open.slice(0, 8).map((q) => `q${q.n} ${q.time.slice(11)} ${q.kind}: ${truncate(q.text, 140)}`),
      ),
    );
  }
  const waiting = items.filter((i) => i.kind === "question" && i.status === "proposed");
  out.push(
    ...section(
      "Waiting on owner",
      waiting.slice(0, 5).map((i) => `${i.id} ? ${truncate(i.title, 100)}`),
    ),
  );
  const ideas = items.filter((i) => i.kind === "idea" && i.status === "new");
  if (ideas.length)
    out.push(
      `Ideas without disposition: ${ideas.length} (${ideas
        .slice(0, 4)
        .map((i) => i.id)
        .join(", ")})`,
    );
  const weekAgo = new Date(now().getTime() - 7 * 86_400_000);
  const rules = rulesInForce(project);
  const recent = rules.filter((r) => r.item.kind === "rule" && onOrAfter(r.item.updated, weekAgo, project.zone));
  out.push(
    ...section(
      "New rules (7d)",
      recent.slice(0, 5).map((r) => `${r.origin === project.config.key ? "" : `${r.origin}:`}${r.item.id} ${truncate(r.item.title, 110)}`),
    ),
  );
  const shared = rules.filter((r) => r.origin !== project.config.key).length;
  if (rules.length) out.push(`Rules in force: ${rules.length}${shared ? ` (${shared} from the commons)` : ""} → mdpt rules`);
  if (project.config.agents && commonsRoot(project) && agentsStatus(project.root) !== "current")
    out.push("! AGENTS.md does not list the current rules → mdpt init");
  if (project.config.skills && outdatedSkills(project.root).length) out.push("! The mdpt skills differ from the tool or the templates → mdpt init");
  const format = formatState(project);
  if (format === "older") out.push(`! work/ uses format ${project.config.format} → mdpt migrate, then commit`);
  else if (format === "newer") out.push(`! ${newerFormatMessage(project)}`);
  else if (outdatedViews(project).length || staleGenerated(project).length)
    out.push("! The generated views or Related sections in work/ are out of date (merge or hand edit) → mdpt views");
  const pending = project.isGit ? uncommitted(project.root, "work") : [];
  if (pending.length) out.push(`! ${pending.length} uncommitted file(s) in work/ → mdpt commit`);

  const others = sessions.filter((s) => s.name !== name && s.status === "active");
  out.push(
    ...section(
      "Other sessions",
      others.slice(0, 4).map((s) => {
        const theirs = active.filter((i) => i.session === s.name).map((i) => i.id);
        return `${s.name}${s.worktree ? ` [${s.worktree}]` : ""} · ${ago(s.updated)} · ${truncate(s.mission ?? "", 80)}${theirs.length ? ` · active ${theirs.join(",")}` : ""}`;
      }),
    ),
  );
  const posts = readBoard(project, 48 * 3_600_000).filter((p) => p.from !== name);
  out.push(
    ...section(
      "Board (48h)",
      posts.slice(-5).map((p) => `${shortTime(new Date(p.t), project.zone).slice(5)} ${p.from}${p.topic ? ` [${p.topic}]` : ""}: ${truncate(p.text, 140)}`),
    ),
  );

  const findings = triage(project).filter((f) => f.level !== "info");
  if (findings.length) {
    const counts = new Map<string, number>();
    for (const f of findings) counts.set(f.code, (counts.get(f.code) ?? 0) + 1);
    out.push(`Attention: ${[...counts].map(([code, n]) => `${n} ${code}`).join(", ")} → mdpt triage`);
  }
  return out.join("\n");
}

/** The kinds of a project with what each is for. */
export function renderKinds(schema: Schema): string {
  const out: string[] = ["Kinds (mdpt new KIND TITLE; mdpt template KIND shows the sections):"];
  for (const type of ["goal", "issue", "note"] as const) {
    out.push(`${type}:`);
    for (const def of schema.kinds.filter((k) => k.type === type))
      out.push(`  ${def.kind.padEnd(11)} ${def.purpose}  [${def.lifecycle.statuses.join(", ")}]${def.builtin ? "" : " (project kind)"}`);
  }
  return out.join("\n");
}

/** One kind: its sections in file order, when each is required, the flag that fills it and what belongs in it. */
/** The flag of `mdpt new` that fills a section. */
function flagText(s: SectionRule): string | undefined {
  if (s.generated) return undefined;
  if (s.criteria) return "--accept";
  if (s.key === "options") return "--option";
  if (s.key === "relevant-files") return "--ref PATH=REASON";
  const flag = sectionFlag(s.key);
  return flag ? `--${flag}` : undefined;
}

function repeatable(s: SectionRule): boolean {
  return !!s.criteria || s.key === "options" || s.key === "relevant-files";
}

export function renderTemplate(def: KindDef): string {
  const out = [
    `${def.kind} (${def.type}) — ${def.purpose}`,
    `Statuses: ${def.lifecycle.statuses.join(", ")} · commands: ${Object.keys(def.lifecycle.verbs).join(", ")}`,
  ];
  if (def.refsRequired) out.push("Refs: at least one existing file or directory at create (--ref PATH=REASON, repeatable).");
  if (def.lifecycle.name === "ongoing") out.push("Review interval: required at create (--review-every DAYS).");
  out.push("", "Sections:");
  for (const s of def.sections) {
    const when = s.generated
      ? "generated by mdpt"
      : s.required
        ? `required at ${s.required}`
        : s.whenRefs
          ? "required while the item has refs"
          : s.key === "log" || s.key === "reviews"
            ? "written by mdpt"
            : "optional";
    const flag = flagText(s);
    out.push(
      `  ${s.heading} — ${when}${flag ? ` · ${flag}${repeatable(s) && s.key !== "relevant-files" ? " (repeatable)" : ""}` : ""}`,
      `      ${s.description}`,
    );
  }
  out.push("", "A required section may hold only the reason why it has no more. Text can also come from --body or --body-file with ## headings.");
  return out.join("\n");
}

function criterionLine(box: { text: string; done: boolean; struck: boolean; reason?: string }, n: number): string {
  return box.struck ? `${n}. ✗ ${box.text} (struck: ${box.reason ?? "no reason"})` : `${n}. ${box.done ? "☑" : "☐"} ${box.text}`;
}

/** An item as an agent reads it: its sections in template order, its relations, and what the next status change still requires. */
export function renderShow(project: Project, item: Item, full = false): string {
  if (full) return readFileSync(`${project.root}/${item.file}`, "utf8");
  const out: string[] = [];
  const def = project.schema.of(item);
  const byId = project.byId();
  const chain = project.ancestors(item).map((a) => `${truncate(a.title, 40)} (${a.id})`);
  out.push(
    `${item.id} · ${item.kind} · ${icon(item.status, item.kind)} ${item.status}${item.priority ? ` · ${item.priority}` : ""}${item.legacy ? ` · #${item.legacy}` : ""}${item.tags.length ? ` · tags ${item.tags.join(", ")}` : ""}`,
  );
  out.push(`# ${item.title}`);
  if (chain.length) out.push(`In: ${chain.join(" › ")}`);
  const at = (value: string | undefined) => stamp(value, project.zone);
  const dates = [
    `created ${at(item.created)}`,
    item.started && `started ${at(item.started)}`,
    item.closed && `closed ${at(item.closed)}`,
    `updated ${at(item.updated)}`,
  ];
  out.push(dates.filter(Boolean).join(" · ") + (item.session ? ` · session ${item.session}` : ""));
  const needed = milestonesOf(project, item);
  if (needed.length) out.push(`Milestone: ${needed.map((m) => `${m.title} (${m.id})`).join(", ")}`);
  const parts = sections(item.body);
  const rank = (key: string) => {
    const index = def.sections.findIndex((s) => s.key === key);
    return index < 0 ? def.sections.length : index;
  };
  // A finished item leads with what came out of it.
  const ordered = [...parts].sort((a, b) => rank(a.key) - rank(b.key));
  const first = TERMINAL.has(item.status) ? ordered.filter((p) => ["outcome", "answer", "disposition"].includes(p.key)) : [];
  for (const part of [...first, ...ordered.filter((p) => !first.includes(p))]) {
    if (part.generated || !part.content) continue;
    const rule = def.sections.find((s) => s.key === part.key);
    if (rule?.criteria || part.key === "acceptance" || part.key === "exit-criteria") {
      out.push("", `## ${part.heading}`, ...criteriaOf(part.content).map((box, i) => criterionLine(box, i + 1)));
    } else if (part.key === "log" || part.key === "reviews") {
      const lines = part.content.split("\n").filter((l) => l.trim());
      out.push("", `## ${part.heading} (last ${Math.min(lines.length, 6)} of ${lines.length})`, ...lines.slice(-6));
    } else {
      out.push("", `## ${part.heading}`, part.content);
    }
  }
  const kids = project.children(item.id);
  const answered = kids.filter((k) => k.kind === "question" && k.status === "answered");
  if (answered.length)
    out.push("", "## Decisions", ...answered.map((q) => `${q.id} ${truncate(q.title, 70)}: ${truncate(firstLine(getSection(q.body, "answer")) ?? "", 160)}`));
  const waiting = kids.filter((k) => k.kind === "question" && k.status === "proposed");
  if (waiting.length) out.push("", `## Open questions (${waiting.length})`, ...waiting.map((q) => itemLine(project, q)));
  const work = kids.filter((k) => k.type !== "note");
  const knowledge = kids.filter((k) => k.type === "note" && k.kind !== "question");
  if (work.length) out.push("", `## Children (${work.filter((k) => !isLive(k)).length}/${work.length} resolved)`, ...work.map((k) => itemLine(project, k)));
  if (knowledge.length) out.push("", "## Notes, ideas and rules", ...knowledge.map((k) => itemLine(project, k)));
  const blockers = openBlockers(project, item);
  if (blockers.length) out.push("", "## Blocked on", ...blockers.map((b) => itemLine(project, b)));
  const relations: [string, string[]][] = [
    ["Depends on", item.depends],
    [
      "Needed by",
      project
        .items()
        .filter((i) => i.depends.includes(item.id))
        .map((i) => i.id),
    ],
    [
      "Related",
      [
        ...new Set([
          ...item.related,
          ...project
            .items()
            .filter((i) => i.related.includes(item.id))
            .map((i) => i.id),
        ]),
      ],
    ],
    ["Supersedes", item.supersedes],
    ["Successor", item.successor ? [item.successor] : []],
  ];
  const related = relations.flatMap(([label, ids]) =>
    ids.map((id) => {
      const local = byId.get(id);
      if (local) return `${label}: ${itemLine(project, local)}`;
      const found = id.includes(":") ? tryLocate(project, id) : undefined;
      return `${label}: ${id} ${found ? `${icon(found.item.status, found.item.kind)} ${found.item.title}` : "(not reachable from this project)"}`;
    }),
  );
  if (related.length) out.push("", "## Related", ...related);
  const metrics = loadMetrics(project);
  const deltas = itemDeltas(item, metrics, loadObservations(project));
  if (deltas.length) {
    out.push("", "## KPIs");
    for (const d of deltas) {
      const label = [d.metric.id, d.subject, d.case].filter(Boolean).join(" · ");
      const change = d.baseline ? `${formatValue(d.baseline.value, d.metric.unit)} → ` : "";
      out.push(`${label}: ${change}${formatValue(d.latest.value, d.metric.unit)}${d.improved === undefined ? "" : d.improved ? " ✔ better" : " ✖ not better"}`);
    }
  }
  const linked = commitsByItem(project).get(item.id);
  if (linked?.mentions.length) {
    out.push(
      "",
      `## Commits (${linked.mentions.length})`,
      ...linked.mentions.slice(0, 6).map((c) => `${c.hash.slice(0, 8)} ${c.date.slice(0, 10)} ${truncate(c.subject, 90)}`),
    );
    if (linked.files.length) out.push(`Files: ${linked.files.slice(0, 12).join(", ")}${linked.files.length > 12 ? ", …" : ""}`);
  }
  if (item.source) out.push("", `Imported from ${item.source} (full text in Git history: mdpt show ${item.id} --original)`);
  for (const { verb, missing } of requirements(project, item)) out.push("", `Before ${verb}: ${missing.join("; ")}`);
  out.push("", `File: ${item.file} (mdpt show ${item.id} --full; mdpt template ${item.kind} for the sections)`);
  return out.join("\n");
}

export function renderList(project: Project, items: Item[]): string {
  if (!items.length) return "No matching items.";
  const groups = new Map<string, Item[]>();
  for (const item of items) groups.set(item.kind, [...(groups.get(item.kind) ?? []), item]);
  const out: string[] = [];
  for (const [type, members] of groups) {
    out.push(`${type} (${members.length})`);
    for (const item of members) out.push(`  ${itemLine(project, item, { showParent: true })}`);
  }
  return out.join("\n");
}

/** Goal → issue hierarchy with status, progress and blockers; resolved branches are folded. */
export function renderTree(project: Project, rootId?: string, all = false): string {
  const items = project.items().filter((i) => i.type !== "note");
  const byParent = new Map<string, Item[]>();
  for (const item of items) {
    const key = item.parent && items.some((i) => i.id === item.parent) ? item.parent : "";
    byParent.set(key, [...(byParent.get(key) ?? []), item]);
  }
  const out: string[] = [];
  const walk = (parent: string, depth: number) => {
    const kids = (byParent.get(parent) ?? []).sort((a, b) => Number(TERMINAL.has(a.status)) - Number(TERMINAL.has(b.status)));
    const hidden = all ? 0 : kids.filter((k) => TERMINAL.has(k.status)).length;
    for (const kid of kids) {
      if (!all && TERMINAL.has(kid.status)) continue;
      out.push(`${"  ".repeat(depth)}${itemLine(project, kid)}`);
      walk(kid.id, depth + 1);
    }
    if (hidden) out.push(`${"  ".repeat(depth)}… ${hidden} resolved`);
  };
  if (rootId) {
    const root = project.resolve(rootId);
    out.push(itemLine(project, root));
    walk(root.id, 1);
  } else {
    walk("", 0);
  }
  return out.join("\n") || "No goals or issues yet.";
}

function code(names: string[]): string {
  return names.map((n) => `\`${n}\``).join(", ");
}

/** A table of kinds: what each is used for and its statuses. */
function kindsTable(kinds: KindDef[]): string {
  const rows = kinds.map((k) => `| \`${k.kind}\` | ${k.type} | ${k.purpose} | ${k.lifecycle.statuses.join(", ")} |`);
  return ["| Kind | Type | Used for | Statuses (initial first) |", "| --- | --- | --- | --- |", ...rows].join("\n");
}

function kindsList(kinds: KindDef[]): string {
  return kinds.map((k) => `- \`${k.kind}\`: ${k.purpose}`).join("\n");
}

function whenText(s: SectionRule): string {
  if (s.generated) return "generated";
  if (s.required) return s.required;
  if (s.whenRefs) return "with refs";
  return ["log", "reviews", "answer", "disposition"].includes(s.key) ? "by mdpt" : "optional";
}

/**
 * One line per section of the given kinds, in file order: its flag of `mdpt new`, when each kind needs it
 * and what belongs in it. A requirement that holds for every kind is written without their names.
 */
function sectionLines(kinds: KindDef[]): string {
  const keys: string[] = [];
  for (const kind of kinds) for (const s of kind.sections) if (!keys.includes(s.key)) keys.push(s.key);
  keys.sort((a, b) => sectionRank(a) - sectionRank(b));
  const lines = keys.map((key) => {
    const having = kinds.filter((k) => k.sections.some((s) => s.key === key));
    const first = having[0]!.sections.find((s) => s.key === key)!;
    const when = new Map<string, string[]>();
    for (const kind of having) {
      const text = whenText(kind.sections.find((s) => s.key === key)!);
      when.set(text, [...(when.get(text) ?? []), kind.kind]);
    }
    const rule = [...when]
      .map(([text, names]) => {
        const others = kinds.filter((k) => !names.includes(k.kind)).map((k) => k.kind);
        if (!others.length) return text;
        return `${names.length > 4 && others.length <= 2 ? `all but ${others.join(", ")}` : names.join(", ")}: ${text}`;
      })
      .join("; ");
    const flag = flagText(first);
    return `- **${first.heading}** (${flag ? `\`${flag}\`${repeatable(first) ? ", repeatable" : ""}; ` : ""}${rule}): ${first.description}`;
  });
  const refs = kinds.filter((k) => k.refsRequired).map((k) => k.kind);
  const reviewed = kinds.filter((k) => k.lifecycle.name === "ongoing").map((k) => k.kind);
  const notes = [
    "`create`, `start` and `close` name the command from which a section must be filled; a required section may hold only the reason why it has no more. `with refs`: required while the item has refs.",
    ...(refs.length ? [`At least one ref at create: ${code(refs)}.`] : []),
    ...(reviewed.length ? [`A review interval at create (\`--review-every DAYS\`): ${code(reviewed)}.`] : []),
  ];
  return [...lines, "", notes.join(" ")].join("\n");
}

const VERBS: Verb[] = ["start", "pause", "close", "drop", "reopen"];

/** What the five status commands do to the kinds of each lifecycle. */
function verbsTable(schema: Schema): string {
  const lifecycles = Object.values(LIFECYCLES)
    .map((lifecycle) => ({ lifecycle, kinds: schema.kinds.filter((k) => k.lifecycle === lifecycle).map((k) => k.kind) }))
    .filter((group) => group.kinds.length);
  const cell = (lifecycle: Lifecycle, verb: Verb): string => {
    const to = lifecycle.verbs[verb];
    if (to === undefined) return "–";
    if (typeof to !== "string") return `${to.join(" or ")} (\`--as\`)`;
    return lifecycle.name === "question" && verb === "close" ? `${to} (\`mdpt decide\`)` : to;
  };
  return [
    `| Command | ${lifecycles.map((g) => code(g.kinds)).join(" | ")} |`,
    `| --- | ${lifecycles.map(() => "---").join(" | ")} |`,
    ...VERBS.map((verb) => `| \`${verb}\` | ${lifecycles.map((g) => cell(g.lifecycle, verb)).join(" | ")} |`),
  ].join("\n");
}

/** Text the guides take from the schema, so kinds, sections and statuses cannot drift from the code. */
const GENERATED: Record<string, (schema: Schema) => string> = {
  kinds: (schema) => kindsTable(schema.kinds),
  sections: (schema) => sectionLines(schema.kinds),
  verbs: verbsTable,
  "issue-kinds": (schema) => kindsList(schema.kinds.filter((k) => k.type === "issue")),
  "issue-sections": (schema) => sectionLines(schema.kinds.filter((k) => k.type === "issue")),
};

const GUIDES = new URL("../../guides/", import.meta.url);

export function guideTopics(): string[] {
  return readdirSync(GUIDES)
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.slice(0, -3))
    .sort();
}

/**
 * A guide with its `<!-- work:generate NAME -->` lines replaced by text built from the schema: the
 * project's kinds inside a project, the built-in ones outside.
 */
export function renderGuide(topic = "index", schema: Schema = BUILTIN_SCHEMA): string {
  const file = new URL(`${topic}.md`, GUIDES);
  if (!/^[a-z-]+$/.test(topic) || !existsSync(file)) throw new UserError(`No guide "${topic}". Topics: ${guideTopics().join(", ")}.`);
  return lf(readFileSync(file, "utf8"))
    .replace(/^<!-- work:generate ([a-z-]+) -->$/gm, (_line, name: string) => {
      const generate = GENERATED[name];
      if (!generate) throw new Error(`guides/${topic}.md: unknown placeholder work:generate ${name}`);
      return generate(schema);
    })
    .trim();
}

function relevant(project: Project, item: Item, type: "rule" | "note"): Item[] {
  const chain = new Set([item.id, ...project.ancestors(item).map((a) => a.id), ...item.related]);
  const tags = new Set(item.tags);
  return project
    .items()
    .filter((i) => i.kind === type && !TERMINAL.has(i.status))
    .filter((i) => chain.has(i.parent ?? "") || i.related.some((r) => chain.has(r)) || item.related.includes(i.id) || i.tags.some((t) => tags.has(t)))
    .slice(0, 8);
}

/** A self-contained prompt for a subagent working on one item. */
export function renderBrief(project: Project, item: Item): string {
  const out: string[] = [`# Brief ${item.id}: ${item.title}`];
  const chain = project.ancestors(item);
  out.push(`${item.kind} · ${item.status}${item.priority ? ` · ${item.priority}` : ""} · project ${project.config.name}`);
  if (chain.length) out.push(`Part of: ${chain.map((a) => `${a.title} (${a.id})`).join(" › ")}`);
  const def = project.schema.of(item);
  // The brief carries every typed section, so the subagent needs nothing but this text.
  for (const part of sections(item.body)) {
    if (part.generated || !part.content || part.key === "outcome") continue;
    if (part.key === "log" || part.key === "reviews") out.push("", "## Recent log", ...part.content.split("\n").filter(Boolean).slice(-5));
    else if (def.sections.find((s) => s.key === part.key)?.criteria)
      out.push(
        "",
        `## ${part.heading}`,
        ...criteriaOf(part.content).map((b) => (b.struck ? `- (struck: ${b.reason ?? ""}) ${b.text}` : `- [${b.done ? "x" : " "}] ${b.text}`)),
      );
    else out.push("", `## ${part.heading}`, truncateBlock(part.content, 3000));
  }
  const answered = project.children(item.id).filter((k) => k.kind === "question" && k.status === "answered");
  if (answered.length) out.push("", "## Decisions", ...answered.map((q) => `- ${q.title}: ${truncate(firstLine(getSection(q.body, "answer")) ?? "", 200)}`));
  const decisions = relevant(project, item, "rule");
  if (decisions.length)
    out.push(
      "",
      "## Rules of this project that apply",
      ...decisions.map((d) => `- ${d.id} ${d.title}: ${truncate(getSection(d.body, ["rule", "decision"]) ?? "", 200)}`),
    );
  const notes = relevant(project, item, "note");
  const commons = openCommons(project);
  const tags = new Set([...item.tags, item.kind]);
  const shared = commons
    ? commons.items().filter((n) => n.kind === "note" && n.status === "current" && !n.tags.includes("preference") && n.tags.some((t) => tags.has(t)))
    : [];
  const knowledge = [
    ...notes.map((n) => `- ${n.id} ${n.tags.length ? `[${n.tags.join(", ")}] ` : ""}${n.title}: ${truncate(summary(n) ?? "", 160)}`),
    ...shared.slice(0, 5).map((n) => `- ${commons!.config.key}:${n.id} [${n.tags.join(", ") || "note"}] ${n.title}: ${truncate(summary(n) ?? "", 160)}`),
  ];
  if (knowledge.length) out.push("", "## Knowledge", ...knowledge);
  const metrics = loadMetrics(project);
  const scoped = metrics.filter((m) => item.metrics.includes(m.id) || (m.scope && [item.id, ...chain.map((a) => a.id)].includes(m.scope)));
  if (scoped.length) {
    const observations = loadObservations(project);
    out.push("", "## KPI baselines");
    for (const metric of scoped) {
      const stats = metricStats(metric, observations);
      out.push(
        `- ${metric.id} (${metric.better} is better${metric.target !== undefined ? `, target ${formatValue(metric.target, metric.unit)}` : ""}): latest ${formatValue(stats.latest?.value, metric.unit)}${stats.latest?.subject ? ` [${stats.latest.subject}]` : ""}, best ${formatValue(stats.best?.value, metric.unit)}${stats.best?.subject ? ` [${stats.best.subject}]` : ""}`,
      );
    }
  }
  const shown = new Set(decisions.map((d) => d.id));
  const rules = rulesInForce(project).filter((r) => !shown.has(r.item.id) && (r.origin !== project.config.key || r.item.kind === "rule"));
  if (rules.length) {
    out.push("", "## Rules in force (owner-wide and project rules; `mdpt rules` for details)");
    for (const r of rules.slice(0, 20)) out.push(`- ${truncate(r.item.title, 140)}`);
  }
  const linked = commitsByItem(project).get(item.id);
  const refs = [...item.refs, ...(linked?.files.slice(0, 10) ?? [])];
  if (refs.length) out.push("", "## Where to look", ...refs.map((r) => `- ${r}`));
  out.push(
    "",
    renderGuide("subagent", project.schema)
      .replace(/^# .*\n/, "## Working rules\n")
      .trim(),
  );
  return out.join("\n");
}

function truncateBlock(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}\n… (truncated; mdpt show ITEM --full)`;
}

/** True for a metric in `group` (case-insensitive); "ungrouped" or "none" selects those without one. */
export function inGroup(metric: Metric, group: string | undefined): boolean {
  if (group === undefined) return true;
  return ["ungrouped", "none", ""].includes(group.toLowerCase()) ? !metric.group : metric.group?.toLowerCase() === group.toLowerCase();
}

export function renderKpis(project: Project, metricId?: string, subject?: string, group?: string): string {
  const all = loadMetrics(project);
  const metrics = all.filter((m) => (!metricId || m.id === metricId) && inGroup(m, group));
  if (!metrics.length) {
    if (metricId) return `No metric ${metricId}${group === undefined ? "" : ` in group ${group}`}.`;
    if (group !== undefined && all.length)
      return `No metrics in group ${group}; groups: ${groupMetrics(all)
        .map(([g]) => g || "ungrouped")
        .join(", ")}.`;
    return "No metrics yet. Define one with `mdpt kpi define`.";
  }
  const observations = loadObservations(project);
  const grouped = groupMetrics(metrics);
  const out: string[] = [];
  for (const [name, members] of grouped) {
    if (grouped.length > 1 || name) out.push(`${out.length ? "\n" : ""}${name || "ungrouped"}:`);
    for (const metric of members.sort((a, b) => Number(Boolean(b.headline)) - Number(Boolean(a.headline)))) {
      const stats = metricStats(metric, observations, { subject });
      const target = metric.target !== undefined ? ` · target ${formatValue(metric.target, metric.unit)}` : "";
      out.push(
        `${metric.headline ? "★ " : ""}${metric.id} — ${metric.name} (${metric.better === "none" ? "diagnostic" : `${metric.better} is better`}${target})`,
        `  latest ${formatValue(stats.latest?.value, metric.unit)}${stats.latest?.subject ? ` [${stats.latest.subject}]` : ""} ${stats.latest ? ago(stats.latest.t) : ""} · best ${formatValue(stats.best?.value, metric.unit)}${stats.best?.subject ? ` [${stats.best.subject}]` : ""} · ${stats.count} obs ${sparkline(stats.values)}`,
      );
    }
  }
  return out.join("\n");
}

export function renderCompare(project: Project, metricId: string, by: "subject" | "case" = "subject"): string {
  const metric = loadMetrics(project).find((m) => m.id === metricId);
  if (!metric) return `No metric ${metricId}.`;
  const rows = loadObservations(project).filter((o) => o.metric === metricId && typeof o.value === "number");
  const latest = new Map<string, Observation>();
  for (const o of rows) latest.set(`${o.subject ?? "—"}\u0000${o.case ?? "—"}`, o);
  const subjects = [...new Set([...latest.keys()].map((k) => k.split("\u0000")[0]!))];
  const cases = [...new Set([...latest.keys()].map((k) => k.split("\u0000")[1]!))];
  const [rowKeys, colKeys] = by === "subject" ? [subjects, cases] : [cases, subjects];
  const cell = (r: string, c: string) => {
    const key = by === "subject" ? `${r}\u0000${c}` : `${c}\u0000${r}`;
    return formatValue(latest.get(key)?.value);
  };
  const width = Math.max(8, ...rowKeys.map((r) => r.length));
  const out = [
    `${metric.id}${metric.unit ? ` (${metric.unit})` : ""}, latest per ${by} × ${by === "subject" ? "case" : "subject"}; ${metric.better} is better`,
  ];
  out.push(`${"".padEnd(width)}  ${colKeys.map((c) => c.padStart(10)).join(" ")}`);
  for (const r of rowKeys) out.push(`${r.padEnd(width)}  ${colKeys.map((c) => cell(r, c).padStart(10)).join(" ")}`);
  return out.join("\n");
}

/** Project overview in at most about two screens: for the owner and for "where were we?". */
export function renderOverview(project: Project): string {
  const items = project.items();
  const metrics = loadMetrics(project);
  const observations = loadObservations(project);
  const out: string[] = [`# ${project.config.name}${headLabel(project)}`];
  if (project.config.mission) out.push(project.config.mission);
  const headline = metrics.filter((m) => m.headline);
  if (headline.length) {
    out.push("", "KPIs:");
    const grouped = groupMetrics(headline);
    const indent = grouped.length > 1 || grouped[0]![0] ? "    " : "  ";
    for (const [name, members] of grouped) {
      if (indent.length > 2) out.push(`  ${name || "ungrouped"}:`);
      for (const metric of members) {
        const stats = metricStats(metric, observations);
        out.push(
          `${indent}★ ${metric.name}: best ${formatValue(stats.best?.value ?? stats.latest?.value, metric.unit)}${stats.best?.subject ? ` [${stats.best.subject}]` : ""}${metric.target !== undefined ? ` (target ${formatValue(metric.target, metric.unit)})` : ""} ${sparkline(stats.values)}`,
        );
      }
    }
  }
  const work = items.filter((i) => isWork(project, i));
  const count = (status: string) => work.filter((i) => i.status === status).length;
  out.push(
    "",
    `Work: ${count("active")} active · ${count("open")} open · ${count("paused")} paused · ${work.filter((i) => isLive(i) && openBlockers(project, i).length).length} blocked · ${count("done")} done`,
  );
  const directions = items.filter((i) => i.kind === "direction" && i.status === "active");
  out.push(
    ...section(
      "Directions",
      directions.map((d) => `${d.id} ${truncate(d.title, 90)} · reviewed ${d.reviewed ? stamp(d.reviewed, project.zone) : "never"}`),
    ),
  );
  const goals = items.filter((i) => i.kind === "goal" && isLive(i));
  out.push(
    ...section(
      "Goals",
      goals.slice(0, 10).map((g) => itemLine(project, g)),
    ),
  );
  out.push(
    ...section(
      "Now",
      work.filter((i) => i.status === "active").map((i) => `${itemLine(project, i)}${i.session ? ` · ${i.session}` : ""}`),
    ),
  );
  const waiting = items.filter((i) => i.kind === "question" && i.status === "proposed");
  out.push(
    ...section(
      "Waiting on you",
      waiting.map((i) => `${i.id} ? ${i.title}`),
    ),
  );
  const cutoff = new Date(now().getTime() - 14 * 86_400_000);
  const recent = work.filter((i) => onOrAfter(i.closed, cutoff, project.zone)).sort((a, b) => timeOf(b.closed) - timeOf(a.closed));
  out.push(
    ...section(
      "Completed (14d)",
      recent.slice(0, 12).map((i) => `${stamp(i.closed, project.zone)} ${i.id} ${truncate(i.title, 60)} — ${truncate(summary(i) ?? "", 100)}`),
    ),
  );
  const findings = triage(project).filter((f) => f.level === "warn");
  if (findings.length) out.push("", `Attention: ${findings.length} item(s) need review → mdpt triage`);
  return out.join("\n");
}

/** What changed since a point in time: for recovery after restarts and for the owner. */
export function renderRecap(project: Project, sinceMs: number): string {
  const since = new Date(now().getTime() - sinceMs);
  const items = project.items();
  const out: string[] = [`Recap since ${shortTime(since, project.zone)}`];
  const after = (value: string | undefined) => onOrAfter(value, since, project.zone);
  const created = items.filter((i) => after(i.created));
  const closed = items.filter((i) => after(i.closed));
  const touched = items.filter((i) => after(i.updated) && !created.includes(i) && !closed.includes(i));
  out.push(
    ...section(
      "Closed",
      closed.map((i) => `${i.id} ${icon(i.status, i.kind)} ${truncate(i.title, 60)} — ${truncate(summary(i) ?? "", 110)}`),
    ),
  );
  out.push(
    ...section(
      "New",
      created.map((i) => itemLine(project, i)),
    ),
  );
  out.push(
    ...section(
      "Updated",
      touched.slice(0, 15).map((i) => itemLine(project, i)),
    ),
  );
  const observations = loadObservations(project).filter((o) => new Date(o.t) >= since);
  if (observations.length) {
    const metrics = loadMetrics(project);
    const latest = new Map<string, Observation>();
    for (const o of observations) latest.set(`${o.metric}/${o.subject ?? ""}`, o);
    out.push(`KPI observations: ${observations.length}`);
    for (const o of [...latest.values()].slice(0, 10)) {
      const metric = metrics.find((m) => m.id === o.metric);
      out.push(`  ${o.metric}${o.subject ? ` [${o.subject}]` : ""}: ${formatValue(o.value, metric?.unit)}${o.item ? ` (${o.item})` : ""}`);
    }
  }
  if (project.isGit) {
    const commits = commitLog(project.root, 400, commitCache(project.root)).filter((c) => new Date(c.date) >= since);
    out.push(
      ...section(
        `Commits (${commits.length})`,
        commits.slice(0, 10).map((c) => `${c.hash.slice(0, 8)} ${truncate(c.subject, 100)}`),
      ),
    );
  }
  for (const session of allSessions(project)) {
    const handled = session.queue.filter((q) => q.time >= shortTime(since, project.zone));
    if (handled.length)
      out.push(
        ...section(
          `Queue of ${session.name}`,
          handled.map((q) => `q${q.n} ${q.state} ${q.kind}: ${truncate(q.text, 90)}${q.note ? ` → ${truncate(q.note, 60)}` : ""}`),
        ),
      );
  }
  return out.length > 1 ? out.join("\n") : `${out[0]}\nNothing recorded.`;
}

/** What a milestone depends on: its goals with their criteria met and every open criterion, then its issues. */
export function renderMilestone(project: Project, milestone: Item, all = false): string {
  const report = milestoneReport(project, milestone, all);
  const { goals, issues } = report;
  const c = report.criteria;
  const head = [`${goals.length} goal${goals.length === 1 ? "" : "s"}`, `${issues.length} issue${issues.length === 1 ? "" : "s"}`];
  if (c.total) head.push(`${c.met}/${c.total} goal criteria met`);
  const out = [`Depends on${all ? "" : " (open)"}: ${head.join(" · ")}`];
  const openLines = (entries: MilestoneEntry[]) => entries.flatMap((e) => e.open.map((o) => `${e.item.id} ${o.n}. ☐ ${truncate(o.text, 160)}`));
  out.push(
    ...section(
      "Goals",
      goals.map((e) => itemLine(project, e.item)),
    ),
  );
  out.push(...section("Open criteria", openLines(goals)));
  out.push(
    ...section(
      "Issues",
      issues.map((e) => itemLine(project, e.item)),
    ),
  );
  return out.join("\n");
}

/** Every milestone in release order with its open and done work and its goals' criteria met. */
export function renderMilestones(project: Project): string {
  const all = milestones(project);
  if (!all.length) return 'No milestones (create one with mdpt new milestone "…" and add what it needs: mdpt set MILESTONE depends+=ID).';
  const byId = project.byId();
  return all
    .map((m) => {
      const of = m.depends.flatMap((id) => byId.get(id) ?? []).filter((i) => i.kind !== "milestone");
      const c = milestoneReport(project, m, true).criteria;
      const parts = [`${of.filter(isLive).length} open`, `${of.filter((i) => i.status === "done").length} done`];
      if (c.total) parts.push(`${c.met}/${c.total} goal criteria met`);
      return `${m.id} ${icon(m.status, m.kind)} ${truncate(m.title, 40).padEnd(12)} ${parts.join(" · ")}`;
    })
    .join("\n");
}

export function renderNext(project: Project, limit = 5): string {
  const items = nextItems(project, limit);
  return items.length ? items.map((i) => itemLine(project, i, { showParent: true })).join("\n") : "No unblocked open issues.";
}

/** All rules in force for this project: owner-wide ones from the commons first, then the project's. */
export function renderRules(project: Project): string {
  const rules = rulesInForce(project);
  if (!rules.length) return "No rules recorded. Record one with `mdpt new rule`.";
  const commons = openCommons(project);
  const out: string[] = [];
  let origin = "";
  for (const { origin: from, item } of rules) {
    if (from !== origin) {
      origin = from;
      out.push(from === project.config.key ? `${project.config.name} (this project):` : `Commons (${commons?.root ?? from}):`);
    }
    const text = getSection(item.body, ["rule", "decision", "note"]) ?? summary(item) ?? "";
    const detail = text && !text.startsWith(item.title) ? ` — ${truncate(text, 150)}` : "";
    out.push(`  ${from === project.config.key ? "" : `${from}:`}${item.id} ${item.kind === "rule" ? "◆" : "♥"} ${item.title}${detail}`);
  }
  out.push("", 'Override a commons rule for this project with `mdpt new rule "…" --rule "…" --why "…" --supersedes commons:ID`.');
  return out.join("\n");
}
