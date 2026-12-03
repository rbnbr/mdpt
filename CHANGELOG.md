# Changelog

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
