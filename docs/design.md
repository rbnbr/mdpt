# mdpt design

**Status:** this document describes how the current version (`work/` format 5) is built, for
contributors. The terms it uses are defined in [Concepts](concepts.md); what mdpt writes where,
and how it treats untrusted repositories, is in [Security and privacy](security.md).

## Purpose and principles

mdpt keeps a project's goals, issues, decisions, knowledge and KPIs as plain files in the
project's own repository, so every change is a reviewable diff. It serves a person working
alone as well as a few long-lived main agent sessions and their subagents working
concurrently, and it never creates, launches, schedules, messages or controls agents.

| Principle                             | Consequence                                                                                                                                                                                                         |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The repository is the source of truth | Markdown with flat YAML headers, plus JSONL; no database or server; hand edits are fine                                                                                                                             |
| Merge-friendly by construction        | One file per item in a folder per type that never changes with the status; random IDs; append-only month files with `merge=union`; generated views keep either side on a merge and are rewritten by the next change |
| Compact by construction               | Outcomes of about 8 lines; an item body budget (8 KB); details go to KPIs, notes and linked evidence; `focus` stays below about 3 KB                                                                                |
| One tool for all repositories         | Projects hold data and `work/config.yaml`; the `AGENTS.md` section and skills are generated from the central guides, and `mdpt check` reports copies older than the tool                                            |
| Derive, don't duplicate               | Code links from commit messages; staleness from dates and Git history; progress from children and checkboxes; kinds and sections in the guides from the schema                                                      |

## Architecture

```mermaid
flowchart LR
  subgraph repo["Project repository (Git)"]
    items["work/goals/ issues/ notes/<br/>one *.md per item"]
    views["work/README.md, work/*/README.md<br/>generated roadmap and indexes"]
    kpi["work/metrics.yaml<br/>work/observations/*.jsonl"]
    code["code, docs, scripts"]
  end
  subgraph local[".mdpt/ in each checkout (never committed)"]
    sessions["sessions/*.md<br/>mission · queue · next step"]
    host["board.jsonl · lock · caches · exports"]
  end
  main["Main sessions"] -- "mdpt focus / inbox / brief / close" --> cli
  sub["Subagents"] -- "mdpt log / kpi add / note" --> cli
  cli["mdpt CLI<br/>(src/cli, src/core)"] --> items & kpi & sessions & host
  cli -- "every change" --> views
  owner["Owner"] -- "Git host" --> views
  cli -- "check, tools, commit links" --> code
  owner -- browser --> viewer["mdpt serve / export<br/>(read-only viewer)"]
  viewer --> items & kpi & sessions
```

`bin/mdpt` starts `src/cli/main.ts` in a checkout and the bundle `dist/cli/mdpt.js` in an
installed package (`scripts/build-cli.ts`; Node does not strip types under `node_modules`). One table, `src/cli/commands.ts#COMMANDS`, defines every
command: its subcommands, usage, typed flags, write behaviour and help line. `main.ts` parses
and dispatches from it, refuses a flag the command does not take and checks numbers and
choices; the handler in `src/cli/handlers.ts` calls `src/core`, and `mdpt help` prints the
reference generated from the table. In a checkout Node 24 runs the TypeScript sources
directly; the npm package `@rbnbr/mdpt` runs a bundle of them (`scripts/build-cli.ts`), because
Node does not strip types under `node_modules`. `npm run build` writes the bundle and the viewer page.

### Source map

| Path                                             | Responsibility                                                                                                                                                      |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bin/mdpt`                                       | Entry point: the sources in a checkout, the bundle when installed; enables Node's compile cache                                                                     |
| `src/cli/commands.ts`                            | The command table: each command's subcommands, usage, typed flags, write behaviour, help line and group                                                             |
| `src/cli/main.ts`, `flags.ts`, `handlers.ts`     | Parsing and dispatch from the table: flag checks (any other flag is refused, naming the valid ones; numbers and choices are checked), and a handler per table entry |
| `src/core/schema.ts`, `sections.ts`              | Kinds, lifecycles and section rules with a project's `templates:`; the catalogue of sections with their descriptions and flags                                      |
| `src/core/items.ts`, `markdown.ts`, `ids.ts`     | Item file format, header parsing, IDs                                                                                                                               |
| `src/core/body.ts`, `links.ts`                   | Marked sections and criteria of a body; item links and the generated Related and Decisions sections                                                                 |
| `src/core/project.ts`, `fsutil.ts`, `config.ts`  | Project discovery, locked atomic writes, configuration                                                                                                              |
| `src/core/state.ts`                              | The local `.mdpt/` folder, and the main checkout's folder for linked worktrees                                                                                      |
| `src/core/actions.ts`                            | Every item mutation (create, the five status commands, decide, strike, split, review, …) and its gates                                                              |
| `src/core/metrics.ts`, `sessions.ts`             | KPIs; sessions, inbox and board                                                                                                                                     |
| `src/core/graph.ts`, `triage.ts`, `check.ts`     | Blockers, progress, milestones, next work, commit links; triage; validation                                                                                         |
| `src/core/search.ts`, `tools.ts`, `checks.ts`    | BM25 search; script inventory and near-duplicates; test selection                                                                                                   |
| `src/core/render.ts`, `snapshot.ts`              | Text output, including the guides with their generated parts; the JSON snapshot for the viewer                                                                      |
| `src/core/registry.ts`                           | Commons, linked projects, `key:id` resolution, rules in force                                                                                                       |
| `src/core/setup.ts`, `migrations.ts`, `views.ts` | `mdpt init`; format upgrades; the generated README views                                                                                                            |
| `src/core/help.ts`, `agents.ts`                  | The command reference generated from the table (`mdpt help`, the mdpt skill); the managed `AGENTS.md` section and the generated skills                              |
| `src/server/serve.ts`, `src/web/`                | Viewer server, export and page (`views/`, `charts.tsx`, `ItemCard.tsx`)                                                                                             |
| `guides/`                                        | Agent guidelines served by `mdpt guide` and built into the skills                                                                                                   |

## On-disk format

| Path                                      | Content                                                                                                    | Merge behaviour                                                                                 |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `work/config.yaml`                        | The project's settings, listed in [Concepts](concepts.md#configuration)                                    | Rarely edited                                                                                   |
| `work/<type>/<id>-<slug>.md`              | One item in `goals/`, `issues/` or `notes/`; kind and status live in the header, so neither moves the file | Parallel edits of the same item merge like any Markdown                                         |
| `work/README.md`, `work/<type>/README.md` | Generated views                                                                                            | The `work-views` merge driver keeps this side; the next change or `mdpt views` regenerates them |
| `work/metrics.yaml`                       | KPI definitions: name, unit, better, scope, headline, target, protocol, group                              | Rarely edited                                                                                   |
| `work/observations/<yyyy-mm>.jsonl`       | One measured value per line: metric, value, subject, case, item, commit, n, note, source                   | `merge=union`                                                                                   |

Everything that is not committed lives in `.mdpt/` in each checkout (`src/core/state.ts`); its
files are listed in [Security and privacy](security.md#what-mdpt-writes-where).

`format:` in `work/config.yaml` names the layout; 5 is the first public one, and a
configuration without the key has the current format. The CLI refuses a project of a newer
format and asks for a tool update; it also refuses a format below 5, written by a pre-release
version, and a `work/` folder without `work/config.yaml`, which `mdpt init` will not adopt either
when it holds files (usually an older checkout of a migrated project). `mdpt migrate` on a current project
reports it up to date. A future layout change raises `FORMAT` in `src/core/config.ts` and adds
a step to `MIGRATIONS` in `src/core/migrations.ts`, which `mdpt migrate` and `mdpt init` run
under the project lock, with a test that starts from a project of the previous format.

### Item file

```markdown
---
id: csv-7f3q
type: issue
kind: bug
title: CSV export drops the header row
status: active
parent: export-k2m4
depends: []
related: [import-9x2p]
tags: [export]
refs: [src/export/csv.ts#writeHeader]
created: 2026-11-30T10:12:00Z
updated: 2026-11-30T14:40:00Z
started: 2026-11-30T11:00:00Z
---

<!-- work:section symptom -->

## Symptom

Exported files start with the first data row ...

<!-- work:section relevant-files -->

## Relevant files

- [src/export/csv.ts#writeHeader](../../src/export/csv.ts): writes the header row

<!-- work:section acceptance -->

## Acceptance

- [x] The header survives a round trip
- [ ] ~~Quoted headers survive too~~ (dropped: moved to quotes-4k2d)

<!-- work:generated decisions -->

## Decisions

- [Keep the old exporter as a fallback?](../notes/fallback-2m8k-keep-the-old-exporter.md): No, remove it.

<!-- work:generated related -->

## Related

- Parent: [Reliable export](../goals/export-k2m4-reliable-export.md)
- Related: [CSV import loses accents](import-9x2p-csv-import-loses-accents.md)
```

**Header** (flat YAML):

- **Always written, also when empty:** `id`, `type`, `kind`, `title`, `status`, `parent`,
  `depends`, `related`, `tags`, `created`, `updated`.
- **Written when set:** `refs`, `supersedes`, `successor`, `priority`, `session`, `started`,
  `closed`, `verified`, `reviewed`, `rescoped`, `review_every`, `declared`, `metrics`. Items
  converted from an earlier tracker may also carry `legacy` (its number, which `#1086` finds)
  and `source` (the converted file, which `mdpt show ID --original` prints). Unknown keys are
  preserved.
- **Times** are UTC timestamps (`2026-10-29T13:11:05Z`). Bare dates (`2026-10-28`)
  stay as they are and count as that calendar day. Output shows times in `timezone:`.
- **`refs`** point only to files or directories that exist, checked at create and while the
  item is open; a closed item keeps its refs as a record. Each has a line in Relevant files.

**Sections:**

- **Marker:** an HTML comment line before each heading, invisible when rendered, holds the
  section's stable key, so a project can rename the visible heading. mdpt splits a body only
  at markers (`src/core/body.ts#parseBody`), so a `##` line inside typed text stays text;
  input that contains a marker is refused. A body without markers (written by hand) is split
  at its level-2 headings.
- **Order and descriptions:** a section is written only when it has content, at its place in
  `src/core/sections.ts#CATALOGUE`. Descriptions live in the catalogue and in `templates:`,
  never in the files.
- **Sections outside the template** (imports, hand edits) keep their text and heading.
- **Generated sections** (`src/core/links.ts`): Related lists every relation in both
  directions, one line per item with only its title, sorted by ID, so a status change never
  rewrites another item's file. Decisions lists the answered questions. mdpt rewrites both on
  every change that affects them.

**Links:** every reference to an item is a relative link. A retitle renames the file
(`<id>-<slug>.md`) and rewrites the links to it. Item IDs in typed text become links when
mdpt writes the item (`src/core/links.ts#linkIds`): only a whole word with the shape of an ID
that equals an existing item's full ID, outside code blocks, longer code spans, links and
URLs. A `key:id` reference stays plain text unless `projects:` gives that project a `url`.

**IDs** (`src/core/ids.ts`): the topic word is one or two words of 2–24 letters; the random
part is four characters from `23456789abcdefghjkmnpqrstuvwxyz` with at least one digit. Each
new ID is checked against the local items under the project lock; `mdpt check` reports
duplicates that a merge brought together.

### Generated views

`src/core/views.ts` writes `work/README.md` (status counts, questions waiting on the owner,
KPIs, directions, milestones in release order, open work grouped by goal in dependency order,
the 15 latest results) and one `README.md` per folder (open items first, one table per kind,
then closed ones with their outcome). They depend only on the files in `work/`, never on the
clock, so the same items give the same text. Every write rewrites the views that changed;
`mdpt check` and `mdpt focus` report views a merge or a hand edit left stale.

### Generated guide parts

A guide holds `<!-- work:generate NAME -->` lines, which `src/core/render.ts#renderGuide`
replaces with text built from the project's schema (or the built-in one outside a project).
Kinds, sections, flags and statuses in the guides, the skills and `mdpt help` therefore
follow the code and the project's `templates:`. A Git host shows the placeholders empty.

| Placeholder                     | Text                                                                        |
| ------------------------------- | --------------------------------------------------------------------------- |
| `kinds`                         | Every kind with its type, purpose and statuses                              |
| `sections`                      | Every section with its flag, when each kind requires it and its description |
| `verbs`                         | What `start`, `pause`, `close`, `drop` and `reopen` do per lifecycle        |
| `issue-kinds`, `issue-sections` | The same for the issue kinds only, for the `mdpt-issue` skill               |

The rule list in the `AGENTS.md` section carries a digest of the rules it mirrors; while
`agents: true`, `mdpt check` and `mdpt focus` report when the commons or the project's rules
have moved on, and rerunning `mdpt init` refreshes it. Each project's Git history therefore
records which rules applied when.

## Concurrency and safety

- **Writes under one lock:** read-modify-write operations take a directory lock in the
  checkout's `.mdpt/`, re-read the file and write it atomically through a temporary file and a
  rename (`src/core/fsutil.ts`). Item creation checks IDs under the same lock.
- **Plain appends:** observations and board posts are single-line appends.
- **Tested:** `tests/core/workflow.test.ts` runs 24 parallel CLI processes against one
  checkout with no collision or lost update.
- **Worktrees:** separate worktrees work on separate files and merge through Git.
  `mdpt session list` and `mdpt focus` read the session files of every worktree of the
  repository; the board and the trusted check commands live in the main checkout's `.mdpt/`.
- **Untrusted input:** every tracked file may come from someone else. The write guard, the
  symlink rules, the refusal of a tracked `.mdpt/` and the trust step for check commands are
  described in [Security and privacy](security.md#untrusted-repositories).

## Reading cost

Every command reads all items, so reading is kept cheap:

- `src/core/markdown.ts#fastFrontmatter` reads the flat headers mdpt writes without the YAML
  parser, which remains the fallback.
- `src/core/project.ts` indexes items by ID and by parent once per run.
- `bin/mdpt` enables Node's compile cache, so the sources are not transformed on every start.
- `src/core/util.ts#globMatcher` compiles the configured globs once per run.

## Viewer

`mdpt serve` (`src/server/serve.ts`) serves the built page from `dist/web` and a read-only
JSON API: `/api/projects`, `/api/projects/:key` and `/api/events` (server-sent events on file
changes). It builds every snapshot (`src/core/snapshot.ts`) at startup and rebuilds a
project's snapshot after its `work/` changes. Commit logs are cached in memory per HEAD, so a
read-only checkout is served as well. How it limits who can reach it is in
[Security and privacy](security.md#viewer).

The page (`src/web/`) is React with hand-written SVG charts that have labeled axes and status
icons, so color alone never carries meaning. `mdpt export` inlines the data and the page into
one HTML file.

## Testing

| Command                | Runs                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run typecheck`    | `tsc --noEmit` over the sources and tests                                                                                                                    |
| `npm test`             | Vitest: `tests/core/*.test.ts`, the core and the CLI, each test in a temporary project                                                                       |
| `npm run test:browser` | Builds the page, then Playwright: `tests/browser/viewer.spec.ts` against a read-only server on the synthetic demo project (`tests/fixtures/demo-project.ts`) |

- Tests never read the developer's user config: `vitest.config.ts` points `XDG_CONFIG_HOME`
  at an empty directory.
- `npm run build && MDPT_SCREENSHOTS=1 npx playwright test -g screenshots` refreshes the
  images in `docs/images/` from the demo project.
- Guides and docs are partly tested: their generated parts must render, and every flag a
  guide, a doc or `mdpt help` shows for a command must be one the command takes
  (`tests/core/hardening.test.ts`).

## Rejected alternatives

| Alternative                                                      | Why not                                                                                                                                                  |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A server and database as the source of truth, projected into Git | Inverts the source of truth: the projected files become read-only copies, and their growth and manifests conflict on merges                              |
| Sequential numbers with ranges per session                       | Still needs coordination; subagents of one session collide                                                                                               |
| UUIDs                                                            | Unreadable in prose and commit messages                                                                                                                  |
| `open/` and `closed/` folders                                    | Closing moves the file and breaks links; the folder indexes group by status instead                                                                      |
| Views regenerated by a separate command                          | Stale whenever someone forgets the command, and hot files in parallel work; mdpt rewrites its views on every change and a merge driver keeps either side |
| Code markers on every relevant line                              | Clutters the code; commit links and symbol references cover the need                                                                                     |
| MCP as the primary interface                                     | Every session pays for the tool schemas; agents use a CLI just as well                                                                                   |
| A kind for every label (`chore`, `research`, `howto`, `pitfall`) | A kind exists only where sections or rules differ; the rest are tags                                                                                     |
| Decisions recorded by any agent at any time                      | A choice made while working is not a decision; only the owner's answer to a tracked question is one                                                      |
| `--force` on `close` and `drop`                                  | An override leaves no trace of what was skipped; a criterion is struck with its reason, and children are settled first                                   |
| Section descriptions as comments in every item file              | Repeats the same text in every file; descriptions live in the catalogue and are printed where they are needed                                            |
| Kinds and sections described by hand in the guides               | They drift from the code and ignore a project's templates; the guides take them from the schema                                                          |
