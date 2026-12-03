# mdpt working agreement

These instructions apply to everyone who contributes to this repository, people and their
coding agents alike.

## Product direction

- **What mdpt is:** a git-friendly Markdown project tracker. It consists of a CLI,
  central guidelines for agents and a read-only viewer, all working over plain files
  in each project's `work/` directory.
- **What it is for:** a person, or a few long-lived main agent sessions and their
  subagents working concurrently, keeping a project's issues, roadmap, knowledge and KPIs
  in its own repository.
- **What it never does:** create, launch, schedule, message or control agents.
- [Concepts](docs/concepts.md) defines the terms for users, [the design](docs/design.md)
  owns the architecture and file format, [Security and privacy](docs/security.md) what
  mdpt writes where, and [the guides](guides/) the rules served to agents by `mdpt guide`.

## Contributing

- **Pull requests:**
  - Branch from `main` and open a pull request on GitHub. Keep each one to a coherent
    change, readable and proportional to the problem, and say what it changes, why, and
    how you verified it.
  - Open an issue or ask in the pull request first when a change alters the product
    direction, the file format, the dependencies or licensing; maintainers decide those.
- **Dogfooding:**
  - Use mdpt itself for this project: track work in `work/`. Agents run `mdpt focus` at
    the start of a session and after a compaction and follow `mdpt guide main`.
  - Record what works well alongside failures, rejected hypotheses and workflow
    friction.
  - Keep measurements separate from estimates and completed tasks separate from
    verified outcomes.
- **Agents:** subagents do not spawn further agents.
- **Viewer:** `mdpt serve` listens on `127.0.0.1:3000` by default. It is read-only
  and needs no database or container.
- **Commits:** a concise subject and a one-sentence body; mention the ID of the item in
  `work/` that the change concerns, if any.
- **Tests:** follow `mdpt guide tests`.
  - While iterating, run only the affected tests.
  - Before opening or updating a pull request, run `npm run typecheck`, `npm test` and,
    for viewer changes, `npm run test:browser` (once: `npx playwright install chromium`).
- **Documentation:**
  - Keep concise living documentation, with one home per fact.
  - Prefer Mermaid for architecture, tables for comparisons and actual screenshots
    for UI behavior.
  - Mark planned, implemented and verified behavior distinctly.
  - Delete superseded documents instead of archiving them in the tree; Git history
    is the archive.
- **Dependencies:** shipped dependencies must use a license compatible with
  Apache-2.0: MIT, BSD, Apache-2.0, ISC, Zlib, Unicode-3.0 or CC0-1.0. Keep their
  notices in `THIRD_PARTY_NOTICES.md` and never copy third-party source without a
  compatible license and attribution.

<!-- work:begin (managed by `mdpt init`; edit outside these markers) -->
## Project tracker (mdpt)

Goals, issues, questions, ideas, rules, knowledge and KPIs of this repository live in `work/`
and are managed with the `mdpt` CLI (`mdpt help`). If `mdpt` is not on the PATH, install it once per machine (Node 24, https://github.com/rbnbr/mdpt): clone the repository, run `npm ci` and put `bin/mdpt` on the PATH.

- Main sessions: run `mdpt focus` at the start, after a compaction or restart, and before
  choosing the next step; follow `mdpt guide main`.
- Capture owner messages that arrive mid-task with `mdpt inbox add "…"` and handle them at
  the next step boundary; ideas are suggestions (`--kind idea`), not instructions.
- Create items with `mdpt new KIND "Title"` and a flag per section; `mdpt template KIND`
  lists the sections and when each is required (`mdpt guide items`).
- Only the owner decides. Track a needed decision as a question (`mdpt ask`), ask it in the
  conversation and record the answer with `mdpt decide`.
- Delegate with `mdpt brief ID`; subagents work from the brief (`mdpt guide subagent`).
- Before writing code, scripts or docs, look for existing ones (`mdpt search`); run only
  the checks mapped to your changes (`mdpt checks`).
- Close work with `mdpt close ID --outcome "…"` (result plus evidence), record
  measurements with `mdpt kpi add`, and mention item IDs in commit messages.
- Never hand-pick IDs (`--word` sets only their topic word). The README.md files in
  `work/` and the Decisions and Related sections of items are generated: never edit them;
  every mdpt change rewrites them, `mdpt views` after a merge.
<!-- work:end -->
