# mdpt — a git-friendly Markdown project tracker

mdpt keeps a project's goals, issues, decisions, knowledge and KPIs as plain Markdown,
YAML and JSONL files in the project's own repository, under `work/`. Every change is a
reviewable diff, there is no server or database, and the Git host shows the roadmap as
generated `README.md` files. A CLI writes the files safely, even when several processes
work at once; a read-only viewer shows state, progress and results.

Coding agents are one of its audiences. The **owner**, the person who decides what the
project does, may work with one or more **sessions**: long-lived agent conversations, each
with a mission, a next step and an inbox for the owner's messages. mdpt gives each session
and its subagents one short screen of state, guides and skills, but it never starts, steers
or messages agents itself. [Concepts](docs/concepts.md) defines every term.

![The viewer's overview of a synthetic demo project](docs/images/viewer-overview.png)

## Why mdpt

mdpt suits a project where the people and agents who do the work also keep its plan: the
tracker lives next to the code, travels with every branch and clone, works offline, and is
read by agents as cheaply as any other file. Items have kinds with required sections (a bug
names its symptom and acceptance criteria before it is recorded), decisions belong to the
owner, and KPIs are measured values rather than prose. An issue tracker such as GitHub Issues
is the better choice when many outside users report problems, when you need notifications,
permissions and discussion threads, or when people who do not use Git plan the work. A plain
`TODO.md` or a tool that keeps tasks as Markdown files is simpler when a checklist is enough;
mdpt adds IDs that stay safe with parallel writers, gated status changes, generated roadmaps,
KPIs and a viewer, at the cost of a CLI to install.

## Without agents

mdpt works for a person alone. Sessions are optional: without one, `mdpt focus` shows the
mission, the active items and the warnings, and every other command works the same. Plain
`mdpt init` writes no agent instructions or skills; `--agents` and `--skills` add them when
you want them.

## Install

Requires Node.js 24 or newer. Git is optional but recommended: without it mdpt works on a
plain folder, but there are no merge rules, commit links or `mdpt commit`.

**From npm:** the package `@rbnbr/mdpt` installs the command `mdpt`. It has no dependencies
and ships the CLI and the viewer page prebuilt.

```bash
npm install -g @rbnbr/mdpt
```

**From source:** a checkout runs its TypeScript sources directly, so changes take effect
without a build; only the viewer page is built.

```bash
git clone https://github.com/rbnbr/mdpt.git
cd mdpt
npm ci
npm run build                             # builds the viewer page
ln -s "$PWD/bin/mdpt" ~/.local/bin/mdpt   # or link it into any other directory on your PATH
```

`npm ci` may warn that it skipped an install script of a build tool; the build works
without it. Instead of the symlink, `npm link` in this folder puts `mdpt` on npm's global
PATH, or you add this folder's `bin/` to your PATH.

**Platforms:** mdpt is developed on Linux. On Windows 11 the test suite passes too, and mdpt
works in checkouts with CRLF line ends (`core.autocrlf`). On Windows, install from npm, or
from source with `npm link` or a PATH entry instead of the symlink. The test suite needs Git
2.28 or newer and creates symlinks, which Windows allows only in Developer Mode or with extra
privileges. macOS is untested.

**Updating:** `npm update -g @rbnbr/mdpt`, or from source `git pull`, `npm ci` and `npm run build` in
the mdpt folder. Then run `mdpt init` in each project to refresh the files mdpt manages there.

## Quickstart

```bash
mkdir units && cd units && git init
mdpt init --mission "A small app that converts units"
mdpt session start main --mission "Ship the first release"   # optional

mdpt new goal "First release" --word release \
  --goal "Anyone can install the app and convert metres to feet." \
  --investigation "First goal of the project." \
  --accept "Package published" --accept "README explains the install"
mdpt new task "Write the README" --word readme --parent release \
  --goal "A newcomer installs the app from the README alone." \
  --investigation "No README yet." \
  --accept "Install section tested on a clean machine" --start

mdpt focus                       # the one screen to read at the start of a session
mdpt log readme "Draft written, install tested in a fresh container"
mdpt tick readme 1               # criterion 1 is met
mdpt close readme --outcome "README with install and usage, verified in a fresh container."
mdpt kpi define install-minutes --name "Time to first conversion" --unit min --better lower --headline
mdpt kpi add install-minutes 4 --subject readme --item readme

git add -A && git commit -m "Track work with mdpt"   # .mdpt/ ignores itself
mdpt serve                       # the viewer on http://127.0.0.1:3000
```

IDs are a topic word plus four random characters (`readme-yzj3`). Any unique prefix works,
so `--word readme` lets you type `readme` instead. `mdpt init` created `work/`, a local
`.mdpt/` folder and, in a Git repository, `.gitattributes` lines and a merge driver in the
repository's own Git config; [Security and privacy](docs/security.md) lists each of them.

## Tour

- **Items and kinds.** Every item is one Markdown file in `work/goals/`, `work/issues/` or
  `work/notes/`. Its kind (goal, direction, milestone, task, feature, bug, experiment, note,
  idea, question, rule) selects its sections and statuses; `mdpt template KIND` lists them.
  `mdpt new`, `start` and `close` refuse while a section they require is empty. Only the
  owner decides: a needed decision is a `question`, answered with `mdpt decide`.
- **Sessions and focus.** `mdpt focus` prints the session's mission, active items, queued
  messages, open questions and warnings on one screen, which is what an agent reads after a
  restart or compaction. Messages that arrive mid-task go in with `mdpt inbox add` and stay
  on your machine, in `.mdpt/`.
- **KPIs.** `mdpt kpi define` names a metric with its unit and direction; `mdpt kpi add`
  and `mdpt kpi import` record measured values per subject and case, linked to the item
  that produced them. `mdpt kpi compare` compares them, and the viewer charts them.
- **Generated views.** `work/README.md` is the roadmap (status, questions waiting on the
  owner, KPIs, milestones, open work by goal, recent results), and each folder has its own
  index. mdpt rewrites them on every change; never edit them by hand.
- **Viewer.** `mdpt serve [DIR…]` shows one or more projects with overview, roadmap,
  timeline, KPIs, knowledge and health views, and updates live. `mdpt export` writes one
  offline HTML file. [Concepts](docs/concepts.md#the-viewer) has more screenshots.
- **Guides and skills for agents.** `mdpt init --agents` writes a short section into
  `AGENTS.md`, which Codex and Claude Code both read (a project with its own `CLAUDE.md` adds a
  line `@AGENTS.md` to it; init says so), and `mdpt init --skills` the same skills for both
  clients, in `.agents/skills/` for Codex and `.claude/skills/` for Claude Code:
  `mdpt`, `/mdpt-issue` (investigate a problem and draft an issue) and `/mdpt-plan` (plan
  and implement the next issues). `mdpt guide` serves the full [guides](guides/index.md),
  and `mdpt brief ID` a self-contained prompt for a subagent.
- **Commons and linked projects.** Rules and notes shared by all your projects live in a
  [commons](#commons); `projects:` in `work/config.yaml` links related projects for `key:id`
  references and `mdpt search --all`.

`mdpt help` lists every command; `mdpt guide` explains the workflow.

### Configuration

`work/config.yaml` documents itself: `mdpt init` writes it with a comment on every key.
[Concepts](docs/concepts.md#configuration) lists every key, including `agents:`, `skills:`,
`sessions:`, `search:`, `checks:` and `templates:`. Your choices of `--agents` and
`--skills` are stored there as `agents: true` and `skills: true`.

### Commons

A commons is an ordinary mdpt project that holds the rules and notes all your projects
share. Create it in a folder of its own and name it in your user config:

```bash
mkdir ~/commons && cd ~/commons && git init
mdpt init --name commons --mission "Rules and knowledge shared by all my projects"
mdpt new rule "Never commit secrets" --rule "No keys or tokens in Git." \
  --why "They leak with every clone." --investigation "First shared rule."
mkdir -p ~/.config/mdpt && echo "commons: ~/commons" > ~/.config/mdpt/config.yaml
```

Every project then shows its rules in `mdpt rules`, `focus` and `brief`. In a project set up
with `--agents`, `mdpt init` also lists them under "Rules in force" in the mdpt section of
`AGENTS.md` (titles and IDs), so every session sees them without running mdpt. The list is
written when `mdpt init` runs: rerun it after the rules change, which `mdpt check` reports.
`mdpt promote ID` moves a project's rule or note into the commons.

### Optional: resume automatically in Claude Code

A project hook in `.claude/settings.json` adds the focus screen to the context after every
compaction and resume:

```json
{
  "hooks": {
    "SessionStart": [{ "matcher": "compact|resume", "hooks": [{ "type": "command", "command": "mdpt focus" }] }]
  }
}
```

## Uninstall

Remove mdpt itself:

- **Installed from npm:** `npm uninstall -g @rbnbr/mdpt`.
- **Installed from source:** remove the symlink (`rm ~/.local/bin/mdpt`, or `npm unlink -g @rbnbr/mdpt`
  after `npm link`, or the PATH entry) and delete the mdpt folder.

In a project, remove what `mdpt init` wrote:

- `work/` (your items: keep a copy if you want them) and `.mdpt/`;
- the section between `<!-- work:begin` and `<!-- work:end -->` in `AGENTS.md` (or the whole
  file, if mdpt created it and it contains nothing else);
- the skills `mdpt`, `mdpt-issue` and `mdpt-plan` in `.agents/skills/` and `.claude/skills/`;
- the three `work/…` lines in `.gitattributes`;
- the merge driver, a setting in the repository's own `.git/config` that resolves merge
  conflicts in the generated `work/` READMEs by keeping one side until mdpt regenerates them:
  `git config --remove-section merge.work-views`.

## Documentation

- [Concepts](docs/concepts.md): items, kinds, sections and gates, sessions, KPIs, the
  commons, the viewer and every configuration key.
- [Design](docs/design.md): architecture, file format, concurrency and testing, for
  contributors.
- [Security and privacy](docs/security.md): what mdpt writes where, and how it treats
  untrusted repositories.
- [Guides](guides/index.md): the workflow rules served to agents by `mdpt guide`.
- [Changelog](CHANGELOG.md).

## Develop

```bash
npm ci
npx playwright install chromium   # once, for the browser tests
npm run typecheck
npm test                          # core and CLI
npm run test:browser              # builds the viewer, then tests it in Chromium
npm run test:package              # packs the npm package, installs it and runs it
```

`npm run build` writes the viewer page to `dist/web/` and the bundled CLI to
`dist/cli/mdpt.js` (`scripts/build-cli.ts`), which an installed package runs because Node does
not strip types under `node_modules`. A release is published from a clean checkout of its
tagged commit: `npm pack --dry-run` lists the files, and `npm publish` refuses unless `HEAD`
carries the tag `v` plus the package version (`scripts/check-publish.ts`).

`npm run install:local` installs your checkout as the global `mdpt` package, built and packed
as a release would be, so your own projects try a change before it is published. `mdpt version`
then names the commit it was built from (`-dirty` with uncommitted changes); remove a symlink
to `bin/mdpt` that comes first on your PATH.

This repository tracks its own work with mdpt in `work/`; [AGENTS.md](AGENTS.md) is the
working agreement for contributors and their agents.

## Contributing

Contributions are welcome as plain GitHub issues and pull requests; there are no templates
and no CLA. Unless you state otherwise, a contribution you submit is licensed under
Apache-2.0, as section 5 of the license provides.

## License

Copyright 2026 Ruben Bauer (github@rbnbr.de). Licensed under the [Apache License, Version 2.0](LICENSE); see
[NOTICE](NOTICE). Third-party packages shipped with mdpt keep their own licenses, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
