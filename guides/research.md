# Research and KPIs

## Directions, cycles and reviews

- **A research programme** is a `direction` with its review interval and its headline
  metrics: `mdpt new direction "…" --direction "…" --investigation "…" --review-every 30
--metrics METRIC`.
- **A research cycle** is a `goal` with the tag `cycle` under the direction
  (`mdpt new goal "…" --parent DIRECTION --tags cycle …`). Its Goal states the question,
  its Exit criteria say when the question is answered.
- **Closing a cycle** names its evidence-based successor (`--successor ID`), or states
  in the outcome why the work waits for evidence or a decision.
- **Direction reviews** follow the interval and each milestone:
  `mdpt review DIRECTION keep|rescope|drop --note "…"`. The verdict and a KPI snapshot go
  into the direction's Reviews section. `rescope` flags the direction's open children for
  re-checking in `mdpt triage`; `drop` retires the direction once its children are closed
  or dropped.

## Experiments

An `experiment` is an issue kind: `mdpt new experiment "…" --goal "…" --hypothesis "…"
--investigation "…" --accept "…"`.

1. Write the Hypothesis so that a result can refute it.
2. Fix the Protocol before the first run (`mdpt edit ID --section Protocol "…"`): arms and
   baseline, data and cases, metric, decision rule, stop rule and budget. `mdpt start ID`
   is refused without it.
3. Run `mdpt declare ID` before the first run. It timestamps the protocol and logs
   its hash.
4. Never tune parameters on the evaluation data. Results may falsify a design but
   must not choose a value. Keep validation data separate.
5. Run a short smoke test before any long run. Make long runs resumable, check them
   regularly and stop them early on failure.
6. Report every arm, including the failed ones. A rejected hypothesis is a result:
   record it in the outcome and, if it is reusable, as a note
   (`mdpt note "…" --note "…" --investigation "…" --tags learning`).

## KPIs

- Define a metric once:

  ```
  mdpt kpi define ID --name "…" --unit … --better lower|higher \
    [--headline] [--target X] [--scope ITEM] [--protocol "…"] [--group G]
  ```

  Headline metrics appear on the overview.

- Record measured values only:

  ```
  mdpt kpi add ID VALUE --subject CANDIDATE --case DATASET \
    --item ITEM [--n SAMPLES] [--source RECEIPT]
  ```

  Use `null` for "not measured".

- Import a receipt instead of hand-copying values:

  ```
  mdpt kpi import receipt.json --set ID=/json/pointer … --subject … --item …
  ```

- Compare only values from the same protocol. `mdpt kpi compare ID` shows the latest
  value per subject and case.
- An issue's outcome cites its KPI deltas. `mdpt show` computes them against the
  last value before the issue started.
- Keep plots generated from observations (`mdpt serve`). Never maintain result tables
  by hand.
