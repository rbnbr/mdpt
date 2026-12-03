# Security and privacy

mdpt is a local command-line tool and a local, read-only viewer. It has no accounts and no
server of its own, sends no telemetry and makes no network requests. Its only network
activity is the viewer's HTTP server, which listens on `127.0.0.1` unless you expose it.
Besides Node.js it runs `git` as a subprocess and, only after you trusted them, the check
commands configured for a project.

To report a vulnerability, see [SECURITY.md](../SECURITY.md).

## What mdpt writes where

| Path or setting                                                                                                                      | Written by                                                                                                                                                   | In Git                                         |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `work/config.yaml`, `work/metrics.yaml`, `work/observations/.gitkeep`                                                                | `mdpt init` when missing; `mdpt kpi define` edits `metrics.yaml`                                                                                             | Committed                                      |
| `work/goals/`, `work/issues/`, `work/notes/` (one Markdown file per item)                                                            | The item commands (`new`, `log`, `close`, …)                                                                                                                 | Committed                                      |
| `work/README.md`, `work/*/README.md`                                                                                                 | Every change, and `mdpt views` (generated)                                                                                                                   | Committed                                      |
| `work/observations/<yyyy-mm>.jsonl`                                                                                                  | `mdpt kpi add`, `mdpt kpi import`                                                                                                                            | Committed                                      |
| `work/sessions/<name>.md`                                                                                                            | Session commands, only with `sessions: commit` in `work/config.yaml`                                                                                         | Committed, including the owner's messages      |
| `AGENTS.md`: the section between `<!-- work:begin -->` and `<!-- work:end -->`                                                       | `mdpt init --agents`, and every later `mdpt init` while `agents: true` is in `work/config.yaml`; the rest of the file is left alone                          | Committed                                      |
| `.agents/skills/{mdpt,mdpt-issue,mdpt-plan}/SKILL.md` and the same under `.claude/skills/`                                           | `mdpt init --skills`, and every later `mdpt init` while `skills: true` is in `work/config.yaml`; a project's own skill of the same name is never overwritten | Committed                                      |
| `.gitattributes`: `merge=union` for `work/observations/*.jsonl`, `merge=work-views` and `linguist-generated` for the `work/` READMEs | `mdpt init`, in a Git repository only; missing lines are appended                                                                                            | Committed                                      |
| Git config `merge.work-views.name` and `merge.work-views.driver` (`true`: keep this side's generated views on a merge)               | `mdpt init`, in the repository's own config (`.git/config`); never the global config                                                                         | Never                                          |
| `.mdpt/` in each checkout: the local state listed below                                                                              | Many commands                                                                                                                                                | Never: the folder ignores itself               |
| `mdpt export` output                                                                                                                 | `.mdpt/overview.html` by default, or the file named by `--out`                                                                                               | Only if you commit a file written with `--out` |
| Git commits                                                                                                                          | `mdpt commit`, which stages and commits files in `work/` only                                                                                                | Committed                                      |
| The commons project                                                                                                                  | `mdpt promote` moves a rule or note into it                                                                                                                  | In the commons' own repository                 |

Local state lives in one visible folder per checkout, `.mdpt/`, with or without Git. `mdpt
init` writes `.mdpt/.gitignore` containing `*`, so the folder ignores itself and the project's
own `.gitignore` stays untouched. Nothing is kept in `/tmp` or the Git directory.

| `.mdpt/` path            | Content                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------- |
| `sessions/<name>.md`     | A session's mission, next step, notes and inbox of owner messages; each session writes only its own file |
| `session`                | This checkout's default session                                                                          |
| `lock`                   | The lock of read-modify-write operations                                                                 |
| `commits.json`           | Commit-log cache per HEAD                                                                                |
| `board.jsonl`            | The board's notices; linked worktrees use the main checkout's (the first entry of `git worktree list`)   |
| `trusted-checks`         | The fingerprint of the check commands a person trusted; linked worktrees use the main checkout's         |
| `sessions-commit-warned` | Marks that the `sessions: commit` warning was shown in this checkout                                     |
| `overview.html`          | Default output of `mdpt export`                                                                          |

mdpt also reads, and never writes:

- `~/.config/mdpt/config.yaml` (or `$XDG_CONFIG_HOME/mdpt/config.yaml`): your default
  `commons:`.
- The directories named by `commons:` and `projects:` in `work/config.yaml`, when they hold
  an mdpt project (`mdpt promote` excepted, see above).
- `MDPT_SESSION` (the session name) and `MDPT_PORT` (the viewer's port) from the
  environment.

## Owner messages stay local

Session files hold the messages you send a main session while it works, verbatim. They live
in `.mdpt/sessions/` and never enter Git by default. With `sessions: commit` in
`work/config.yaml` they live in `work/sessions/` instead; mdpt then warns once per checkout
that the messages enter Git history and reach everyone who can read the repository. Without
`sessions: commit`, session files that a merge adds to `work/sessions/` are never read, and
`mdpt check` reports them.

The viewer and `mdpt export` include the sessions, with their queues, of every project they
show. Treat an exported file like the session files: share it only with people who may read
those messages.

## Untrusted repositories

mdpt treats every tracked file as untrusted: a clone or a pull request may change any of
them or add symlinks.

- **Write guard.** mdpt writes, renames and deletes files only below `work/` and `.mdpt/`
  and in the files `mdpt init` manages (`.gitattributes` and, when switched on, `AGENTS.md`
  and the skills), and refuses when a symlink lies anywhere on the way (`src/core/fsutil.ts#guard`).
  Only `mdpt export --out FILE` writes where you point it.
- **No symlinks on reads.** mdpt reads its configuration, items, sessions and KPI logs only
  when no symlink lies on the way, and refuses files over 8 MB. Search, the script inventory
  and the check of `path#Symbol` references skip symlinked files, and references to paths
  outside the repository are reported instead of read.
- **A tracked `.mdpt/` is refused.** A commit could add a session file whose queue agents
  would read as your messages. While Git tracks any file under `.mdpt/`, mdpt neither reads
  nor writes the folder and asks you to run `git rm -r --cached .mdpt`.
- **Check commands need your trust.** `checks:` in `work/config.yaml` maps paths to shell
  commands. `mdpt checks` only lists them; `mdpt checks --run` runs them only after a person
  reviewed them and ran `mdpt checks --trust` in this checkout. The trust is a SHA-256
  fingerprint of the check names and commands in `.mdpt/trusted-checks` of the main
  checkout, so any change to a command needs new trust. The guides tell agents never to
  trust checks themselves.
- **Commons and linked projects are local paths.** `commons:` and `projects:` in
  `work/config.yaml` may name any directory on your machine, relative, absolute or under
  `~`. A directory that holds an mdpt project is then read for `mdpt rules`, `mdpt search
--all`, `key:id` references and briefs, and shown in the viewer; `mdpt promote` writes
  into the commons. Review these settings in a repository you did not write, or set
  `commons: none` there.
- **Item text is input for your agents.** Items, rules and the `AGENTS.md` section are
  written by whoever contributed to the repository, and agents read them. mdpt keeps your
  own messages apart (above), but it cannot vet what a repository says.
- **Git hooks.** `mdpt commit` runs `git commit`, so Git runs the repository's hooks as
  usual. A repository whose `core.hooksPath` points to tracked files runs those files on
  every commit; this is generic Git behaviour, not specific to mdpt.

## Viewer

`mdpt serve` serves the built page and a read-only JSON API (`src/server/serve.ts`). It has
no login, so it limits who can reach it:

- It listens on `127.0.0.1:3000` by default and answers only `GET` requests (`405`
  otherwise).
- It answers only requests whose `Host` names a loopback address and its port (`421`
  otherwise), so a website cannot reach it through DNS rebinding.
- It refuses API requests that another site sends, by their `Origin` or `Sec-Fetch-Site`
  header (`403`).
- A `--host` beyond loopback is refused unless you add `--expose`, which then also admits
  IP addresses and that host name and prints a warning: anyone who can reach the port reads
  every listed project, linked projects and the commons included.
- A malformed URL gets `400`. Snapshots carry no absolute paths, and an error answers with a
  generic message while the details go to the terminal.
