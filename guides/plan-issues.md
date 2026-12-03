# Planning the next issues

The owner asked to plan the next work. Take open issues from the roadmap to an implemented
result in three steps, each gated by the owner: agree on **which** issues, then on **how** to
build them, then implement. Nothing is edited before the implementation plan is approved;
keeping the roadmap in order runs alongside.

## 1. Pick what to work on

1. **Plan without edits.** Enter your client's plan mode if it has one.
2. **Read the state:** `mdpt overview`, `mdpt list --tree`, `mdpt list --kind milestone`,
   `mdpt next --limit 10` and `mdpt triage`; `mdpt show ID` for the candidates. The roadmap
   is in `work/README.md`.
3. **Follow the earliest open milestone:** `mdpt show MILESTONE` lists what it still depends
   on. Pick from that; `mdpt next` orders unblocked issues by their priority, then by the
   priority of their goal, then issues of an active goal (`mdpt start GOAL`), then by age.
4. **Assess each candidate:** kind, priority, parent goal, open blockers (a blocked issue
   is not startable), acceptance criteria and Preferred fix direction. Delegate a quick
   read-only look at the code when effort or risk is unclear.
5. **Recommend one to three issues** with their order and a one-line reason each, plus what
   you defer and why. If the roadmap's order is wrong, propose the corrected priority or
   dependency instead of planning around it. Flag anything that needs the owner first,
   such as a secret or an external service.
6. **Track each decision that is needed** as a question under its issue
   (`mdpt ask "…" --parent ID --option "A: …" --option "B: …" --recommend "…"
--investigation "…"`) and ask it together with the pick.
7. **Confirm the pick** with the owner (a question tool if your client has one) and wait.
   Record each answer: `mdpt decide QUESTION "ANSWER" --why "…"`.

## 2. Plan how to build them

8. **Investigate the code, read-only,** starting from each issue's refs and Preferred fix
   direction. Delegate exploration beyond a few files to read-only subagents. Reuse
   existing code (`mdpt search`, `mdpt tools`).
9. **Design the implementation** for the agreed set: per issue the change, the files and
   symbols to touch, the order, how it is verified (`mdpt checks`, tests, manual steps) and
   the documentation to update.
10. **Present the plan** (exit plan mode if you entered it) with the questions it raises,
    tracked as in step 6, and refine it until the owner approves. Silence is not approval.

## 3. Implement the approved plan

11. **Write the plan into the issues:** each issue's part goes into its Preferred fix
    direction (`mdpt edit ID --section "Preferred fix direction" --replace "…"`).
12. **Complete older items first:** `mdpt show ID` names the required sections an issue
    lacks; fill them (`mdpt edit ID --section NAME "…"`) before `mdpt start ID`.
13. Work each issue as `mdpt guide issue` describes: start it, log steps, tick criteria, run
    the mapped checks and close it with evidence.
14. **A deviation from the approved plan** is tracked as a question under the issue and
    answered by the owner before work continues.

## Keep the roadmap in order alongside

- Settle triage findings you came across: `mdpt review ID keep|rescope|drop|merge --note "…"`
  (`--into OTHER` for a merge). Ask the owner again about questions that waited too long.
- Split oversized items with `mdpt split ID "Part" "Part"`; make order explicit with
  dependencies (`mdpt set ID depends+=OTHER`), not with prose.
- Give ideas a disposition: `mdpt close IDEA --as adopted|tried --reason "…"`,
  `mdpt drop IDEA --reason "…"` (declined) or `mdpt pause IDEA --reason "…"` (parked).
- Set priorities only where the owner gave one or a blocker forces it.
