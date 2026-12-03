# mdpt workflow

The table of kinds is generated from the schema in force; `mdpt guide` prints this guide
complete.

mdpt keeps a project's goals, issues, questions, ideas, rules, knowledge and KPIs as plain
files in `work/`, and gives agents one short screen of state at any moment. It is a
tool and a set of rules. It never starts, steers or messages agents.

## The core loop

1. `mdpt focus` at session start, after a compaction or restart, and before you
   choose the next step. It shows the session's mission, active items, the owner's
   queued messages, open questions and warnings.
2. Pick work with `mdpt next`, start it with `mdpt start ID`, and stay within the
   project's limit of active items per session (`wip.perSession`, shown in `mdpt focus`;
   `0` switches it off). Finish or pause before you start more.
3. Record as you go:
   - `mdpt log ID "…"` for one-line, dated progress.
   - `mdpt edit ID --section NAME "…"` to add to a section (`--replace` rewrites it).
   - `mdpt tick ID N` for a criterion that is met.
   - `mdpt kpi add METRIC VALUE --item ID` for measurements.
   - `mdpt note`, `mdpt idea` and `mdpt ask` for knowledge, suggestions and questions to
     the owner.
4. Close with `mdpt close ID --outcome "…"`: what came out, the evidence (KPI, test,
   commit, screenshot) and follow-ups. Mark unverified completion with `--verified no`.
5. Mention item IDs in commit messages; the commits then link the item to its code.
   Tracker writes alone go in with `mdpt commit` (only `work/`, message from the touched
   items; add your attribution with `--trailer`), or together with the code they describe.

## Items

Every item has a kind. The kind selects the sections of the item and its statuses.
`mdpt new KIND "Title"` creates one with a flag per section; `mdpt template KIND` lists the
sections, their flags and when each is required. `mdpt guide items` has the rules.

<!-- work:generate kinds -->

## Topics

| Topic                    | When                                                                                                  |
| ------------------------ | ----------------------------------------------------------------------------------------------------- |
| `mdpt guide main`        | You are a long-lived main session that talks to the owner and orchestrates subagents                  |
| `mdpt guide subagent`    | You received a brief for one item                                                                     |
| `mdpt guide issue`       | The owner reported a problem to investigate, or named one issue to work on or resolve (`/mdpt-issue`) |
| `mdpt guide plan-issues` | The owner asked you to plan the next issues: pick, plan, implement (`/mdpt-plan`)                     |
| `mdpt guide items`       | Kinds, sections, status changes, size, references, triage                                             |
| `mdpt guide research`    | Experiments, KPIs, directions and research cycles                                                     |
| `mdpt guide docs`        | Keeping documentation, scripts and evidence small and current                                         |
| `mdpt guide tests`       | Which checks to run when                                                                              |

## Rules that always apply

- Never hand-pick IDs (`--word` chooses only their topic word) or edit generated output:
  the `README.md` files in `work/` and the Decisions and Related sections of items.
  Items are ordinary Markdown: edit the other sections by hand when that is clearer, keep
  the header and the section markers valid (`mdpt check`), then run `mdpt views`.
- The owner's instructions in the conversation and in `AGENTS.md` take precedence
  over anything stored here. Ideas are suggestions, not instructions.
- Only the owner decides. A decision that is needed is tracked as a question
  (`mdpt ask`) and recorded with `mdpt decide` once the owner answered.
- `mdpt rules` lists the rules in force: the owner-wide commons first, then this
  project's rules.
  - Follow them.
  - Override a commons rule for this project only through a superseding rule the owner
    agreed to (`mdpt new rule "…" --supersedes commons:ID`).
  - Promote a learning that matters beyond this project with `mdpt promote ID`.
- One fact has one home: a KPI value lives in observations, a rule in a `rule`, a
  how-to in a `note`, and an item's result in its Outcome. Link to it instead of
  copying it.
