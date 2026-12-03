import { existsSync } from "node:fs";
import path from "node:path";
import { WORK_DIR } from "./config.ts";
import { listOwn, readOwn, writeAtomic } from "./fsutil.ts";
import { isLinkedWorktree, worktrees } from "./git.ts";
import { slugify } from "./ids.ts";
import { getSection, setSection, splitFrontmatter, stringifyFrontmatter } from "./markdown.ts";
import type { Project } from "./project.ts";
import { appendState, readState, sharedRoot, STATE_DIR, statePath, writeState } from "./state.ts";
import type { BoardPost, QueueEntry, Session } from "./types.ts";
import { env, isoTime, now, parseDate, shortTime, slashed, UserError } from "./util.ts";

/*
 * Session files hold a main session's mission, next step, notes and the queue of owner messages. They
 * are local to each checkout, in .mdpt/sessions/, unless the project opts in with
 * `sessions: commit` in work/config.yaml, which keeps them in work/sessions/.
 */

/** True when session files live in work/sessions/ and are committed with it. */
export function committedSessions(project: Project): boolean {
  return project.config.sessions === "commit";
}

/** The folder of session files in the checkout at `root` (default: the project's own). */
export function sessionsDir(project: Project, root = project.root): string {
  return committedSessions(project) ? path.join(root, WORK_DIR, "sessions") : path.join(root, STATE_DIR, "sessions");
}

/** A session file of this checkout; a local one is checked first (never tracked, no symlink, src/core/state.ts). */
function sessionFile(project: Project, name: string, write = false): string {
  const relative = path.join("sessions", `${slugify(name)}.md`);
  return committedSessions(project) ? path.join(project.root, WORK_DIR, relative) : statePath(project.root, relative, write);
}

/**
 * Shown once per checkout when sessions are committed: the owner's messages then enter Git history.
 * Returns the warning the first time, undefined afterwards and for local sessions.
 */
export function committedSessionsNotice(project: Project): string | undefined {
  if (!committedSessions(project)) return undefined;
  const marker = "sessions-commit-warned";
  if (readState(project.root, marker) !== undefined) return undefined;
  writeState(
    project.root,
    marker,
    `${isoTime()}
`,
  );
  return (
    "sessions: commit in work/config.yaml keeps session files in work/sessions/, so the owner's messages in their queues enter " +
    "Git history with the next commit and reach everyone who can read the repository, also after the line is removed. " +
    `Remove the line to keep them local in ${STATE_DIR}/sessions/. (Shown once.)`
  );
}

/** A queue line; the text escapes its arrows (\→), so the first plain " → " starts the note. */
const QUEUE_LINE = /^- \[( |x|-)\] q(\d+) · ([^·]+?) · ([^·]+?) · (.*?)(?: → (.*))?$/;

function parseQueue(text: string | undefined): QueueEntry[] {
  const entries: QueueEntry[] = [];
  for (const line of (text ?? "").split("\n")) {
    const match = QUEUE_LINE.exec(line.trim());
    if (!match) continue;
    entries.push({
      state: match[1] === " " ? "open" : match[1] === "x" ? "done" : "dropped",
      n: Number(match[2]),
      time: match[3]!.trim(),
      kind: match[4]!.trim(),
      text: match[5]!.trim().replace(/\\→/g, "→"),
      note: match[6]?.trim(),
    });
  }
  return entries;
}

function formatQueue(entries: QueueEntry[]): string {
  return entries
    .map((e) => {
      const box = e.state === "open" ? " " : e.state === "done" ? "x" : "-";
      return `- [${box}] q${e.n} · ${e.time} · ${e.kind} · ${e.text.replace(/\n+/g, " ").replace(/→/g, "\\→")}${e.note ? ` → ${e.note}` : ""}`;
    })
    .join("\n");
}

function parseSession(text: string, file: string): Session {
  const { data, body } = splitFrontmatter(text, file);
  const notes = (getSection(body, ["Notes"]) ?? "")
    .split("\n")
    .map((l) => l.replace(/^- /, "").trim())
    .filter(Boolean);
  return {
    name: String(data.session ?? path.basename(file, ".md")),
    file,
    status: data.status === "ended" ? "ended" : "active",
    started: String(data.started ?? ""),
    updated: String(data.updated ?? data.started ?? ""),
    mission: data.mission ? String(data.mission) : undefined,
    next: data.next ? String(data.next) : undefined,
    queue: parseQueue(getSection(body, ["Queue"])),
    notes,
  };
}

function serializeSession(session: Session): string {
  const front = stringifyFrontmatter([
    ["session", session.name],
    ["status", session.status],
    ["started", session.started],
    ["updated", session.updated],
    ["mission", session.mission],
    ["next", session.next],
  ]);
  let body = setSection("", "Queue", formatQueue(session.queue));
  body = setSection(body, "Notes", session.notes.map((n) => `- ${n}`).join("\n"));
  return `${front}\n${body.trim()}\n`;
}

/** The sessions of the checkout at `root` (default: the project's own); local ones are refused while Git tracks .mdpt/. */
export function readSessions(project: Project, root = project.root): Session[] {
  const dir = committedSessions(project) ? sessionsDir(project, root) : statePath(root, "sessions");
  return listOwn(root, dir)
    .filter((name) => name.endsWith(".md"))
    .flatMap((name) => {
      const file = path.join(dir, name);
      try {
        return [parseSession(readOwn(root, file)!, slashed(path.relative(root, file)))];
      } catch {
        return [];
      }
    });
}

/** Sessions of this checkout plus those recorded in other worktrees of the same repository. */
export function allSessions(project: Project): Session[] {
  const byName = new Map<string, Session>();
  for (const session of readSessions(project)) byName.set(session.name, session);
  for (const tree of worktrees(project.root)) {
    if (path.resolve(tree.path) === project.root || !existsSync(tree.path)) continue;
    let theirs: Session[];
    try {
      theirs = readSessions(project, tree.path);
    } catch {
      // Another checkout whose .mdpt/ Git tracks (or a symlink) is refused like this one's would be.
      continue;
    }
    for (const session of theirs) {
      const known = byName.get(session.name);
      if (!known || (parseDate(session.updated)?.getTime() ?? 0) > (parseDate(known.updated)?.getTime() ?? 0)) {
        byName.set(session.name, { ...session, worktree: tree.path });
      }
    }
  }
  return [...byName.values()];
}

/**
 * Session for this command: explicit name, then MDPT_SESSION, then this checkout's default, then the
 * only active one. A linked worktree (a subagent's, say) skips the last guess: committed session files
 * there are copies from another checkout, so guessing would act in that session's name.
 */
export function currentSessionName(project: Project, explicit?: string): string | undefined {
  const named = explicit || env("SESSION");
  if (named) {
    if (!existsSync(sessionFile(project, named))) {
      throw new UserError(`No session "${named}" in this checkout${explicit ? "" : " (from MDPT_SESSION)"}. Start it with \`mdpt session start ${named}\`.`);
    }
    return named;
  }
  const name = readState(project.root, "session")?.trim();
  if (name && existsSync(sessionFile(project, name))) return name;
  if (isLinkedWorktree(project.root)) return undefined;
  const active = readSessions(project).filter((s) => s.status === "active");
  return active.length === 1 ? active[0]!.name : undefined;
}

export function requireSession(project: Project, explicit?: string): Session {
  const name = currentSessionName(project, explicit);
  if (!name) {
    const known = readSessions(project)
      .filter((s) => s.status === "active")
      .map((s) => s.name);
    throw new UserError(
      isLinkedWorktree(project.root)
        ? "This linked worktree has no session of its own: pass --session NAME, or run `mdpt session start NAME` here. Subagents need none."
        : known.length
          ? `Several sessions are active (${known.join(", ")}); pass --session NAME.`
          : 'No session yet. Start one with `mdpt session start NAME --mission "…"`.',
    );
  }
  return loadSession(project, name);
}

export function loadSession(project: Project, name: string): Session {
  const file = sessionFile(project, name);
  const text = readOwn(project.root, file);
  if (text === undefined) throw new UserError(`No session "${name}" in ${project.relative(sessionsDir(project))}.`);
  return parseSession(text, project.relative(file));
}

function saveSession(project: Project, session: Session): void {
  session.updated = isoTime();
  const file = path.join(project.root, session.file);
  // A local session file is written only into a .mdpt/ that Git does not track, with its .gitignore.
  if (!committedSessions(project)) sessionFile(project, path.basename(file, ".md"), true);
  writeAtomic(project.root, file, serializeSession(session));
}

export function startSession(project: Project, name: string, mission?: string): Session {
  return project.lock(() => {
    const file = sessionFile(project, name);
    const text = readOwn(project.root, file);
    const session: Session =
      text !== undefined
        ? parseSession(text, project.relative(file))
        : { name, file: project.relative(file), status: "active", started: isoTime(), updated: isoTime(), queue: [], notes: [] };
    session.status = "active";
    if (mission) session.mission = mission;
    saveSession(project, session);
    writeState(project.root, "session", `${name}\n`);
    return session;
  });
}

export function changeSession(project: Project, explicit: string | undefined, change: (s: Session) => void): Session {
  return project.lock(() => {
    const session = requireSession(project, explicit);
    change(session);
    compactQueue(session);
    saveSession(project, session);
    return session;
  });
}

export function addToQueue(project: Project, explicit: string | undefined, kind: string, text: string): QueueEntry {
  let entry: QueueEntry | undefined;
  changeSession(project, explicit, (session) => {
    const n = Math.max(0, ...session.queue.map((q) => q.n)) + 1;
    entry = { n, state: "open", time: shortTime(now(), project.zone), kind, text: text.trim() };
    session.queue.push(entry);
  });
  return entry!;
}

export function resolveQueue(project: Project, explicit: string | undefined, numbers: number[], state: "done" | "dropped" | "open", note?: string): Session {
  return changeSession(project, explicit, (session) => {
    for (const n of numbers) {
      const entry = session.queue.find((q) => q.n === n);
      if (!entry) throw new UserError(`No queue entry q${n} in session ${session.name}.`);
      entry.state = state;
      if (note) entry.note = note;
    }
  });
}

/** Keeps the queue readable: handled entries older than the newest 20 are dropped from the file. */
function compactQueue(session: Session, keepHandled = 20): void {
  const handled = session.queue.filter((q) => q.state !== "open");
  const drop = new Set(handled.slice(0, Math.max(0, handled.length - keepHandled)).map((q) => q.n));
  session.queue = session.queue.filter((q) => !drop.has(q.n));
}

/**
 * Host-local notice for the other sessions and worktrees of this repository; never committed. The board
 * lives in the main checkout's .mdpt/board.jsonl, so linked worktrees share it.
 */
export function post(project: Project, from: string, text: string, topic?: string): BoardPost {
  const entry: BoardPost = { t: isoTime(), from, text: text.trim(), ...(topic ? { topic } : {}) };
  appendState(sharedRoot(project.root), "board.jsonl", `${JSON.stringify(entry)}\n`);
  return entry;
}

export function readBoard(project: Project, sinceMs?: number): BoardPost[] {
  const text = readState(sharedRoot(project.root), "board.jsonl");
  if (text === undefined) return [];
  const cutoff = sinceMs === undefined ? 0 : now().getTime() - sinceMs;
  return text
    .split("\n")
    .flatMap((line) => {
      try {
        return line.trim() ? [JSON.parse(line) as BoardPost] : [];
      } catch {
        return [];
      }
    })
    .filter((p) => (parseDate(p.t)?.getTime() ?? 0) >= cutoff);
}
