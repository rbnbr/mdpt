---
name: mdpt
description: "Track goals, issues, questions, ideas, rules, knowledge and KPIs of this repository in work/ with the mdpt CLI. Use at session start, after compaction, when the owner sends a task or idea, before delegating to a subagent, and when closing work or recording measurements."
---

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

| Kind | Type | Used for | Statuses (initial first) |
| --- | --- | --- | --- |
| `goal` | goal | An outcome with exit criteria that groups work. | open, active, paused, done, dropped |
| `direction` | goal | An ongoing focus without an end, reviewed periodically. | active, paused, retired |
| `milestone` | goal | A release or checkpoint. It depends on the items it needs and is never started. | open, done, dropped |
| `task` | issue | Work that changes no product behaviour: migration, cleanup, documentation, operations. | open, active, paused, done, dropped |
| `feature` | issue | A new capability. | open, active, paused, done, dropped |
| `bug` | issue | Behaviour that deviates from the intended one. | open, active, paused, done, dropped |
| `experiment` | issue | A question answered by measurement. | open, active, paused, done, dropped |
| `note` | note | Durable knowledge. | current, outdated |
| `idea` | note | A suggestion, not an instruction. | new, adopted, tried, declined, parked |
| `question` | note | One open question for the owner. | proposed, answered, rejected |
| `rule` | note | A standing rule, listed in AGENTS.md while in force. | active, superseded |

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

## Commands

```text
mdpt — a git-friendly Markdown project tracker (`mdpt guide` for the workflow)

Focus     focus · overview [--since 24h]  (--since: what changed) · next [--limit N]
Sessions  session start NAME [--mission TEXT] · session mission|next TEXT · session note TEXT
          session end · session list · session  (this checkout's session) · inbox [list] [--all]
          inbox add TEXT [--kind task|idea|question|correction|info --title TEXT --investigation TEXT
            --word TOPIC]  (--title, --investigation and --word for an idea)
          inbox done|drop|reopen N… [--note TEXT --item ID] · board add TEXT [--topic]
          board [--since 48h]
Items     new KIND TITLE [--accept TEXT… --option TEXT… --ref PATH=REASON… --parent ID --depends ID
            --related ID --priority --tags --metrics --supersedes ID --review-every DAYS --start --word
            TOPIC --source --body TEXT --body-file FILE|-]  (a flag per section; --accept adds a
            criterion, --option an option of a question, --ref a ref with its reason; --depends
            --related --tags --metrics take comma-separated values and may repeat)
            KIND    goal: goal|direction|milestone · issue: task|feature|bug|experiment ·
                    note: note|idea|question|rule
            section --goal --investigation --scope --direction --fix --symptom --root-cause --hypothesis
                    --protocol --note --idea --question --recommend --why --rule
            (template [KIND] lists a kind's sections, their flags and when each is required)
          idea TEXT --investigation TEXT [--title TEXT]  (new idea with TEXT as its idea; the flags of
            new)
          ask QUESTION --option A --option B --recommend TEXT --investigation TEXT [--title TEXT]  (new
            question; the flags of new)
          note TITLE --note TEXT --investigation TEXT  (new note; the flags of new)
          decide QUESTION "ANSWER" --why TEXT [--answer TEXT]  (the owner's answer to an open question)
          start ID · pause ID --reason TEXT --next TEXT · reopen ID · drop ID --reason TEXT
          close ID --outcome TEXT [--verified yes|no|partial --successor ID --as adopted|tried --reason
            TEXT --why TEXT --into ID --answer TEXT]  (an idea: --as adopted|tried --reason TEXT [--into
            ID]; a question: decide)
          log ID TEXT · tick ID N… [--undo]
          strike ID N… --reason TEXT [--undo]  (a criterion that cannot be met; close needs every
            criterion ticked or struck and no open children)
          edit ID [--] TEXT --section NAME [--replace --body TEXT --body-file FILE|-]  (append to or
            replace one section)
          set ID key=value|key+=value|key-=value…  (parent, priority, depends, related, tags, title,
            kind, review_every, refs+=PATH=REASON; not status)
          split ID TITLE… [--kind KIND] · declare ID  (experiment protocol)
          review ID keep|rescope|drop|merge [--note TEXT --into ID]
          show ID|KEY:ID [--full --original --all]  (--original: the file the item was converted from; a
            milestone: what it depends on, --all adds closed ones)
          list [ID] [--tree --type TYPE --kind KIND --status STATUS --tag TAG --milestone M --parent ID
            --all]  (--tree [ID]: the tree under ID; --session NAME: that session's items)
          search QUERY… [--type issue,doc,script… --status open,active… --limit N --all]  (--all: also
            linked projects and the commons)
          rules · promote ID  (to the commons) · brief ID  (prompt for a subagent)
          commit [-m/--message SUBJECT --body TEXT --body-file FILE|- --trailer "Key: value"… --dry-run]
            (commits work/ only; the subject and body default to a summary of the touched items)
KPIs      kpi [show] [METRIC] [--subject --group G|ungrouped]
          kpi define ID [--name NAME --unit --better lower|higher|none --scope ID|project --headline
            --target N --protocol --group G]  (rerun to change; --group "" clears)
          kpi add METRIC VALUE [--value VALUE --subject --case --item ID --commit SHA --n N --note
            --source --env --t TIME]  (VALUE null: not measured)
          kpi import FILE --set METRIC=/json/pointer… [--subject --case --item ID --commit SHA --n N
            --note --source --env --t TIME]
          kpi compare METRIC [--by subject|case]
Hygiene   triage · check [--quick] · tools [--duplicates --unreferenced]
          checks [--changed --all --base REF --tier quick|full --run --trust]  (the checks for the files
            changed since --base, the default (--changed), or --all)
View      views  (regenerate the README views and the generated sections)
          serve [PROJECT_DIR…] [--port 3000 --host 127.0.0.1 --expose]
          export [PROJECT_DIR…] [--out FILE.html] · snapshot
Setup     init [--name --key --mission --agents --skills]  (rerun to refresh the managed files; --agents
            and --skills switch on the AGENTS.md section and the skills)
          migrate [--dry-run]  (upgrade work/ to this tool's format) · version · guide [TOPIC]
          template [KIND]

Global: --root DIR (project), --session NAME, --json; help (--help), version (--version).
IDs are a topic word and four random characters (csv-7f3q); every creating command derives the
word from the title, --word sets one or two words of up to 24 letters. IDs accept unique prefixes
(csv).
```

If `mdpt` is not on the PATH, install it once per machine (Node 24, https://github.com/rbnbr/mdpt): clone the repository, run `npm ci` and put `bin/mdpt` on the PATH. Generated by `mdpt init` from the mdpt guides; rerun `mdpt init` after updating the tool instead of editing this file.
