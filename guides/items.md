# Items

The tables of kinds, sections and status changes are generated from the schema in force;
`mdpt guide items` prints this guide complete.

## Kinds

Three types say what an item is: something that sets where the project is going (`goal`),
work (`issue`) or knowledge (`note`). The kind selects the sections and the statuses.

<!-- work:generate kinds -->

- **Tags, not kinds:** anything that changes neither sections nor rules is a tag
  (`--tags cycle`, `--tags pitfall`).
- **Milestones** depend on the goals and issues they need (`mdpt set MILESTONE depends+=ID`);
  those keep their thematic parent. `mdpt show MILESTONE` lists what is open, and
  `mdpt list --kind milestone` lists every milestone in release order.
- **Decisions:** only an open question can be decided, and only the owner decides.
  `mdpt ask "…" --parent ITEM --option A --option B --recommend "…" --investigation "…"`
  tracks the question;
  `mdpt decide QUESTION "ANSWER" --why "…"` records the answer, and the item's Decisions
  section lists it. A choice an agent makes while working is not a decision: it goes into
  Preferred fix direction or the Log. A standing rule is a `rule`
  (`mdpt new rule "Title" --rule "…" --why "…" --investigation "…"`).
- **Project kinds:** `templates:` in `work/config.yaml` changes the sections of a kind or adds
  kinds; `mdpt template` prints the kinds in force.

## Sections

`mdpt new KIND "Title"` takes one flag per section and refuses to create an item while a
section required at create is empty; `mdpt template KIND` prints one kind.
`mdpt show ID` names what an item still lacks before its next start or close.

<!-- work:generate sections -->

## Status changes

Five commands move every kind through its statuses. A dash means the command does not
apply to the kind.

<!-- work:generate verbs -->

- **Gates refuse.** `mdpt new`, `start` and `close` are refused while a section required by
  then is empty; the message names the section and what belongs in it. There is no `--force`.
- **`close`** needs `--outcome`, every criterion ticked or struck with at least one ticked,
  and no open children. `--verified no|partial` marks unverified completion;
  `--successor ID` names the item that continues the work. An idea is closed with
  `--as adopted|tried --reason "…"`.
- **`drop`** needs `--reason`. **`pause`** needs `--reason` and, except for an idea,
  `--next` with the next step. Both are written to the Log.
- **Criteria:** `mdpt tick ID N` when one is met. `mdpt strike ID N --reason "…"` when one
  cannot be met or moved elsewhere; a struck criterion counts neither as open nor as met.
- **Reviews:** `mdpt review ID keep|rescope|drop|merge [--note "…"] [--into OTHER]` for every
  kind. `rescope` needs the note; it flags the item's children for re-checking.

## When to record an issue

Record one for work that outlives the current session, needs coordination, or produces a
result someone will look up later. Work finished within the session needs none: the
commit message is the changelog. Fold follow-ups into existing items where they fit.

## Size

- **Outcome:** at most about 8 lines.
- **Log:** one line per entry, stamped by mdpt with local date and time.
- **Body:** within the project's budget (`budgets.itemKB`; `mdpt check` warns).
- **Detail lives elsewhere:**
  - measurements → KPI observations
  - reusable knowledge → notes
  - long evidence → files outside `work/` that the item links to
- **Split** with `mdpt split ID "part A" "part B"` when one of these holds:
  - the body passes its budget;
  - work continues past a day without converging;
  - the item holds independent hypotheses.

  The parts are created with their titles only and are completed before they start
  (`mdpt show PART` names what is missing). The parent's progress then comes from its
  children.

## References to code

- **Refs** point to files or directories that exist, each with its reason:
  `--ref "src/core/items.ts#parseItem=parses the header"` at create,
  `mdpt set ID "refs+=PATH=REASON"` and `mdpt set ID refs-=PATH` later. A path the work
  will create goes into Scope or Preferred fix direction.
- Reference code as `path#Symbol`, never with line numbers: they drift with every edit.
  `mdpt check` reports references whose file or symbol disappeared.
- Mention the item ID in commit messages. `mdpt show ID` then lists the commits and the
  files they changed: the most reliable map from an item to its code.
- An item ID typed into any section becomes a link when mdpt writes the item.
- Put a marker comment (`mdpt:ID`) only where a rationale comment would be justified
  anyway, for example on a non-obvious, load-bearing choice.

## Fields and relations

- `mdpt set ID priority=high`, `mdpt set ID parent=GOAL`, `mdpt set ID depends+=OTHER`,
  `mdpt set ID kind=bug`. Statuses change only through the five commands and `decide`.
- Dependencies are hard blockers and are inherited by children. `related` is a plain
  cross-reference. The Related section of both items is generated from these fields.
- The roadmap, `mdpt focus`, `mdpt list` and `mdpt show MILESTONE` show the criteria met of
  each item; do not mirror them in a KPI.

## Triage

`mdpt triage` lists the items that need attention:

- active or paused items gone stale;
- open items nobody touched for weeks;
- ideas without a disposition;
- open questions for the owner;
- direction reviews that are due;
- goals whose children are all resolved;
- children of a parent that was rescoped after they were last looked at.

Settle each one with `mdpt review`, or with the status command that applies.
