import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import * as actions from "../core/actions.ts";
import { check } from "../core/check.ts";
import { checksTrusted, selectChecks, trustChecks } from "../core/checks.ts";
import { commitWork } from "../core/commit.ts";
import { FORMAT } from "../core/config.ts";
import { shortHead, tryGit } from "../core/git.ts";
import { milestoneReport, type MilestoneEntry } from "../core/graph.ts";
import { help } from "../core/help.ts";
import { isLive } from "../core/items.ts";
import { appendObservation, defineMetric, loadMetrics, pick } from "../core/metrics.ts";
import { migrate, TOOL_BUILD, TOOL_ROOT, TOOL_VERSION } from "../core/migrations.ts";
import type { Project } from "../core/project.ts";
import { locate, openCommons } from "../core/registry.ts";
import * as render from "../core/render.ts";
import type { Schema } from "../core/schema.ts";
import { search, searchAll } from "../core/search.ts";
import { sectionFlag } from "../core/sections.ts";
import * as sessions from "../core/sessions.ts";
import { init } from "../core/setup.ts";
import { snapshot } from "../core/snapshot.ts";
import { scriptInventory } from "../core/tools.ts";
import { triage } from "../core/triage.ts";
import type { Item, ItemType, Metric } from "../core/types.ts";
import { ago, lf, list, parseDuration, shortTime, truncate, UserError } from "../core/util.ts";
import type { BodyValues, CommandKey, ItemValues, SpecByKey, Values } from "./commands.ts";

/** What a command that runs without a project gets. */
interface BareContext<V> {
  values: V;
  /** The positional arguments after the command and its subcommand. */
  args: string[];
  /** The word that chose the entry, if one did (`next` for `session mission|next`). */
  sub?: string;
  /** The kinds of the project the command runs in, else the built-in ones. */
  known: Schema;
}

interface Context<V> extends BareContext<V> {
  project: Project;
  schema: Schema;
  session?: string;
}

type Result = number | void | Promise<number>;
type Handler<E> = E extends { project: "none" }
  ? (ctx: BareContext<Values<E extends { flags: infer F } ? F : never>>) => Result
  : (ctx: Context<Values<E extends { flags: infer F } ? F : never>>) => Result;

export type AnyHandler = (ctx: Context<Record<string, unknown>>) => Result;

/** A closed pipe (`mdpt list | head`) ends the output quietly instead of crashing. */
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

function print(text: string): void {
  process.stdout.write(`${text}\n`);
}

function json(value: unknown): void {
  print(JSON.stringify(value, null, 2));
}

function need(value: string | undefined, message: string): string {
  if (!value?.trim()) throw new UserError(message);
  return value;
}

function numbers(args: string[]): number[] {
  const parsed = args.map((a) => Number(a.replace(/^q/, "")));
  if (!parsed.length || parsed.some((n) => !Number.isInteger(n))) throw new UserError("Give one or more numbers.");
  return parsed;
}

/** All values of a repeatable flag, each split at commas. */
function listFlag(values: string[] | undefined): string[] {
  return list(values?.join(","));
}

/** The file an item was imported from, as it was at the import (`source: path@commit`). */
function originalText(project: Project, item: Item): string {
  const match = /^(.+)@([0-9a-f]{6,40})$/.exec(item.source ?? "");
  if (!match) throw new UserError(`${item.id} was not imported from a tracker in Git (source: ${item.source ?? "none"}).`);
  const text = tryGit(project.root, ["show", `${match[2]}:${match[1]}`]);
  if (text === undefined) throw new UserError(`${match[1]} at ${match[2]} is not in this repository's history.`);
  return text.trimEnd();
}

function bodyOption(values: BodyValues): string | undefined {
  const file = values["body-file"];
  if (file === "-") return lf(readFileSync(0, "utf8"));
  if (file) {
    if (!existsSync(file)) throw new UserError(`No such file ${file} (use --body-file - to read standard input).`);
    return lf(readFileSync(file, "utf8"));
  }
  return values.body === undefined ? undefined : lf(values.body);
}

function parseRef(value: string): actions.NewRef {
  const at = value.indexOf("=");
  return at < 0 ? { path: value.trim(), reason: "" } : { path: value.slice(0, at).trim(), reason: value.slice(at + 1).trim() };
}

function itemOptions(schema: Schema, kind: string, values: ItemValues, sections: Record<string, string | undefined> = {}): actions.NewItemOptions {
  const def = schema.find(kind) ?? schema.of({ type: kind as ItemType });
  const dynamic = values as Record<string, unknown>;
  const fromFlags: Record<string, string | undefined> = {};
  for (const section of def.sections) {
    const flag = section.generated ? undefined : sectionFlag(section.key);
    const value = flag ? dynamic[flag] : undefined;
    if (typeof value === "string") fromFlags[section.key] = value;
  }
  // A section flag of another kind reaches newItem, which refuses it and names the kind's sections.
  const own = new Set(Object.keys(fromFlags));
  for (const section of schema.kinds.flatMap((k) => k.sections)) {
    const flag =
      section.generated || own.has(section.key) || def.sections.some((s) => sectionFlag(s.key) === sectionFlag(section.key))
        ? undefined
        : sectionFlag(section.key);
    if (flag && typeof dynamic[flag] === "string") fromFlags[section.key] = dynamic[flag] as string;
  }
  return {
    sections: { ...fromFlags, ...sections },
    accept: values.accept,
    options: values.option,
    refs: (values.ref ?? []).map(parseRef),
    parent: values.parent,
    depends: listFlag(values.depends),
    related: listFlag(values.related),
    priority: values.priority,
    tags: listFlag(values.tags),
    metrics: listFlag(values.metrics),
    body: bodyOption(values),
    reviewEvery: values["review-every"],
    start: values.start,
    session: values.session,
    source: values.source,
    supersedes: list(values.supersedes),
    word: values.word,
  };
}

/** Functions a handler hands its values to; they read the flags it does not read itself (checked by a test). */
export const READERS: Record<string, (...args: never[]) => unknown> = { itemOptions, bodyOption };

/** The handler of each entry of the command table, typed by its flags. */
export const HANDLERS: { [K in CommandKey]: Handler<SpecByKey[K]> } = {
  focus: ({ project, session }) => print(render.renderFocus(project, session)),
  overview: ({ project, values }) => print(values.since ? render.renderRecap(project, parseDuration(values.since)) : render.renderOverview(project)),
  next: ({ project, values }) => print(render.renderNext(project, values.limit ?? 5)),

  "session start": ({ project, values, args }) => {
    const s = sessions.startSession(project, need(args[0], "session start NAME"), values.mission);
    print(`Session ${s.name} active (${s.file}). It is this checkout's default session.`);
    if (!s.mission) print('Set its mission: mdpt session mission "…"');
  },
  "session mission": ({ project, session, args, sub }) => {
    const field = sub === "next" ? "next" : "mission";
    const s = sessions.changeSession(project, session, (x) => (x[field] = need(args.join(" "), `session ${field} TEXT`)));
    print(`${s.name}: ${field} updated.`);
  },
  "session note": ({ project, session, args }) => {
    sessions.changeSession(project, session, (x) => x.notes.push(`${shortTime(undefined, project.zone)} ${need(args.join(" "), "session note TEXT")}`));
    print("Noted.");
  },
  "session end": ({ project, session }) => {
    const s = sessions.changeSession(project, session, (x) => (x.status = "ended"));
    print(`Session ${s.name} ended.`);
  },
  "session list": ({ project, values }) => {
    const all = sessions.allSessions(project);
    if (values.json) return json(all);
    const active = project.items().filter((i) => i.status === "active");
    const line = (s: (typeof all)[number]) => {
      const mine = active.filter((i) => i.session === s.name).map((i) => i.id);
      return `${s.status === "active" ? "▶" : "✖"} ${s.name}${s.worktree ? ` [${s.worktree}]` : ""} · ${ago(s.updated)} · ${s.queue.filter((q) => q.state === "open").length} queued${mine.length ? ` · active ${mine.join(",")}` : ""}\n    ${truncate(s.mission ?? "(no mission)", 140)}`;
    };
    print(all.map(line).join("\n") || "No sessions.");
  },
  session: ({ project, session, values }) => {
    const s = sessions.requireSession(project, session);
    if (values.json) json(s);
    else print(readFileSync(`${project.root}/${s.file}`, "utf8"));
  },
  inbox: ({ project, session, values }) => {
    const s = sessions.requireSession(project, session);
    const entries = values.all ? s.queue : s.queue.filter((q) => q.state === "open");
    if (values.json) return json(entries);
    print(
      entries
        .map((q) => `q${q.n} ${q.state === "open" ? "☐" : q.state === "done" ? "☑" : "✖"} ${q.time} ${q.kind}: ${q.text}${q.note ? ` → ${q.note}` : ""}`)
        .join("\n") || "Queue is empty.",
    );
  },
  "inbox add": ({ project, session, values, args }) => {
    const kind = values.kind ?? "task";
    const text = need(args.join(" "), "inbox add TEXT");
    const entry = sessions.addToQueue(project, session, kind, text);
    if (kind !== "idea") return print(`q${entry.n} queued (${kind}). Finish the current step, then handle it.`);
    const idea = actions.newItem(project, "idea", values.title ?? truncate(text, 80), {
      sections: { idea: text, investigation: values.investigation ?? "Captured from the owner's message while other work was running; not investigated yet." },
      source: "owner",
      word: values.word,
    });
    sessions.resolveQueue(project, session, [entry.n], "done", `idea ${idea.id}`);
    print(`q${entry.n} captured as idea ${idea.id} (non-binding; give it a disposition later).`);
  },
  "inbox done": ({ project, session, values, args, sub }) => {
    const state = sub === "drop" ? "dropped" : sub === "reopen" ? "open" : "done";
    sessions.resolveQueue(project, session, numbers(args), state, values.note ?? (values.item ? `item ${values.item}` : undefined));
    print(`${args.join(", ")} → ${state}`);
  },
  "board add": ({ project, session, values, args }) => {
    const name = sessions.currentSessionName(project, session) ?? "anonymous";
    sessions.post(project, name, need(args.join(" "), "board add TEXT"), values.topic);
    print("Posted to this host's board (visible to all sessions and worktrees of this repository).");
  },
  board: ({ project, values }) => {
    const posts = sessions.readBoard(project, parseDuration(values.since ?? "48h"));
    if (values.json) return json(posts);
    print(posts.map((p) => `${shortTime(new Date(p.t), project.zone)} ${p.from}${p.topic ? ` [${p.topic}]` : ""}: ${p.text}`).join("\n") || "Board is empty.");
  },

  new: ({ project, schema, values, args }) => {
    const [kind, ...title] = args;
    const def = actions.kindFor(project, need(kind, `new KIND TITLE (kinds: ${schema.kinds.map((k) => k.kind).join(", ")})`));
    const item = actions.newItem(project, def.kind, title.join(" "), itemOptions(schema, def.kind, values));
    print(`${item.id} created: ${item.file}${item.started ? " (active)" : ""}`);
  },
  idea: ({ project, schema, values, args }) => {
    const text = need(args.join(" "), 'idea TEXT --investigation "…"');
    const item = actions.newItem(project, "idea", values.title ?? truncate(text, 80), {
      ...itemOptions(schema, "idea", values, { idea: text }),
      source: values.source ?? "owner",
    });
    print(`${item.id} idea recorded: ${item.file}`);
  },
  ask: ({ project, schema, values, args }) => {
    const question = need(args.join(" "), 'ask QUESTION --option A --option B --recommend "…" --investigation "…"');
    const item = actions.newItem(project, "question", values.title ?? truncate(question, 90), itemOptions(schema, "question", values, { question }));
    print(`${item.id} open question recorded. Ask the owner in the conversation; record the answer with \`mdpt decide ${item.id} "ANSWER" --why "…"\`.`);
  },
  note: ({ project, schema, values, args }) => {
    const item = actions.newItem(project, "note", need(args.join(" "), 'note TITLE --note "…" --investigation "…"'), itemOptions(schema, "note", values));
    print(`${item.id} note recorded: ${item.file}`);
  },
  decide: ({ project, values, args }) => {
    const usage = 'decide QUESTION "ANSWER" --why "…"';
    const target = project.tryResolve(need(args[0], usage));
    if (!target) {
      throw new UserError(
        `Only an open question can be decided, and "${args[0]}" is no item. Track the question first (mdpt ask "…" --option A --option B --recommend "…"), then: mdpt ${usage}. A standing rule is created with mdpt new rule "TITLE" --rule "…" --why "…".`,
      );
    }
    const item = actions.decide(project, target.id, need(values.answer ?? args.slice(1).join(" "), usage), values.why);
    print(`${item.id} decided${item.parent ? `; ${item.parent} lists it under Decisions` : ""}.`);
  },
  start: ({ project, session, args }) => {
    const { item, wip } = actions.start(project, need(args[0], "start ID"), session);
    print(`${item.id} active${item.session ? ` in session ${item.session}` : ""}.`);
    if (project.config.wip.perSession && wip.length > project.config.wip.perSession)
      print(`! ${wip.length} active issues in this session (limit ${project.config.wip.perSession}): finish or pause one.`);
  },
  pause: ({ project, values, args }) => {
    const item = actions.pause(project, need(args[0], 'pause ID --reason "…" --next "…"'), { reason: values.reason, next: values.next });
    print(`${item.id} ${item.status}.`);
  },
  reopen: ({ project, args }) => print(`${actions.reopen(project, need(args[0], "reopen ID")).id} reopened.`),
  drop: ({ project, values, args }) => {
    const item = actions.drop(project, need(args[0], "drop ID --reason"), need(values.reason, "--reason is required"));
    print(`${item.id} ${item.status}.`);
  },
  close: ({ project, values, args }) => {
    const item = actions.close(project, need(args[0], "close ID --outcome TEXT"), {
      outcome: values.outcome,
      verified: values.verified,
      successor: values.successor,
      as: values.as,
      reason: values.reason ?? values.why,
      into: values.into,
      answer: values.answer ?? (args.length > 1 ? args.slice(1).join(" ") : undefined),
    });
    print(`${item.id} ${item.status}.`);
    if (item.parent && item.type !== "note" && project.children(item.parent).every((c) => !isLive(c) || c.type === "note"))
      print(`All children of ${item.parent} are resolved; close it too if its criteria are met.`);
  },
  log: ({ project, args }) => {
    actions.log(project, need(args[0], "log ID TEXT"), need(args.slice(1).join(" "), "log ID TEXT"));
    print("Logged.");
  },
  tick: ({ project, values, args }) => {
    const item = actions.tick(project, need(args[0], "tick ID N…"), numbers(args.slice(1)), !values.undo);
    print(`${item.id}: ${values.undo ? "unticked" : "ticked"} ${args.slice(1).join(", ")}.`);
  },
  strike: ({ project, values, args }) => {
    const item = actions.strike(project, need(args[0], 'strike ID N… --reason "…"'), numbers(args.slice(1)), { reason: values.reason, undo: values.undo });
    print(`${item.id}: ${values.undo ? "restored" : "struck"} ${args.slice(1).join(", ")}.`);
  },
  edit: ({ project, values, args }) => {
    const usage = "edit ID --section NAME [--replace] TEXT|--body TEXT|--body-file FILE|-";
    const text = bodyOption(values) ?? args.slice(1).join(" ");
    const { item, warnings } = actions.editSection(project, need(args[0], usage), need(values.section, usage), text, { replace: values.replace });
    print(`${item.id}: ${values.replace ? "replaced" : "appended to"} ${values.section}.`);
    for (const warning of warnings) print(`! ${warning}`);
  },
  set: ({ project, args }) => {
    const assignments = args.slice(1);
    print(`${actions.setFields(project, need(args[0], "set ID key=value…"), assignments).id} updated.`);
    for (const name of actions.unknownFields(assignments)) print(`${name} is not an mdpt field: it stays in the file, but mdpt ignores it.`);
  },
  split: ({ project, values, args }) => {
    const children = actions.split(project, need(args[0], "split ID TITLE…"), args.slice(1), values.kind);
    print(children.map((c) => `${c.id} ${c.title}`).join("\n"));
  },
  declare: ({ project, args }) => print(`${actions.declare(project, need(args[0], "declare ID")).id} protocol declared.`),
  review: ({ project, values, args }) => {
    const item = actions.review(project, need(args[0], "review ID VERDICT"), need(args[1], "review ID keep|rescope|drop|merge"), {
      note: values.note,
      into: values.into,
    });
    print(`${item.id} reviewed (${args[1]}).`);
  },
  show: ({ project, values, args }) => {
    const found = locate(project, need(args[0], "show ID"));
    if (values.original) return print(originalText(found.project, found.item));
    if (values.json && found.item.kind !== "milestone") return json(found.item);
    if (values.json) {
      const report = milestoneReport(found.project, found.item, values.all);
      const compact = (e: MilestoneEntry) => ({ id: e.item.id, title: e.item.title, status: e.item.status, criteria: e.criteria ?? null, open: e.open });
      return json({ ...found.item, needs: { criteria: report.criteria, goals: report.goals.map(compact), issues: report.issues.map(compact) } });
    }
    if (found.key) print(`(from ${found.key}: ${found.project.root})`);
    print(render.renderShow(found.project, found.item, values.full));
    if (found.item.kind === "milestone" && !values.full) print(`\n${render.renderMilestone(found.project, found.item, values.all)}`);
  },
  list: ({ project, values, args }) => {
    if (values.tree) return print(render.renderTree(project, args[0], values.all));
    let items = project.items();
    if (values.type) items = items.filter((i) => list(values.type).includes(i.type));
    if (values.status) items = items.filter((i) => list(values.status).includes(i.status));
    else if (!values.all) items = items.filter(isLive);
    if (values.kind) items = items.filter((i) => list(values.kind).includes(i.kind));
    const tag = values.tag;
    if (tag) items = items.filter((i) => i.tags.includes(tag));
    if (values.milestone) {
      const needed = new Set(project.resolve(values.milestone).depends);
      items = items.filter((i) => needed.has(i.id) || project.ancestors(i).some((a) => needed.has(a.id)));
    }
    if (values.parent) {
      const parent = project.resolve(values.parent).id;
      items = items.filter((i) => i.parent === parent);
    }
    if (values.session) items = items.filter((i) => i.session === values.session);
    if (values.json) return json(items);
    if (values.kind === "milestone" && !values.status && !values.tag && !values.parent) return print(render.renderMilestones(project));
    print(render.renderList(project, items));
  },
  search: ({ project, values, args }) => {
    const query = need(args.join(" "), "search QUERY");
    const options = { limit: values.limit ?? 10, kinds: list(values.type), statuses: list(values.status) };
    const hits = values.all ? searchAll(project, query, options) : search(project, query, options);
    if (values.json) return json(hits);
    print(
      hits
        .map(
          (h) =>
            `${h.kind.padEnd(9)} ${h.project && (h.kind === "doc" || h.kind === "script") ? `${h.project}:` : ""}${h.ref}${h.status ? ` (${h.status})` : ""}  ${truncate(h.title, 70)}\n          ${truncate(h.snippet, 150)}`,
        )
        .join("\n") || "No matches.",
    );
  },
  rules: ({ project }) => print(render.renderRules(project)),
  promote: ({ project, args }) => {
    const commons = openCommons(project);
    if (!commons) throw new UserError("No commons is configured for this project (commons: in work/config.yaml).");
    const { local, shared, commonsKey } = actions.promote(project, commons, need(args[0], "promote ID"));
    print(`${local.id} promoted to the commons as ${commonsKey}:${shared.id} (${commons.root}/${shared.file}).`);
    print(`Commit the new file in ${commons.root}; ${local.id} stays here as a pointer.`);
  },
  brief: ({ project, args }) => print(render.renderBrief(project, project.resolve(need(args[0], "brief ID")))),
  commit: ({ project, values }) => {
    const result = commitWork(project, { subject: values.message, body: bodyOption(values), trailers: values.trailer, dryRun: values["dry-run"] });
    if (values["dry-run"]) print(`${result.message}\n\n${result.files.map((f) => `  ${f}`).join("\n")}`);
    else print(`${result.hash ?? "Committed"}: ${result.message.split("\n")[0]} (${result.files.length} file(s) in work/)`);
  },

  kpi: ({ project, values, args }) => {
    const metricId = args[0];
    if (values.json) return json(loadMetrics(project).filter((m) => (!metricId || m.id === metricId) && render.inGroup(m, values.group)));
    print(render.renderKpis(project, metricId, values.subject, values.group));
  },
  "kpi define": ({ project, values, args }) => {
    const id = need(args[0], "kpi define ID --name NAME");
    const existing = loadMetrics(project).find((m) => m.id === id);
    const metric: Metric = {
      id,
      name: values.name ?? existing?.name ?? id,
      unit: values.unit ?? existing?.unit,
      better: (values.better ?? existing?.better ?? "lower") as Metric["better"],
      scope: values.scope ? (values.scope === "project" ? "project" : project.resolve(values.scope).id) : existing?.scope,
      headline: values.headline ?? existing?.headline,
      target: values.target ?? existing?.target,
      protocol: values.protocol ?? existing?.protocol,
      // --group "" removes the group again.
      group: values.group === undefined ? existing?.group : values.group.trim() || undefined,
    };
    defineMetric(project, metric);
    print(`Metric ${id} ${existing ? "updated" : "defined"}.`);
  },
  "kpi add": ({ project, values, args }) => {
    const metric = need(args[0], "kpi add METRIC VALUE");
    const raw = values.value ?? args[1];
    const value = raw === undefined || raw === "null" || raw === "-" ? null : Number(raw);
    if (value !== null && !Number.isFinite(value)) throw new UserError(`Value "${raw}" is not a number (use null for "not measured").`);
    const obs = appendObservation(project, {
      metric,
      value,
      subject: values.subject,
      case: values.case,
      item: values.item ? project.resolve(values.item).id : undefined,
      commit: values.commit ?? (project.isGit ? shortHead(project.root) : undefined),
      n: values.n,
      note: values.note,
      source: values.source,
      env: values.env,
      t: values.t,
    });
    print(`${obs.metric} = ${obs.value}${obs.subject ? ` [${obs.subject}]` : ""} recorded.`);
  },
  "kpi import": ({ project, values, args }) => {
    const file = need(args[0], "kpi import FILE --set METRIC=/pointer");
    const assignments = values.set ?? [];
    if (!assignments.length) throw new UserError("Give --set METRIC=/json/pointer for each value to import.");
    if (!existsSync(file)) throw new UserError(`No such file ${file}.`);
    let data: unknown;
    try {
      data = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      throw new UserError(`${file} is not a JSON file: ${(error as Error).message}`);
    }
    const item = values.item ? project.resolve(values.item).id : undefined;
    const commit = values.commit ?? (project.isGit ? shortHead(project.root) : undefined);
    for (const assignment of assignments) {
      const [metric, pointer] = assignment.split("=", 2);
      const found = pick(data, need(pointer, `--set ${assignment}: missing pointer`));
      const value = found === null || found === undefined ? null : Number(found);
      appendObservation(project, {
        metric: need(metric, "--set METRIC=/pointer"),
        value: value !== null && Number.isFinite(value) ? value : null,
        subject: values.subject,
        case: values.case,
        item,
        commit,
        n: values.n,
        note: values.note,
        source: values.source ?? file,
        env: values.env,
        t: values.t,
      });
      print(`${metric} = ${value} (${pointer})`);
    }
  },
  "kpi compare": ({ project, values, args }) =>
    print(render.renderCompare(project, need(args[0], "kpi compare METRIC"), values.by === "case" ? "case" : "subject")),

  triage: ({ project, values }) => {
    const findings = triage(project);
    if (values.json) return json(findings);
    print(render.renderFindings(findings));
  },
  check: ({ project, values }) => {
    const findings = check(project, { quick: values.quick });
    if (values.json) json(findings);
    else print(render.renderFindings(findings));
    return findings.some((f) => f.level === "error") ? 1 : 0;
  },
  tools: ({ project, values }) => {
    let scripts = scriptInventory(project);
    if (values.duplicates) scripts = scripts.filter((s) => s.similar.length);
    if (values.unreferenced) scripts = scripts.filter((s) => s.references === 0);
    if (values.json) return json(scripts);
    const line = (s: (typeof scripts)[number]) => {
      const flags = [
        s.purpose ? "" : "no purpose line",
        s.references ? `${s.references} refs` : "unreferenced",
        s.similar.length
          ? `similar: ${s.similar
              .slice(0, 3)
              .map((x) => `${x.path} ${Math.round(x.score * 100)}%`)
              .join(", ")}`
          : "",
      ].filter(Boolean);
      return `${s.path} (${s.lines} lines) — ${truncate(s.purpose ?? "?", 90)}\n    ${flags.join(" · ")}`;
    };
    print(scripts.map(line).join("\n") || "No scripts match the configured globs.");
  },
  checks: ({ project, values }) => {
    // --changed names the default selection: the checks for the files changed since --base.
    if (values.changed && values.all) throw new UserError("--changed and --all exclude each other: --all runs every check.");
    const tier = values.tier === "full" || values.tier === "quick" ? values.tier : undefined;
    const selection = selectChecks(project, { base: values.base, tier, all: values.all });
    if (values.json) return json(selection);
    if (!project.config.checks.length) return print("No checks configured in work/config.yaml (see `mdpt guide tests`).");
    print(`${selection.changed.length} changed file(s) since ${values.base ?? "HEAD"}.`);
    for (const { rule, because } of selection.selected)
      print(`run  ${rule.name} [${rule.tier}]: ${rule.run}${because.length ? `  (${because.slice(0, 3).join(", ")}${because.length > 3 ? ", …" : ""})` : ""}`);
    for (const rule of selection.skipped) print(`skip ${rule.name} [${rule.tier}]`);
    if (values.trust) {
      print("\nThese commands from work/config.yaml may now run in a shell in this checkout:");
      for (const rule of project.config.checks) print(`  ${rule.name}: ${rule.run}`);
      trustChecks(project);
      print("Trusted until work/config.yaml changes them (.mdpt/trusted-checks).");
    }
    if (!values.run) return 0;
    if (!checksTrusted(project)) {
      throw new UserError(
        "The check commands in work/config.yaml are not trusted in this checkout, and they would run in a shell. " +
          "A person reviews them and runs `mdpt checks --trust`; an agent asks the owner instead of trusting them itself.",
      );
    }
    for (const { rule } of selection.selected) {
      print(`\n$ ${rule.run}`);
      const result = spawnSync(rule.run, { cwd: project.root, shell: true, stdio: "inherit" });
      if (result.status !== 0) {
        print(`✖ ${rule.name} failed (exit ${result.status}).`);
        return result.status ?? 1;
      }
    }
    return 0;
  },

  views: ({ project }) => {
    // Hand edits and merges: link the item IDs typed since, then the generated sections and views.
    const touched = project.lock(() => [...new Set([...project.linkAll(), ...project.refreshGenerated(), ...project.refreshViews()])]);
    print(touched.length ? `Rewrote ${touched.length > 8 ? `${touched.length} files` : touched.join(", ")}.` : "Views are up to date.");
  },
  serve: async ({ values, args }) => (await import("../server/serve.ts")).serveCommand("serve", args, values),
  export: async ({ values, args }) => (await import("../server/serve.ts")).serveCommand("export", args, values),
  snapshot: ({ project }) => json(snapshot(project)),

  init: ({ values }) => {
    // Only true switches the agent files on; otherwise init keeps what work/config.yaml says.
    const options = {
      name: values.name,
      key: values.key,
      mission: values.mission,
      agents: values.agents ? true : undefined,
      skills: values.skills ? true : undefined,
      exact: values.root !== undefined,
    };
    const result: { root: string; created: string[]; skipped: string[]; migrated: string[]; hints?: string[] } = init(values.root ?? process.cwd(), options);
    print(`Initialized mdpt in ${result.root}`);
    for (const file of result.created) print(`  + ${file}`);
    for (const file of result.skipped) print(`  = ${file} (exists)`);
    for (const line of result.migrated) print(`  ~ ${line}`);
    for (const hint of result.hints ?? []) print(hint);
  },
  migrate: ({ project, values }) => {
    const log = migrate(project.root, { dryRun: values["dry-run"] });
    print(log.length ? log.join("\n") : `${project.config.name} is up to date (format ${FORMAT}).`);
    if (log.length && !values["dry-run"]) print("Review the changes (git status) and commit them.");
  },
  // A package names the commit it was built from; asking Git there would report the enclosing project's.
  version: () =>
    print(
      `mdpt ${TOOL_VERSION} (${TOOL_BUILD === undefined ? (shortHead(TOOL_ROOT) ?? "no git") : `package${TOOL_BUILD && ` ${TOOL_BUILD}`}`}) · writes work/ format ${FORMAT} · ${TOOL_ROOT}`,
    ),
  help: ({ known }) => print(help(known)),
  guide: ({ known, args }) => print(render.renderGuide(args[0], known)),
  template: ({ project, schema, values, args }) => {
    if (!args[0]) return values.json ? json(schema.kinds) : print(render.renderKinds(schema));
    const kind = actions.kindFor(project, args[0]);
    if (values.json) return json(kind);
    print(render.renderTemplate(kind));
  },
};
