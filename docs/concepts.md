# mdpt concepts

This page explains the words mdpt uses and how its parts fit together. The
[README](../README.md) covers installing and a first project; the [design](design.md)
covers how mdpt is built; [Security and privacy](security.md) covers what it writes where.

## People and sessions

- **Owner:** the person who decides what the project does. Only the owner answers questions
  and sets rules; agents and other contributors propose.
- **Session:** a long-lived working context with a **mission** (what it is for), a **next
  step** and an **inbox**. Usually it is one main agent conversation; a person working alone
  can use one too, or none. Sessions are optional: every command works without one.
  `mdpt session start NAME --mission "…"` creates one and makes it the default of this
  checkout; `--session NAME` or `MDPT_SESSION` picks another. Session files are local and
  never committed by default.
- **Main session and subagents:** a main session talks to the owner and delegates bounded
  work to **subagents**, short-lived agents that each work on one item. mdpt never starts,
  steers or messages either; it gives them state and rules.
- **Focus:** `mdpt focus` prints one short screen: the session's mission and next step, its
  active items, queued owner messages, open questions, other sessions and warnings. It is
  what to read at the start, after a restart or compaction, and before choosing the next
  step.
- **Inbox:** owner messages that arrive while a session is busy. `mdpt inbox add "…" --kind
task|question|correction|info|idea` queues one; `mdpt inbox done N --note "…"` settles it.
  An `idea` becomes an idea item at once, as a suggestion rather than an instruction.
- **Board:** short notices between the sessions and worktrees on one machine ("GPU busy
  until 18:00"): `mdpt board add "…" --topic gpu`, read with `mdpt board` and in `focus`.
- **Brief:** `mdpt brief ID` prints a self-contained prompt for a subagent: the item's
  sections and decisions, the rules in force, related knowledge, KPI baselines, where to
  look and the working rules.

## Items

An **item** is one Markdown file in `work/goals/`, `work/issues/` or `work/notes/`. Its
**type** says what it is, its **kind** selects its sections and its statuses:

- **goal** types set where the project is going: `goal` (an outcome with exit criteria),
  `direction` (an ongoing focus, reviewed every few days) and `milestone` (a release or
  checkpoint that depends on the items it needs).
- **issue** types are work: `task`, `feature`, `bug` and `experiment`.
- **note** types are knowledge: `note`, `idea`, `question` and `rule`.

`mdpt template` lists every kind with its purpose and statuses, `mdpt template KIND` one
kind's sections, and `mdpt guide items` the rules for working with them. A kind exists only
where its sections or rules differ; any other label is a **tag** (`--tags pitfall`). A
project can change the built-in kinds or add its own under `templates:` in
`work/config.yaml` ([Configuration](#configuration)).

Items link to each other through their header: `parent` (the goal an item serves),
`depends` (hard blockers, inherited by children) and `related` (a plain cross-reference).

### IDs

An ID is a topic word and four random characters: `csv-7f3q`. mdpt derives the word from
the title (a `Topic:` prefix, else the first telling word after the leading verb: "Speed up
the report export" gives `report`); `--word` sets one or two words instead. The random part
makes parallel writers safe without coordination. Any unique prefix works, as in Git:
`mdpt show csv`. Another project's item is `key:id`.

### Sections and gates

An item's body is a list of **sections** (Goal, Symptom, Investigation, Acceptance,
Outcome, …). Each kind says which sections it has and when each must be filled: at
**create**, at **start** or at **close**. A required section may hold only a reason, for
example why no full investigation was done. `mdpt new KIND "Title"` takes one flag per
section (`--goal`, `--symptom`, `--accept`, …); `mdpt template KIND` lists them.

Three commands are **gated**, and refuse with the missing sections and what belongs in each:

| Command                                 | Refused while                                                                                                                                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mdpt new` (also `idea`, `ask`, `note`) | a section required at create is empty; a `feature` or `bug` has no ref; a `direction` has no review interval                                                                                            |
| `mdpt start` (and `new … --start`)      | a section required at create or start is empty                                                                                                                                                          |
| `mdpt close`                            | a section required at any stage is empty, the outcome is missing, a criterion is neither ticked nor struck, no criterion is ticked, a child is still open, or a milestone still depends on an open item |

The other status commands need no sections: `pause` needs a reason and the next step (an idea
only the reason), `drop` a reason, `decide` the answer and `--why`, and `reopen` nothing.
There is no `--force`. An item that lacks a required section, such as a part created by
`mdpt split` or a file written by hand, stays usable; `mdpt show ID` and `mdpt check` name what it
lacks before its next start or close.

**Criteria** are the checkboxes of Acceptance (issues) or Exit criteria (goals and
milestones). `mdpt tick ID N` marks one as met; `mdpt strike ID N --reason "…"` strikes one
that cannot be met, which then counts neither as open nor as met.

**Generated sections:** Related (both directions of every relation) and Decisions (the
item's answered questions) are written by mdpt; never edit them.

### Statuses

Five commands move every kind through its lifecycle: `start`, `pause`, `close`, `drop` and
`reopen`; `decide` closes a question. What each does to each kind (a dropped rule is
superseded, a paused idea is parked, …) is listed by `mdpt guide items`. Statuses change only
through these commands, never with `mdpt set`.

### Questions, decisions and rules

- **Question:** a decision the owner has to make, recorded under the item it concerns with
  at least two options and a recommendation: `mdpt ask "…" --parent ID --option "A: …"
--option "B: …" --recommend "…" --investigation "…"`.
- **Decision:** the owner's answer to an open question, recorded with
  `mdpt decide QUESTION "ANSWER" --why "…"`. The item's Decisions section lists it. A choice
  an agent makes while working is not a decision; it goes into the item's Preferred fix
  direction or its Log.
- **Rule:** a standing instruction (`mdpt new rule "…" --rule "…" --why "…"
--investigation "…"`). `mdpt rules` lists the rules in force; a new rule replaces an old
  one with `--supersedes OLD`.
- **Idea:** a suggestion, not an instruction. It ends adopted, tried, declined or parked,
  so the owner sees what became of it.

### Milestones and the roadmap

A milestone `depends` on the goals and issues it needs (`mdpt set MILESTONE depends+=ID`);
they keep their thematic parent. It is reached when everything it depends on is resolved and
its exit criteria are ticked. Milestones follow each other through their own dependencies,
which gives the release order. `mdpt show MILESTONE` lists what is still open.

mdpt rewrites **generated views** on every change, so the Git host shows the state without
the tool: `work/README.md` is the roadmap (status counts, questions waiting on the owner,
KPIs, milestones in release order, open work by goal, recent results), and each folder's
`README.md` lists its items, open ones first. Never edit them by hand; `mdpt views`
regenerates them after a merge.

![Roadmap: milestones, goals with their issues, blockers and progress](images/viewer-roadmap.png)

### Hygiene

- `mdpt triage` lists items that need attention: stale active, paused or open items, ideas
  without a disposition, open questions, overdue direction reviews, children of a rescoped
  parent, dependencies on dropped items and goals ready to close.
- `mdpt review ID keep|rescope|drop|merge` settles each one.
- `mdpt check` validates the files: headers, links, cycles, references, required sections,
  generated views and skills, budgets and documentation drift.

### Code references

Items cite code as `path#Symbol`, never with line numbers, which drift. **Refs**
(`--ref "src/export/csv.ts#writeHeader=writes the header row"`) point to files that
exist, each with its reason in Relevant files. Commits that mention an item ID link the item
to the files they changed; `mdpt show ID` lists them.

## KPIs

A **KPI** is a metric defined once in `work/metrics.yaml`
(`mdpt kpi define ID --name "…" --unit … --better lower|higher`) and measured many times.
Each **observation** is one line in `work/observations/YYYY-MM.jsonl` with its value,
**subject** (what was measured, such as a model or a build), **case** (on what, such as a
dataset) and the item that produced it. `null` records "not measured". **Headline** metrics
appear on the overview, **groups** keep separate tracks apart, and `mdpt kpi compare ID`
shows the latest value per subject and case. An item's **delta** compares its latest value
with the last one before the item started. `mdpt guide research` covers experiments and
research cycles.

## Shared knowledge

- **Commons:** an mdpt project of its own that holds the rules and notes shared by all of a
  user's projects. A project uses the commons named by `commons:` in its
  `work/config.yaml`, else the one in the user config `~/.config/mdpt/config.yaml`, else
  none. `mdpt rules`, `focus` and `brief` include its rules; a project overrides one for
  itself with a superseding rule (`--supersedes commons:ID`), and `mdpt promote ID` moves a
  project's rule or note into the commons. The [README](../README.md#commons) shows how to
  create one.
- **Linked projects:** `projects:` in `work/config.yaml` names related projects by key. Their
  items resolve as `key:id` in `show`, `brief` and `check`, `mdpt search --all` searches them,
  and the viewer lists them.

```mermaid
flowchart LR
  commons["commons (user config)<br/>shared rules and notes"]
  a["Project A work/"] -- "rules, brief, search --all" --> commons
  b["Project B work/"] -- "rules, brief, search --all" --> commons
  a -- "key:id, search --all" --> b
  a -- "promote" --> commons
```

## How agents learn mdpt

Agent integration is opt-in: plain `mdpt init` writes none of it.

| Layer                                                     | What the agent gets                                                                                                                                               | Needs `mdpt` installed?                                                                         |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `AGENTS.md` section (`mdpt init --agents`)                | The workflow in a few lines, how to install mdpt, and the rules in force, one line each                                                                           | No: Codex reads `AGENTS.md`; Claude Code reads it through a `CLAUDE.md` containing `@AGENTS.md` |
| Skills (`mdpt init --skills`) for Claude Code and Codex   | `mdpt`: the workflow and the command list; `/mdpt-issue`: investigate and draft one issue, or work on one; `/mdpt-plan`: pick, plan and implement the next issues | No, for reading them                                                                            |
| `mdpt guide`, `mdpt template`, `mdpt rules`, `mdpt brief` | The full [guides](../guides/index.md), the sections of each kind, the full rule text, prompts for subagents                                                       | Yes                                                                                             |
| Files in `work/`                                          | Everything, as Markdown, YAML and JSONL                                                                                                                           | No for reading; yes for safe writes                                                             |

Both choices are kept in `work/config.yaml` (`agents: true`, `skills: true`), and every later
`mdpt init` refreshes the files. `mdpt check` and `mdpt focus` report when they are older than
the tool or than the project's rules and templates.

## The viewer

`mdpt serve [DIR…]` starts a read-only local web page on `http://127.0.0.1:3000` for one or
more projects, and updates it live when files change. Its views are Portfolio, Overview,
Roadmap, Timeline (with the convergence curve), KPIs (series, comparison table and a Pareto
scatter), Knowledge and Health. An item card shows the outcome first and what the item still
lacks. The page works in light and dark mode and down to a phone's width. `mdpt export`
writes the same page as one offline HTML file, by default `.mdpt/overview.html`.

Screenshots of the synthetic demo project used by the tests:

![Roadmap with an item card: a required section still empty, a struck criterion, relations](images/viewer-item.png)
![Knowledge: open questions, rules, notes and ideas, filtered by kind and tag](images/viewer-knowledge.png)
![KPIs with the Pareto scatter](images/viewer-kpis.png)
![Timeline in dark mode](images/viewer-timeline-dark.png)
![An item on a phone](images/viewer-item-mobile.png)

## Configuration

`work/config.yaml` documents itself: `mdpt init` writes it with a comment on every key. The
keys:

| Key              | Meaning                                                                                                                                                                                                                                                                                                                                                                                       | Default                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `format`         | Version of the `work/` layout, written by `mdpt init`; 5 is the first public one                                                                                                                                                                                                                                                                                                              | the current format                       |
| `name`, `key`    | Project name; short key for `key:id` references                                                                                                                                                                                                                                                                                                                                               | folder name                              |
| `mission`        | One or two sentences: what the project is for                                                                                                                                                                                                                                                                                                                                                 | –                                        |
| `timezone`       | Time zone for dates in views, CLI output and the viewer: `local` or an IANA name such as `Europe/Berlin`                                                                                                                                                                                                                                                                                      | `local`                                  |
| `agents`         | `mdpt init` writes and refreshes the `AGENTS.md` section, which Codex and Claude Code read                                                                                                                                                                                                                                                                                                    | `false`                                  |
| `skills`         | `mdpt init` writes and refreshes the skills `mdpt`, `mdpt-issue` and `mdpt-plan`                                                                                                                                                                                                                                                                                                              | `false`                                  |
| `sessions`       | Where session files live: `local` (`.mdpt/sessions/`) or `commit` (`work/sessions/`, committed with the owner's messages; see [Security and privacy](security.md#owner-messages-stay-local))                                                                                                                                                                                                  | `local`                                  |
| `budgets`        | `itemKB` (item body), `outcomeLines`, `docKB` (living documents), `fileKB` (files under `work/`); `mdpt check` warns above them                                                                                                                                                                                                                                                               | 8, 8, 60, 512                            |
| `stale`          | Days before `mdpt triage` flags an item: `activeDays`, `pausedDays`, `openDays`, `ideaDays`, `proposedDays` (open questions)                                                                                                                                                                                                                                                                  | 7, 14, 45, 14, 3                         |
| `wip.perSession` | Active items per session; `0` or `none` switches the limit off                                                                                                                                                                                                                                                                                                                                | `2`                                      |
| `scripts`        | Globs of the scripts `mdpt tools` inventories                                                                                                                                                                                                                                                                                                                                                 | `scripts/**`, `tools/**`, `bin/**`       |
| `docs`           | Living documents (`path`, `covers`: the code globs they describe, optional `budgetKB`); `mdpt check` reports drift                                                                                                                                                                                                                                                                            | none                                     |
| `search`         | Globs of the files `mdpt search` searches besides items                                                                                                                                                                                                                                                                                                                                       | `README.md`, `AGENTS.md`, `docs/**/*.md` |
| `checks`         | Test commands per path (`name`, `tier`: `quick` or `full`, `paths`, `run`) for `mdpt checks`; they run only after a person trusted them                                                                                                                                                                                                                                                       | none                                     |
| `projects`       | Linked projects: `key: PATH`, or `key: { path: PATH, url: URL }` to make their item references clickable                                                                                                                                                                                                                                                                                      | none                                     |
| `commons`        | The commons for this project: a path, or `none`; unset uses the user config's                                                                                                                                                                                                                                                                                                                 | unset                                    |
| `templates`      | Changes to the built-in kinds and the project's own kinds, per kind: `like: KIND` or `type`, `lifecycle` (new kinds only), `purpose`, `refs: required`, and `sections`, each with `heading`, `description`, `required` (`create`, `start`, `close` or `optional`), `after`, `checkboxes`, `min`, or `false` to remove it; `mdpt check` reports mistakes and `mdpt template` prints the result | none                                     |

The user config `~/.config/mdpt/config.yaml` (or `$XDG_CONFIG_HOME/mdpt/config.yaml`) has one
key, `commons:`, the default commons of all your projects. It lives outside every
repository, so projects carry no paths of your machine.
