# Changelog

## 0.1.2 (2026-12-03)

- **npm package:** published as `@rbnbr/mdpt`, because npm refuses the name `mdpt` as too
  similar to existing packages. `npm install -g @rbnbr/mdpt` installs the command `mdpt`;
  the install hint in AGENTS.md and the update hint name the scoped package.

## 0.1.1 (2026-12-03)

Tagged on GitHub but not published to npm, which refused the package name; 0.1.2 is the
same release under the scoped name.

- **npm package:** `npm install -g mdpt` installs the CLI and the viewer prebuilt, with no
  dependencies; `npm update -g mdpt` updates it. A checkout still runs the TypeScript sources.
- **AGENTS.md:** the install hint in the mdpt section names `npm install -g mdpt`.
- **Version:** an installed package's `mdpt version` names the commit it was built from, and a
  project in a newer format asks for `npm update -g mdpt` instead of a `git pull`.
- **Develop:** `npm run install:local` installs a checkout as the global package.
- **Windows:** a checkout with CRLF line ends (Git's `core.autocrlf`) no longer reports
  views, skills or `.gitattributes` as outdated, and `mdpt init` no longer repeats the
  merge rules in `.gitattributes`. Paths print with `/` on every platform, guides keep
  their generated tables, and Git before 2.31 no longer makes every checkout look like a
  linked worktree. The test suite passes on Windows 11.

## 0.1.0 (2026-12-03)

The first public release.

- **Items as Markdown files** in `work/`: goals, directions and milestones; tasks,
  features, bugs and experiments; notes, ideas, questions and rules. Each kind has its
  template, required sections and lifecycle; projects can adjust kinds in
  `work/config.yaml`.
- **CLI** (`mdpt`): create and update items, change statuses through gated commands,
  track owner decisions as questions, record KPIs, search, triage, validate (`mdpt check`)
  and commit `work/` alone (`mdpt commit`).
- **Sessions for agents:** `mdpt focus` shows one short screen of state; owner messages
  queue in a session's inbox and stay local in `.mdpt/`; `mdpt brief` writes a
  self-contained prompt for a subagent.
- **Guides and skills:** on request, `mdpt init --agents` writes an `AGENTS.md` section and
  `mdpt init --skills` skills for Claude Code and Codex (`mdpt`, `/mdpt-issue`,
  `/mdpt-plan`); `mdpt guide` serves the full guides.
- **Generated views:** roadmap and folder indexes as `README.md` files in `work/`, readable
  on any Git host, with a merge driver that keeps merges clean.
- **KPIs:** metric definitions, measured values as append-only JSONL, comparisons and item
  deltas.
- **Viewer:** `mdpt serve`, a read-only local web page with overview, roadmap, timeline,
  KPIs, knowledge and health views; `mdpt export` writes one offline HTML file.
- **Shared knowledge:** a commons project for rules and notes shared by all your projects,
  and `key:id` references between related projects.
