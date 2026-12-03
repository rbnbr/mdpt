# Documentation, scripts and evidence

## Documentation

- **Kinds of document:**
  - README: what the project is, how to set it up, how to use it.
  - Living design documents: the current system and why.
  - Notes in `work/` (`mdpt note`): knowledge, how-tos, pitfalls.
  - Nothing else unless the owner asks.
- **Keep one home per fact and link to it.**
  - Rewrite and condense affected sections instead of appending patch notes.
  - Delete superseded documents rather than moving them to a legacy folder: Git
    history is the archive.
  - Do not add dated report files to the docs. Results go into KPI observations and
    item outcomes; evidence goes into receipts.
  - An item links the documents and code it concerns as refs
    (`--ref "docs/design.md=describes the format"`); refs point to files that exist.
- **Size budgets:** register living documents in `work/config.yaml` under `docs`, with
  the code paths they describe. `mdpt check` reports a document whose covered code
  changed since its last edit (review it) and one that exceeds its budget (split or
  condense it).
- **Visuals:** prefer diagrams (Mermaid), tables and generated plots to prose. Show
  pending or missing results explicitly; never fake a plot.

## Scripts

- Before writing a script, run `mdpt search …` and `mdpt tools`. Extend an existing
  script rather than adding a near-duplicate; `mdpt tools --duplicates` lists similar
  ones.
- Every kept script starts with a one-line purpose comment or docstring, and is
  referenced from the Makefile, `package.json`, a doc or another script. One-off
  scripts belong in a scratch directory, not in the repository.
- Remove scripts nobody references any more (`mdpt tools --unreferenced`) once you
  have confirmed they are obsolete.

## Evidence

- Commit small receipts that hold only numbers. Keep large or private artifacts
  (recordings, renders, model outputs) outside Git and reference them by path and hash.
- `mdpt check` warns about large files under `work/`.
