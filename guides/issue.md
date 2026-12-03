# One issue

The kinds and sections below are generated from the schema in force; `mdpt guide issue`
prints this guide complete.

The owner reported a problem or asked for a capability (`/mdpt-issue the CSV export drops the header row`),
or named one issue to work on or resolve (`/mdpt-issue close csv-7f3q`). Do exactly that and
nothing else; other work you notice becomes a line in your reply, not a change.

## Investigate and propose a new issue

Investigating never edits code, runs services or fixes anything on the side. Nothing is
recorded before the owner's go-ahead. Fixing is separate work that the owner starts.

1. **Investigate, read-only:** reproduce the bug or trace the gap in the code and find the
   root cause. Delegate anything beyond a few reads to a read-only subagent so the
   investigation does not fill the conversation. Back every claim with evidence: code as
   `path#Symbol`, commands with their output.
2. **Search for overlap** as part of the investigation: `mdpt search "key words"` covers
   open and closed items, docs and scripts. The Investigation section names what was
   searched and what was found. If the issue exists, report it and add to it
   (`mdpt log ID "…"`, or `mdpt reopen ID`) instead of proposing a duplicate.
3. **Choose the kind** from [the draft](#the-draft-kinds-and-sections) below.
4. **Report the draft of the item.** The report is the item as it would be recorded:
   - First the verdict: confirmed, partly true or refuted against the current code. For a
     feature, what exists today and what is asked for.
   - Then the title, the kind, the parent goal and the kind's sections in the order below,
     each with the text it would hold. A required section may hold only the reason why it
     has no more.
   - Then each uncertainty as a question with at least two options and a recommendation.
5. **Wait for the owner's go-ahead.** The owner decides what gets tracked and may change any
   section.
6. **Record it** as agreed, one flag per section:

   ```sh
   mdpt new bug "CSV export drops the header row" --parent GOAL --word csv \
     --symptom "What is observed, with the command and its output" \
     --investigation "What was searched and found; what was checked" \
     --ref "src/export/csv.ts#writeHeader=writes the header row" \
     --fix "The preferred approach, the alternatives rejected, the constraints" \
     --accept "Verifiable criterion" --accept "Another criterion"
   ```

   - Long sections can come from `--body-file FILE` (or `-` for standard input) with
     `## Symptom`-style headings instead of flags.
   - Each remaining uncertainty becomes a question under the issue:
     `mdpt ask "…" --parent ID --option "A: consequence" --option "B: consequence"
--recommend "…" --investigation "…"`. Record the owner's answer with
     `mdpt decide QUESTION "ANSWER" --why "…"`.
   - The ID starts with a topic word (`csv-7f3q`). mdpt derives it from the title;
     pass `--word` with one or two words when that word would not name the topic.
   - One issue is one verifiable outcome. A bigger ask becomes a goal with issues.
   - Put it under the goal it serves (`mdpt list --tree`). Set a priority only when the
     owner gave one.

7. Do not start it unless the owner asked you to.

## The draft: kinds and sections

The kind follows from what is asked:

<!-- work:generate issue-kinds -->

Sections in the order of the report and of the file, with the flag of `mdpt new` and when
each kind needs it (`mdpt template KIND` prints one kind):

<!-- work:generate issue-sections -->

## Work on an issue

1. `mdpt show ID`: it names the sections the issue still lacks. Complete them
   (`mdpt edit ID --section NAME "…"`), then `mdpt start ID`.
2. Work to its acceptance criteria along its Preferred fix direction. Record as you go:
   - `mdpt log ID "…"` per meaningful step;
   - `mdpt tick ID N` per criterion met;
   - `mdpt kpi add METRIC VALUE --item ID` for measurements;
   - `mdpt edit ID --section "Preferred fix direction" --replace "…"` when the approach
     changes. A choice made while working is not a decision; it is written there or in
     the Log.
3. A question only the owner can settle is tracked under the issue (`mdpt ask "…" --parent ID
…`) and asked in the conversation.
4. Run the checks mapped to your changes: `mdpt checks --run`.

## Resolve an issue

- Done: fill what close requires, for a bug `mdpt edit ID --section "Root cause" "…"`, then
  `mdpt close ID --outcome "what came out; evidence (test, KPI, commit, screenshot);
follow-ups"`. Add `--verified no` or `--verified partial` when you could not verify it.
  Commit with the ID in the message.
- Close is refused while a criterion is open. Tick the met ones; strike one that cannot be
  met with its reason: `mdpt strike ID N --reason "…"`.
- Not doing it: `mdpt drop ID --reason "…"`. When the owner decided, say so:
  `--reason "Not planned (owner, DATE): …"`.
- Replaced by another item: `mdpt close ID --outcome "…" --successor OTHER`.
- Waiting: `mdpt pause ID --reason "…" --next "the next step"`.

## Reply

For an investigation: the report from step 4, then the question whether to record it. After
work or a resolution, at most five lines: the ID and title, what changed, the evidence,
anything left open.
