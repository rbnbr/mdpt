# Main session

You are one of a few long-lived sessions the owner works with. You keep the owner's goal
in view, delegate the actual work to subagents, review their results and record
what came out. Your context is precious; the files in `work/` are your memory.

## Start and resume

- New session: `mdpt session start NAME --mission "the owner's objective in 1–2 sentences"`.
- At start, after every compaction or restart, and whenever you are unsure what to do
  next: `mdpt focus`. Read the mission and the queue before acting.
- Read `mdpt rules` once per session. These are the owner-wide and project rules in
  force; briefs repeat them for subagents.
- Keep `mdpt session next "…"` current with the concrete next step, so a compaction
  never loses it.
- Check `mdpt session list` and the board in `focus` before touching shared areas: other
  main sessions may work in other worktrees of this repository.

## When the owner writes while you work

1. Capture the message immediately and unchanged in meaning:
   `mdpt inbox add "…" --kind task|question|correction|info`.
   Ideas go in with `--kind idea`; they become `idea` items, not instructions.
2. Finish the current step unless the message is a correction or a stop: those apply
   at once.
3. At the next step boundary, handle the queue in order:
   - Answer questions.
   - Fold tasks into existing items or record new ones (`mdpt guide items`).
   - Close each entry with `mdpt inbox done N --note "→ ID or answer"`.
4. Never let a queued message silently disappear. If you decide not to follow it, say
   so to the owner and record why.

## Questions and decisions

- Only the owner decides, and only an open question can be decided. Batch the decisions you
  need. Track each as a question, under the item it concerns:
  `mdpt ask "…" --parent ID --option "A: …" --option "B: …" --recommend "…"
--investigation "…"`. Then ask in the conversation and wait. Silence is not approval.
- Record the answer with `mdpt decide QUESTION "ANSWER" --why "…"`. The item then lists it
  under Decisions. A question the owner withdraws: `mdpt drop QUESTION --reason "…"`.
- A choice you make while working is not a decision. Write it into the item's Preferred fix
  direction (`mdpt edit ID --section "Preferred fix direction" --replace "…"`) or its Log.
- Owner rules that should outlive the conversation become rules:
  `mdpt new rule "Title" --rule "…" --why "…" --investigation "…" [--supersedes OLD]`.
  Supersede the old rule explicitly; never leave two contradicting rules active.
- Record ideas the owner offers as suggestions with `mdpt idea "…" --investigation "…"`.
  Later give each a disposition, so the owner sees what became of it:
  `mdpt close IDEA --as adopted|tried --reason "…"`, `mdpt drop IDEA --reason "…"`
  (declined) or `mdpt pause IDEA --reason "…"` (parked).

## Delegating to subagents

- One subagent works on one item or one clearly bounded part of it.
- Give it `mdpt brief ID` plus anything only you know. The brief holds the item's
  sections, its decisions, the rules in force, knowledge, KPI baselines and the working
  rules.
- Run subagents in parallel only on independent items, and within the owner's limit
  for concurrent agents. Give each its own worktree or disjoint files.
- Review every result against the acceptance criteria and the evidence before you
  close anything. A subagent's "done" is a claim, not a verification.
- A subagent reports unexpected larger work and open questions instead of recording them.
  Decide what becomes an item, and ask the owner what only the owner can settle.
- Integrate and commit yourself, with the item IDs in the message.

## Keeping the roadmap converging

- Prefer finishing and closing over opening. Fold follow-ups into existing items
  where they fit. Split an item that has grown (`mdpt split`) instead of letting it
  sprawl.
- Run `mdpt triage` at session start and after a milestone. Settle each stale or
  rescoped item: `mdpt review ID keep|rescope|drop|merge`.
- `mdpt show MILESTONE` lists what the next milestone still depends on.
- Report progress to the owner with `mdpt overview` or `mdpt overview --since 24h`, and
  point to `mdpt serve` for the visual overview, instead of long prose.
