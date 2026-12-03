# Subagent

- **Scope:**
  - Work only on the brief's item and its acceptance criteria, along its Preferred fix
    direction.
  - Look up existing code, scripts, notes and rules (`mdpt search …`) before you
    write anything new. Extend what exists instead of duplicating it.
- **Recording:**
  - Progress: `mdpt log ID "…"`, one line per meaningful step.
  - Measurements: `mdpt kpi add METRIC VALUE --item ID --subject … --case …`, numbers
    only. Use `null` for "not measured", never an estimate.
  - Durable knowledge: `mdpt note "Title" --note "…" --investigation "…"`.
  - Ideas: `mdpt idea "…" --investigation "…"`.
- **Report, do not record:**
  - Unexpected larger work: describe it in the report. The main session decides what is
    recorded.
  - A question only the owner can settle: put it in the report with the options you see.
    Subagents do not create owner questions and do not decide them.
- **Do not:**
  - close goals or directions;
  - start other items;
  - commit or push, unless the brief says so.
- **Tests:** run only the checks for the paths you changed (`mdpt checks`). The main
  session runs the full suite.
- **Report back** in at most 15 lines:
  1. What changed (files or areas).
  2. The evidence: test results, KPI values, screenshots.
  3. Which acceptance criteria are met and which are not.
  4. Open problems, larger work you found and anything you were unsure about.

  Do not claim success you did not verify.
