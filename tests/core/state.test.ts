import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isLinkedWorktree } from "../../src/core/git.ts";
import { Project } from "../../src/core/project.ts";
import { addToQueue, allSessions, loadSession, post, readBoard, readSessions, resolveQueue, startSession } from "../../src/core/sessions.ts";
import { CLI, cli, commit, make, tempDir, tempProject } from "./helpers.ts";

/*
 * Local state lives in <project>/.mdpt/: lock, commit cache, the
 * current session, session files with their owner messages, the board and exports. The folder ignores
 * itself, so a fresh project commits no session or inbox text.
 */

const git = (dir: string, args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
const MESSAGE = "Owner says: the launch date is confidential";

function setConfig(project: Project, line: string): Project {
  const file = path.join(project.workDir, "config.yaml");
  writeFileSync(file, `${readFileSync(file, "utf8")}\n${line}\n`);
  return new Project(project.root);
}

describe("local state in .mdpt/", () => {
  it("keeps sessions, queues, lock and board out of Git in a fresh project", () => {
    const project = tempProject();
    expect(readFileSync(path.join(project.root, ".mdpt/.gitignore"), "utf8")).toMatch(/^\*$/m);
    expect(existsSync(path.join(project.root, ".gitignore"))).toBe(false);
    expect(existsSync(path.join(project.workDir, "sessions"))).toBe(false);
    const session = startSession(project, "main", "Ship it");
    expect(session.file).toBe(".mdpt/sessions/main.md");
    addToQueue(project, undefined, "task", MESSAGE);
    post(project, "main", "Staging is down");
    make(project, "task", "Something");
    commit(project.root, "work");
    expect(
      git(project.root, ["ls-files"])
        .split("\n")
        .filter((f) => f.startsWith(".mdpt") || f.startsWith("work/sessions")),
    ).toEqual([]);
    expect(git(project.root, ["log", "-p", "--all"])).not.toContain(MESSAGE);
    expect(git(project.root, ["status", "--porcelain", "--untracked-files=all"])).toBe("");
    expect(readFileSync(path.join(project.root, ".mdpt/sessions/main.md"), "utf8")).toContain(MESSAGE);
    expect(readBoard(project).map((p) => p.text)).toEqual(["Staging is down"]);
  });

  it("shares the board through the main checkout and reads the sessions of linked worktrees", () => {
    const project = tempProject();
    commit(project.root, "init");
    const linked = path.join(tempDir("mdpt-linked-"), "tree");
    git(project.root, ["worktree", "add", "-q", "-b", "side", linked]);
    const side = new Project(linked);
    startSession(side, "side", "Side work");
    post(side, "side", "Working on the parser");
    expect(existsSync(path.join(linked, ".mdpt/sessions/side.md"))).toBe(true);
    expect(readBoard(project).map((p) => p.text)).toEqual(["Working on the parser"]);
    const seen = allSessions(project).find((s) => s.name === "side");
    expect(seen?.mission).toBe("Side work");
    expect(realpathSync(seen!.worktree!)).toBe(realpathSync(linked));
    // Only the linked worktree counts as one, also when the main checkout is reached through a symlink.
    const alias = path.join(tempDir("mdpt-alias-"), "main");
    symlinkSync(project.root, alias, "dir");
    expect([linked, project.root, alias].map((root) => isLinkedWorktree(root))).toEqual([true, false, false]);
  });

  it("writes mdpt export into .mdpt/ by default", () => {
    const built = existsSync(path.resolve(import.meta.dirname, "../../dist/web/index.html"));
    const project = tempProject();
    if (!built) return;
    const out = cli(project, ["export"]);
    expect(out).toContain(".mdpt");
    expect(existsSync(path.join(project.root, ".mdpt/overview.html"))).toBe(true);
  });

  it("keeps a message containing an arrow whole, with or without a note", () => {
    const project = tempProject();
    startSession(project, "main");
    const text = "Rename A → B, then C → D";
    const first = addToQueue(project, undefined, "task", text);
    const second = addToQueue(project, undefined, "task", text);
    resolveQueue(project, undefined, [second.n], "done", "item x → y");
    const queue = loadSession(project, "main").queue;
    expect(queue.find((q) => q.n === first.n)).toMatchObject({ text, note: undefined });
    expect(queue.find((q) => q.n === second.n)).toMatchObject({ text, note: "item x → y" });
  });
});

describe("committed sessions (sessions: commit)", () => {
  it("keeps session files in work/sessions/ and warns once that owner messages enter Git history", () => {
    const project = setConfig(tempProject(), "sessions: commit");
    const stderr = (args: string[]) => execFileSync("bash", ["-c", `node "$0" "$@" 2>&1 >/dev/null`, CLI, ...args], { cwd: project.root, encoding: "utf8" });
    expect(stderr(["session", "start", "main"])).toMatch(/messages .*Git history/);
    expect(stderr(["inbox", "add", "Next"])).not.toMatch(/Git history/);
    expect(existsSync(path.join(project.workDir, "sessions/main.md"))).toBe(true);
    expect(existsSync(path.join(project.root, ".mdpt/sessions"))).toBe(false);
    expect(readSessions(new Project(project.root)).map((s) => s.name)).toEqual(["main"]);
  });
});
