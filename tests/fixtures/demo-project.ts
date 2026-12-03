// Synthetic demo project for the viewer: about ten weeks of goals, milestones, issues, questions,
// rules, ideas, notes, sessions, KPI observations and commits. Every item is created and moved
// through the public functions of src/core/actions.ts, so it respects the creation rules of its
// kind. All content is invented.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as actions from "../../src/core/actions.ts";
import { acceptance } from "../../src/core/items.ts";
import { appendObservation, defineMetric } from "../../src/core/metrics.ts";
import { Project } from "../../src/core/project.ts";
import { addToQueue, changeSession, post, readSessions, resolveQueue, startSession } from "../../src/core/sessions.ts";
import { init } from "../../src/core/setup.ts";

const DAY = 86_400_000;
const SPAN = 70;

type Kind = "goal" | "milestone" | "task" | "feature" | "bug" | "experiment";

interface WorkSpec {
  title: string;
  /** Default: task. */
  kind?: Kind;
  parent?: string;
  created: number;
  /** Goal of the item (Symptom of a bug); the title when left out. */
  goal?: string;
  hypothesis?: string;
  protocol?: string | false;
  investigation?: string | (() => string);
  scope?: string;
  fix?: string;
  /** Root cause of a bug, written just before it is closed. */
  rootCause?: string;
  accept?: string[];
  refs?: [path: string, reason: string][];
  depends?: string[];
  priority?: string;
  tags?: string[];
  metrics?: string[];
  legacy?: string;
  /** Sections outside the template, as Markdown. */
  body?: string;
  start?: number;
  session?: string;
  logs?: [number, string][];
  ticks?: [number, number[]][];
  strike?: [day: number, criterion: number, reason: string];
  pause?: [day: number, reason: string, next: string];
  close?: [number, string, ("yes" | "partial" | "no")?];
  drop?: [number, string];
}

/** Small deterministic pseudo-random generator so every build of the demo is identical. */
function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const PROTOCOL =
  "Frozen field-notes set, scorer v2, WER per case and p95 latency on the reference phone; one arm per variant against the current default; decided on clean WER unless a case regresses by more than 0.3 points.";

export function createDemoProject(dir: string): void {
  const anchor = process.env.MDPT_NOW ? new Date(process.env.MDPT_NOW) : new Date();
  const pinned = process.env.MDPT_NOW;
  /** Day 0 is ten weeks ago; day 70 is the anchor ("today"). */
  const when = (n: number, hours = 0) => new Date(anchor.getTime() - (SPAN - n) * DAY - 3 * 3_600_000 + hours * 3_600_000);
  const iso = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, "Z");
  const at = <T>(n: number, fn: () => T): T => {
    process.env.MDPT_NOW = iso(when(n));
    try {
      return fn();
    } finally {
      if (pinned === undefined) delete process.env.MDPT_NOW;
      else process.env.MDPT_NOW = pinned;
    }
  };

  mkdirSync(dir, { recursive: true });
  const git = (args: string[], env: Record<string, string> = {}) =>
    execFileSync(
      "git",
      ["-c", "user.name=Demo Author", "-c", "user.email=demo@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
      {
        cwd: dir,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, ...env },
      },
    );
  git(["init", "-q", "-b", "main"]);
  const setup = {
    name: "Kestrel",
    key: "kestrel",
    mission:
      "Offline speech transcription for field notes: below 8 % word error rate at a p95 latency under 120 ms on a mid-range phone, with audio never leaving the device.",
    agents: true,
  };
  at(0, () => init(dir, setup));
  // The code the items refer to: refs point only to files that exist.
  const sources: Record<string, string> = {
    "scripts/eval_wer.py": evalScript("Score the frozen test set and print WER per case.", "frozen"),
    "scripts/eval_wer_noisy.py": evalScript("Score only the noisy subset of the test set.", "noisy"),
    "scripts/profile_latency.sh":
      '#!/bin/sh\n# Run the latency harness on the USB-connected reference phone.\nset -eu\nadb shell kestrel-bench --model "$1" --warmup 60 --report p95\n',
    "tools/export_model.py":
      '"""Export a trained checkpoint to the on-device format."""\nimport sys\n\n\ndef main(path: str) -> None:\n    print(f"exporting {path}")\n\n\nif __name__ == "__main__":\n    main(sys.argv[1])\n',
    "src/scorer.py": "# WER scorer\n",
    "src/harness/latency.py": "# harness\n",
    "src/decode/beam.py": "BEAM = 4\n",
    "src/decode/tokenizer.py": "def tokenize(samples):\n    return []\n",
    "src/train/augment.py": "# augment\n",
    "src/quant/int8.py": "# int8\n",
    "src/train/distil.py": "# distil\n",
    "src/stream/chunker.py": "CHUNK_MS = 320\n",
    "src/kernels/fused_attention.c": "/* fused */\n",
    "src/app/crash_log.py": "# crash log\n",
  };
  for (const [file, text] of Object.entries(sources)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }

  const project = Project.open({ root: dir });
  const ids = new Map<string, string>();
  const id = (key: string) => {
    const value = ids.get(key);
    if (!value) throw new Error(`demo: ${key} is not created yet`);
    return value;
  };
  const events: { n: number; seq: number; run: () => void }[] = [];
  const on = (n: number, run: () => void) => events.push({ n, seq: events.length, run });

  /** Goals, milestones and issues, with the sections their kind requires. */
  const work = (key: string, spec: WorkSpec) => {
    const kind = spec.kind ?? "task";
    const isGoal = kind === "goal" || kind === "milestone";
    on(spec.created, () => {
      const investigation = typeof spec.investigation === "function" ? spec.investigation() : spec.investigation;
      const item = actions.newItem(project, kind, spec.title, {
        parent: spec.parent ? id(spec.parent) : undefined,
        depends: (spec.depends ?? []).map(id),
        priority: spec.priority,
        tags: spec.tags,
        metrics: spec.metrics,
        accept: spec.accept ?? [isGoal ? "The goal holds on the frozen test set" : "Result recorded with its evidence"],
        refs: (spec.refs ?? []).map(([file, reason]) => ({ path: file, reason })),
        body: spec.body,
        sections: {
          [kind === "bug" ? "symptom" : "goal"]: spec.goal ?? spec.title,
          hypothesis: spec.hypothesis,
          protocol: kind === "experiment" && spec.protocol !== false ? (spec.protocol ?? PROTOCOL) : undefined,
          investigation:
            investigation ??
            (spec.parent
              ? "Searched the tracker for the title's keywords: no duplicate. The context is in the parent; nothing else was investigated."
              : "Searched the tracker and the repository: nothing covers this yet."),
          scope: spec.scope ?? (kind === "feature" ? "Only what the goal states; no change to the app's screens." : undefined),
          "preferred-fix-direction":
            spec.fix ?? (kind === "feature" || kind === "bug" ? "The smallest change in the referenced module; keep its public interface." : undefined),
        },
      });
      ids.set(key, item.id);
      if (spec.legacy) actions.setFields(project, item.id, [`legacy=${spec.legacy}`]);
    });
    if (spec.start !== undefined)
      on(spec.start, () => {
        // Work can start before its session's file is written later in the story.
        const name = spec.session ?? "main";
        if (!readSessions(project).some((s) => s.name === name)) startSession(project, name);
        actions.start(project, id(key), name);
      });
    for (const [n, text] of spec.logs ?? []) on(n, () => actions.log(project, id(key), text));
    for (const [n, numbers] of spec.ticks ?? []) on(n, () => actions.tick(project, id(key), numbers));
    if (spec.strike) on(spec.strike[0], () => actions.strike(project, id(key), [spec.strike![1]], { reason: spec.strike![2] }));
    if (spec.pause) on(spec.pause[0], () => actions.pause(project, id(key), { reason: spec.pause![1], next: spec.pause![2] }));
    if (spec.close)
      on(spec.close[0], () => {
        // Closing needs every criterion ticked or struck, and a bug its root cause.
        const open = acceptance(project.resolve(id(key))).flatMap((box, i) => (box.done || box.struck ? [] : [i + 1]));
        if (open.length) actions.tick(project, id(key), open);
        if (kind === "bug") actions.editSection(project, id(key), "Root cause", spec.rootCause ?? "Found while reproducing; see the outcome.");
        actions.close(project, id(key), { outcome: spec.close![1], verified: spec.close![2] });
      });
    if (spec.drop) on(spec.drop[0], () => actions.drop(project, id(key), spec.drop![1]));
  };

  // Sessions and the board.
  on(1, () => startSession(project, "eval-setup", "Build a trustworthy evaluation harness"));
  on(21, () => changeSession(project, "eval-setup", (s) => (s.status = "ended")));
  on(45, () => {
    startSession(project, "main", "Drive accuracy and prepare the 0.3 pilot beta");
    changeSession(project, "main", (s) => (s.next = "Decide far-field scope with the owner, then start the onboarding guide"));
  });
  on(48, () => startSession(project, "worker-latency", "Streaming inference and kernel fusion"));
  on(52, () => addToQueue(project, "main", "task", "Look into the battery drain report from the hallway test"));
  on(63, () => addToQueue(project, "main", "question", "Ask the owner whether far-field can wait until 1.0"));
  on(65, () => addToQueue(project, "main", "idea", "Show per-word confidence in the transcript view"));
  on(66, () => resolveQueue(project, "main", [1], "done", "opened as an issue"));
  on(68, () => changeSession(project, "worker-latency", (s) => (s.next = "Re-run fused kernels on the reference phone overnight")));
  on(66, () => post(project, "main", "Pilot recruitment is complete: 12 researchers confirmed.", "beta"));
  on(68, () => post(project, "worker-latency", "Kernel fusion branch rebased; overnight benchmark scheduled.", "latency"));
  on(69, () => post(project, "main", "Please avoid running the latency harness on CI tonight (thermal study).", "ci"));

  // Goals.
  work("gEval", {
    kind: "goal",
    title: "Trustworthy evaluation harness",
    created: 0,
    goal: "Every model change is measured on a frozen test set, per case, before it is merged.",
    investigation: "The first internal numbers came from ad-hoc recordings and could not be reproduced. No harness exists in the repository yet.",
    accept: ["Frozen test set with a recorded hash", "Nightly benchmark for all model variants", "CI gate on WER and latency"],
    start: 1,
    session: "eval-setup",
    ticks: [
      [6, [1]],
      [12, [2]],
      [19, [3]],
    ],
    close: [
      20,
      "Harness complete: frozen 612-utterance set, nightly benchmark for every variant and a CI gate that blocks WER regressions above 0.3 points or latency above 5 %.",
      "yes",
    ],
  });
  work("gAcc", {
    kind: "goal",
    title: "Word error rate below 8 % on field notes",
    created: 2,
    metrics: ["wer"],
    priority: "high",
    goal: "Reach under 8 % WER on clean field notes without regressing noisy or far-field recordings.",
    investigation:
      "The small model with greedy decoding is the only baseline. Field researchers named species names and numbers as the errors that cost them most.",
    scope: "Decoding, training data and distillation. Not included: a larger model than medium, and anything that needs a network connection.",
    accept: ["WER below 8 % on clean", "WER below 12 % on noisy", "No far-field regression versus the baseline"],
    start: 10,
    ticks: [[46, [3]]],
    logs: [[64, "distil-small with LM fusion at 8.9 % clean; the target is within reach."]],
  });
  work("gLat", {
    kind: "goal",
    title: "p95 latency under 120 ms on the reference phone",
    created: 5,
    metrics: ["latency_p95"],
    priority: "high",
    goal: "Interactive transcription: p95 per-chunk latency below 120 ms on the reference phone.",
    investigation: "The baseline measures 142 ms p95. The reference phone is the mid-range device most pilot users carry.",
    accept: ["p95 below 120 ms for the shipped model", "No thermal throttling within 10 minutes"],
    start: 14,
    session: "worker-latency",
    logs: [[65, "distil-small at 118 ms after kernel fusion; small-q8 at 90 ms."]],
  });
  work("gCloud", {
    kind: "goal",
    title: "Cloud fallback transcription",
    created: 8,
    goal: "Offload long recordings to a server.",
    investigation: "Recordings above ten minutes take longer than real time on the reference phone. No server component exists.",
    drop: [18, "conflicts with the offline-only rule"],
  });
  work("gBeta", {
    kind: "goal",
    title: "Pilot with twelve field researchers",
    created: 30,
    priority: "high",
    goal: "Twelve field researchers use Kestrel for two weeks and report problems through an offline-only channel.",
    investigation:
      "Three field stations offered to take part. Nothing in the app collects feedback yet; consent and deletion are required before any recording of third parties.",
    accept: ["Signed Android build", "Consent and deletion flow reviewed", "Onboarding guide", "12 pilot users recruited"],
    ticks: [[66, [4]]],
  });
  work("gDocs", {
    kind: "goal",
    title: "Contributor docs and onboarding",
    created: 40,
    goal: "A new contributor can run the benchmark within an hour.",
    investigation: "The last new contributor needed two days; the setup steps exist only in chat messages.",
    start: 44,
    pause: [55, "beta work takes priority", "finish the setup script once the model download mirror is up"],
  });
  work("gDiar", {
    kind: "goal",
    title: "Speaker diarization",
    created: 50,
    priority: "low",
    goal: "Separate speakers in interviews recorded with one phone.",
    investigation: "Overlapping speech causes 12 % of the errors on noisy recordings (error analysis). No diarization code exists.",
  });

  // Milestones: they depend on what they need and are never started.
  work("m02", {
    kind: "milestone",
    title: "0.2: numbers we can trust",
    created: 0,
    goal: "Every number in a report comes from the frozen test set and the nightly benchmark.",
    investigation: "Checkpoint before any accuracy work starts; it needs only the evaluation harness.",
    depends: ["gEval"],
    accept: ["A report can be reproduced from the KPI log alone"],
    close: [21, "Reached with the evaluation harness: the week-3 report was reproduced from the KPI log by a second person."],
  });
  work("m03", {
    kind: "milestone",
    title: "0.3: pilot beta",
    created: 30,
    goal: "The build the pilot researchers receive: accurate and fast enough for dictation in the field.",
    investigation: "The pilot needs the accuracy and latency goals and the pilot preparations; contributor docs and diarization are not needed for it.",
    depends: ["m02", "gAcc", "gLat", "gBeta"],
    accept: ["Both headline KPIs meet their targets on the release build", "No open bug of high priority"],
  });
  work("m10", {
    kind: "milestone",
    title: "1.0: public release",
    created: 50,
    goal: "A release for every field researcher, with interviews as a supported use.",
    investigation: "Follows the pilot; it adds diarization and the contributor docs, which outside contributors need.",
    depends: ["m03", "gDiar", "gDocs"],
    accept: ["Pilot feedback is resolved or tracked", "Impressum and privacy notice are part of the app"],
  });

  // Directions.
  const direction = (key: string, n: number, title: string, text: string, investigation: string, metrics: string[], reviews: [number, string, string][]) => {
    on(n, () => ids.set(key, actions.newItem(project, "direction", title, { sections: { direction: text, investigation }, metrics, reviewEvery: 14 }).id));
    for (const [day, verdict, note] of reviews) on(day, () => actions.review(project, id(key), verdict, { note }));
  };
  direction(
    "dComp",
    12,
    "Model compression programme",
    "Find the smallest model that meets the accuracy and latency goals. There is no end state: every new model variant reopens the trade-off.",
    "Pruning, quantization and distillation are the candidates; none has been tried on this model family.",
    ["latency_p95", "model_mb"],
    [
      [26, "keep", "pruning and quantization both promising"],
      [40, "rescope", "stop pruning, focus on quantization and distillation"],
      [54, "keep", "distil-small int8 is the front-runner"],
    ],
  );
  direction(
    "dHyg",
    20,
    "Codebase hygiene",
    "Keep scripts, checksums and CI healthy; one sweep per fortnight.",
    "Two WER scripts already overlap and the latency test fails about once in ten CI runs.",
    [],
    [
      [34, "keep", "flaky latency test fixed"],
      [48, "keep", "checksums pinned"],
      [62, "keep", "duplicate WER scripts remain"],
    ],
  );

  // Evaluation harness (imported from an earlier tracker, hence imported numbers).
  work("iTestSet", {
    title: "Freeze the field-notes test set",
    parent: "gEval",
    created: 1,
    legacy: "1",
    accept: ["Hash recorded", "Cases labelled clean / noisy / far-field"],
    start: 2,
    session: "eval-setup",
    ticks: [[6, [1, 2]]],
    close: [
      6,
      "Frozen at 612 utterances (240 clean, 220 noisy, 152 far-field); the SHA-256 is recorded in the reference note and the split is never used for tuning.",
      "yes",
    ],
  });
  work("iScorer", {
    kind: "feature",
    title: "WER scorer with normalisation rules",
    parent: "gEval",
    created: 1,
    legacy: "2",
    goal: "One scorer that every script uses, so that two runs of the same model give the same number.",
    scope: "Numbers, casing and filler words. Not included: punctuation, which the model does not emit yet.",
    refs: [["src/scorer.py", "the scorer every evaluation script imports"]],
    fix: "Normalise both sides before the edit distance; keep the rules in one table so they can be reviewed.",
    accept: ["Agrees with manual scoring on 50 sampled utterances within 0.3 points"],
    start: 3,
    session: "eval-setup",
    close: [8, "Scorer v2 normalises numbers, casing and filler words; agrees with manual scoring on 50 sampled utterances within 0.2 points."],
  });
  work("iNightly", {
    kind: "feature",
    title: "Nightly benchmark job",
    parent: "gEval",
    created: 3,
    legacy: "3",
    depends: ["iScorer"],
    refs: [["scripts/eval_wer.py", "the script the job runs for every variant"]],
    accept: ["Results of every variant and case land in the KPI log"],
    start: 8,
    session: "eval-setup",
    close: [12, "Runs every night for all model variants and cases; results land in the KPI log with source=nightly."],
  });
  work("iGate", {
    kind: "feature",
    title: "CI regression gate on WER and latency",
    parent: "gEval",
    created: 4,
    legacy: "4",
    depends: ["iNightly"],
    refs: [
      ["scripts/eval_wer.py", "produces the WER the gate compares"],
      ["scripts/profile_latency.sh", "produces the latency the gate compares"],
    ],
    accept: ["A merge that raises WER by 0.5 points is blocked", "A merge that raises latency by 10 % is blocked"],
    start: 13,
    session: "eval-setup",
    close: [19, "Gate blocks merges that raise WER by more than 0.3 points or latency by more than 5 % on any case.", "yes"],
  });
  work("iHarness", {
    kind: "feature",
    title: "Latency harness on the reference phone",
    parent: "gEval",
    created: 5,
    legacy: "5",
    refs: [["src/harness/latency.py", "the harness that drives the phone over USB"]],
    accept: ["Run-to-run spread below 3 %"],
    start: 9,
    session: "eval-setup",
    close: [16, "USB-tethered harness reports p50/p95 per chunk; run-to-run spread is 2.1 % after a 60 s warm-up."],
  });

  // Accuracy.
  work("iBase", {
    kind: "experiment",
    title: "Baseline: small model with greedy decoding",
    parent: "gAcc",
    created: 9,
    hypothesis: "The small model with greedy decoding is above 12 % WER on clean field notes, so decoding and training both have room.",
    start: 10,
    close: [12, "Baseline WER 13.9 % clean, 21.5 % noisy, 25.7 % far-field; p95 latency 142 ms. All later experiments compare against these numbers."],
  });
  work("iBeam", {
    kind: "experiment",
    title: "Beam search width sweep",
    parent: "gAcc",
    created: 12,
    goal: "Find the beam width with the best accuracy per millisecond.",
    hypothesis: "A wider beam lowers WER, with diminishing returns beyond width 4 on utterances as short as field notes.",
    protocol: "Widths 1, 2, 4, 8 on the **frozen** set; report WER per case and p95 latency. Adopt the widest beam that costs less than 20 ms p95.",
    accept: ["Sweep widths 1-8", "Record latency cost"],
    body: [
      "## Results",
      "",
      "| width | WER clean | WER noisy | p95 ms |",
      "| --- | --- | --- | --- |",
      "| 1 | 13.9 | 21.5 | 142 |",
      "| 2 | 13.4 | 20.9 | 149 |",
      "| 4 | 13.0 | 20.3 | 160 |",
      "| 8 | 13.0 | 20.2 | 197 |",
      "",
      "Command used:",
      "",
      "```sh",
      "python scripts/eval_wer.py --beam 4 --set frozen",
      "```",
    ].join("\n"),
    start: 14,
    close: [18, "Width 4 cuts WER by 0.9 points at +18 ms p95; width 8 adds nothing. Adopted width 4 as the default.", "yes"],
  });
  work("iAug", {
    kind: "experiment",
    title: "Noise augmentation for training",
    parent: "gAcc",
    created: 15,
    hypothesis: "Training with recorded field noise lowers noisy WER by at least 2 points without hurting clean.",
    start: 20,
    logs: [[24, "First run diverged at lr 3e-4; restarted with warm-up."]],
    close: [30, "Noisy WER fell from 20.3 % to 16.4 % and clean from 13.0 % to 12.4 %; far-field improved 2.4 points. Kept in the default recipe."],
  });
  work("iErr", {
    title: "Error analysis dashboard for noisy cases",
    parent: "gAcc",
    created: 28,
    accept: ["Error classes with their share of all errors"],
    start: 31,
    close: [36, "Top error classes: species names (31 %), numbers (18 %), overlapping speech (12 %). Drives the biasing and diarization work."],
  });
  work("iDistil", {
    kind: "experiment",
    title: "Distil the medium model into small",
    parent: "gAcc",
    created: 32,
    hypothesis: "A small student trained on the medium model's logits closes at least half of the gap between small and medium.",
    start: 36,
    metrics: ["wer"],
    logs: [[40, "Teacher logits cached; student training at 40 %."]],
    close: [44, "distil-small reaches 10.1 % clean WER (-2.3 points versus small) at the same size; latency unchanged. New front-runner for the beta."],
  });
  work("iDereverb", {
    kind: "experiment",
    title: "Far-field dereverberation front end",
    parent: "gAcc",
    created: 22,
    hypothesis: "A dereverberation filter before the encoder lowers far-field WER by 2 points.",
    start: 30,
    drop: [38, "no gain beyond noise augmentation (-0.1 points) at +9 ms latency"],
  });
  work("iAccent", {
    title: "Accent-robust fine-tuning data",
    parent: "gAcc",
    created: 26,
    start: 38,
    pause: [45, "waiting for the licensed accent corpus", "check the licence terms when the corpus arrives, then build the split"],
  });
  work("iFusion", {
    kind: "experiment",
    title: "Shallow fusion with a domain language model",
    parent: "gAcc",
    created: 46,
    goal: "Lower the WER on species names and numbers with a language model trained on field-note text.",
    hypothesis: "A 3-gram domain language model at a fusion weight near 0.3 lowers clean WER by at least 1 point at less than 5 % latency cost.",
    investigation: "The error analysis puts species names at 31 % of all errors. No language model is used in decoding today; beam width 4 is the default.",
    start: 52,
    priority: "high",
    accept: ["Fusion weight sweep", "No latency regression above 5 %", "Per-case WER report"],
    logs: [
      [56, "Weight 0.3 best so far on clean; noisy unchanged."],
      [64, "Tried a 4-gram LM; within noise of the 3-gram."],
      [68, "Latency cost 4 ms; within budget."],
    ],
    ticks: [
      [58, [1]],
      [68, [2]],
    ],
  });
  work("iPunct", {
    kind: "feature",
    title: "Punctuation restoration post-pass",
    parent: "gAcc",
    created: 47,
    priority: "medium",
    refs: [["src/decode/beam.py", "the decoder whose output the post-pass reads"]],
    accept: ["Sentence boundaries correct in 9 of 10 sampled notes"],
  });
  work("iBias", {
    kind: "feature",
    title: "Vocabulary biasing for species names",
    parent: "gAcc",
    created: 47,
    depends: ["iFusion"],
    priority: "high",
    refs: [["src/decode/beam.py#BEAM", "biasing rescores the beam's hypotheses"]],
    accept: ["Species-name errors halved on the frozen set"],
  });

  // Latency.
  work("iProfile", {
    title: "Profile the decoder hot path",
    parent: "gLat",
    created: 14,
    start: 15,
    session: "worker-latency",
    accept: ["Time per decoder stage on the reference phone"],
    close: [20, "62 % of decode time is in attention; a redundant softmax copy costs 14 ms p95. Removed in the same change."],
  });
  work("iWarm", {
    title: "Warm-start model loading",
    parent: "gLat",
    created: 24,
    start: 30,
    close: [34, "Model load moved off the first chunk; first-chunk p95 down by 12 ms on every variant."],
  });
  work("iInt8", {
    kind: "experiment",
    title: "Int8 dynamic quantization",
    parent: "gLat",
    created: 30,
    hypothesis: "Int8 weights cut the model size by two thirds and p95 latency by a quarter at less than 0.5 WER points.",
    start: 36,
    close: [42, "small-q8: 70 MB (-71 %), p95 96 ms, WER +0.3 points. Recommended for release.", "yes"],
  });
  work("iStream", {
    kind: "feature",
    title: "Streaming chunked inference",
    parent: "gLat",
    created: 40,
    goal: "Transcribe while the user speaks: partial results per chunk instead of one result per recording.",
    scope: "The decoder and the latency harness. Not included: the transcript view, which only displays what the decoder emits.",
    investigation:
      "Whole-recording decoding makes latency grow with the recording. The profile shows attention as the hot path, so chunks must reuse the encoder state.",
    refs: [
      ["src/stream/chunker.py", "splits the audio into chunks with look-ahead"],
      ["src/harness/latency.py", "has to measure per chunk instead of per recording"],
    ],
    fix: "Fixed-size chunks with a short look-ahead and a carried encoder state. Rejected: voice-activity segmentation, which stalls on long sentences.",
    start: 48,
    session: "worker-latency",
    accept: ["Chunk size sweep", "Stable partial results", "Latency harness integration", "WER parity with offline mode"],
    ticks: [
      [54, [1]],
      [60, [3]],
    ],
    logs: [
      [52, "320 ms chunks with 80 ms look-ahead look best."],
      [62, "Partial results flicker on long words; investigating."],
    ],
  });
  work("iFuse", {
    kind: "experiment",
    title: "Fuse attention kernels",
    parent: "gLat",
    created: 56,
    depends: ["iProfile"],
    hypothesis: "One fused attention kernel saves at least 8 ms p95 with numerically identical outputs.",
    start: 58,
    session: "worker-latency",
    logs: [[66, "Fused kernel: -9 ms on distil-small, numerically identical outputs."]],
  });
  work("iQ4", {
    kind: "experiment",
    title: "4-bit weight quantization for the medium model",
    parent: "gLat",
    created: 50,
    hypothesis: "The medium model at 4 bits stays below 9.5 % clean WER and fits into 250 MB.",
    start: 55,
    session: "worker-latency",
    close: [60, "medium-q4: 212 MB, WER 9.2 % clean (+0.4), p95 212 ms. Too slow for the default but a good opt-in for accuracy."],
  });
  work("iThermal", {
    title: "Thermal throttling study",
    parent: "gLat",
    created: 56,
    priority: "medium",
    accept: ["p95 over 15 minutes of continuous decoding, per variant"],
  });
  work("iMmap", {
    title: "Memory-mapped weights",
    parent: "gLat",
    created: 49,
    depends: ["iStream"],
    investigation: () =>
      `Loading copies the weights into memory once per process. Worth doing only after ${id("iStream")}, which changes how the encoder state is kept.`,
    accept: ["Peak memory of distil-small below 400 MB"],
  });

  // Compression programme.
  work("iPrune", {
    kind: "experiment",
    title: "Structured pruning trial",
    parent: "dComp",
    created: 16,
    hypothesis: "Removing 30 % of the attention heads costs less than 0.5 WER points.",
    start: 22,
    drop: [36, "pruning 30 % of heads lost 2.1 WER points; quantization gives more for less"],
  });
  work("iQat", {
    kind: "experiment",
    title: "Quantization-aware training",
    parent: "dComp",
    created: 43,
    priority: "high",
    hypothesis: "Training with simulated int8 weights recovers the 0.3 WER points that dynamic quantization costs.",
    // The protocol is fixed before the first run; until then the item cannot be started.
    protocol: false,
  });
  work("iOldPhones", {
    title: "Compare int8 and fp16 on older phones",
    parent: "dComp",
    created: 43,
    start: 45,
    accept: ["p95 of both formats on a 2019 phone"],
    close: [50, "On 2019-era phones int8 is 1.9x faster than fp16 with identical WER; fp16 only wins on devices with an NPU."],
  });

  // Pilot.
  work("iAndroid", {
    title: "Package the signed Android build",
    parent: "gBeta",
    created: 41,
    depends: ["iStream"],
    priority: "high",
    accept: ["Build installs on the reference phone", "Signature verified by a second person"],
  });
  work("iCrash", {
    kind: "feature",
    title: "Offline-only crash log export",
    parent: "gBeta",
    created: 33,
    priority: "high",
    tags: ["privacy"],
    scope: "A file the researcher exports and sends by hand. Not included: any upload.",
    refs: [["src/app/crash_log.py", "writes the crash log that the export packages"]],
    accept: ["The export contains no audio and no transcript text"],
  });
  work("iConsent", {
    title: "Pilot consent form and data deletion flow",
    parent: "gBeta",
    created: 35,
    tags: ["privacy"],
    start: 62,
    accept: ["Consent text reviewed", "Delete-all-recordings button", "Export of own transcripts"],
    ticks: [[67, [2]]],
  });
  work("iGuide", {
    title: "Beta onboarding guide",
    parent: "gBeta",
    created: 38,
    accept: ["A pilot user records and exports a note without help"],
  });
  work("iRecruit", {
    title: "Recruit 12 pilot researchers",
    parent: "gBeta",
    created: 34,
    start: 52,
    accept: ["12 confirmed researchers"],
    close: [66, "12 researchers from three field stations confirmed; two backups on the waiting list."],
  });

  // Docs.
  work("iArch", {
    title: "Architecture overview with diagrams",
    parent: "gDocs",
    created: 41,
    start: 44,
    close: [50, "One-page overview with a pipeline diagram and the evaluation flow; linked from the README."],
  });
  work("iSetup", {
    title: "Contributor setup script",
    parent: "gDocs",
    created: 42,
    start: 47,
    pause: [55, "blocked on the model download mirror", "point the script at the mirror and time a fresh setup"],
  });
  work("iGloss", {
    title: "Glossary of audio terms",
    parent: "gDocs",
    created: 46,
  });

  // Hygiene.
  work("iTokCrash", {
    kind: "bug",
    title: "Tokenizer crash on empty audio",
    parent: "dHyg",
    created: 24,
    goal: "Transcribing a recording shorter than 100 ms raises `IndexError: list index out of range` in the tokenizer instead of returning an empty transcript.",
    investigation: "Reproduced with a zero-length WAV file. No earlier report; the nightly benchmark has no empty recordings.",
    refs: [["src/decode/tokenizer.py#tokenize", "raises on an empty sample list"]],
    fix: "Return an empty token list for empty input; do not pad, which would invent audio.",
    accept: ["Empty and sub-100 ms inputs return an empty transcript", "Regression test"],
    rootCause: "The tokenizer reads the first frame before it checks the length; an empty sample list has no first frame.",
    start: 25,
    close: [27, "Empty and sub-100 ms inputs now return an empty transcript; regression test added."],
  });
  work("iFlaky", {
    kind: "bug",
    title: "Flaky latency test on CI",
    parent: "dHyg",
    created: 33,
    goal: "The latency test fails about once in ten CI runs with p95 above the limit, although the code did not change.",
    investigation: "Failures cluster on runners that had just finished another job. The harness itself is stable on the reference phone.",
    refs: [["src/harness/latency.py", "the harness the CI test calls"]],
    fix: "Make the measurement independent of the runner's state; rejected: raising the limit, which would hide real regressions.",
    accept: ["Zero failures in 40 consecutive runs"],
    rootCause: "The runners scale the CPU frequency down between jobs; the first chunks of a run are measured at the low frequency.",
    start: 35,
    close: [39, "The test now pins the CPU governor and retries once; zero flakes in 40 runs."],
  });
  work("iChecksum", {
    title: "Pin model artefact checksums",
    parent: "dHyg",
    created: 42,
    start: 44,
    accept: ["The loader refuses an artefact whose checksum differs"],
    close: [46, "All released artefacts have SHA-256 pins; the loader refuses mismatches."],
  });
  work("iDupScripts", {
    title: "Remove duplicate WER scripts",
    parent: "dHyg",
    created: 61,
    priority: "low",
    accept: ["One WER script with a case filter"],
  });

  // Later and unparented work.
  work("iDiarSurvey", {
    title: "Survey diarization approaches",
    parent: "gDiar",
    created: 51,
    accept: ["Three approaches compared on memory and accuracy"],
  });
  work("iBattery", {
    kind: "bug",
    title: "Battery drains while the app is idle",
    created: 66,
    priority: "high",
    goal: "After the hallway test the reference phone lost 11 % charge in one hour with Kestrel open but not recording; the same phone loses 2 % with the app closed.",
    investigation: () =>
      `Reported from the hallway test of ${id("iStream")}. Not reproduced on the emulator. The system battery view attributes the drain to Kestrel's audio session; no earlier report in the tracker.`,
    refs: [["src/stream/chunker.py", "keeps the audio session open between chunks"]],
    fix: "Release the audio session when no recording is running. Rejected: a timer that closes the app, which would lose the transcript on screen.",
    accept: [
      "Idle drain below 3 % per hour on the reference phone",
      "No audio session is held after a recording ends",
      "Idle drain measured on the 2019 phone too",
    ],
    strike: [68, 3, "the 2019 test phone was retired; older devices are covered by the int8/fp16 comparison"],
  });
  // The beta must not ship with this bug.
  on(66, () => actions.setFields(project, id("m03"), [`depends+=${id("iBattery")}`]));
  work("iAudioLib", {
    title: "Upgrade the audio decoding library",
    created: 39,
    start: 41,
    logs: [[44, "New version changes the resampler defaults; needs a benchmark run."]],
  });

  // Ideas in every state.
  const idea = (key: string, n: number, title: string, text: string, disposition?: [day: number, status: string, reason: string, into?: string]) => {
    on(n, () =>
      ids.set(
        key,
        actions.newItem(project, "idea", title, { sections: { idea: text, investigation: "Not investigated: recorded as it came up, so it is not lost." } }).id,
      ),
    );
    if (!disposition) return;
    const [day, status, reason, into] = disposition;
    on(day, () => {
      if (status === "declined") actions.drop(project, id(key), reason);
      else if (status === "parked") actions.pause(project, id(key), { reason });
      else actions.close(project, id(key), { as: status, reason, into: into ? id(into) : undefined });
    });
  };
  idea("ideaEmb", 58, "Speaker embeddings for diarization", "Reuse the encoder's hidden states as speaker embeddings.");
  idea("ideaCache", 40, "Cache decoder states across utterances", "Most field notes continue the previous sentence; reuse the decoder state.");
  idea("ideaEnsemble", 30, "Distil from an ensemble of teachers", "Average the logits of medium and a noise-robust medium.", [
    44,
    "adopted",
    "folded into the distillation experiment",
    "iDistil",
  ]);
  idea("ideaServer", 10, "Server-side transcription for long recordings", "Send recordings over 10 minutes to a server.", [
    18,
    "declined",
    "conflicts with offline-only",
  ]);
  idea("ideaRoomSim", 18, "Synthetic noisy data from a room simulator", "Generate reverberant speech instead of recording it.", [
    30,
    "tried",
    "helped noisy but not far-field",
  ]);
  idea("ideaConfidence", 48, "Phoneme-level confidence display", "Shade uncertain words in the transcript.", [52, "parked", "after the beta"]);

  // Rules, including a supersede chain.
  const rule = (key: string, n: number, title: string, why: string, options: { tags?: string[]; supersedes?: string } = {}) =>
    on(n, () =>
      ids.set(
        key,
        actions.newItem(project, "rule", title, {
          sections: { rule: `${title}.`, why, investigation: "Stated by the owner in the conversation; no conflicting rule in force." },
          tags: options.tags,
          supersedes: options.supersedes ? [id(options.supersedes)] : undefined,
        }).id,
      ),
    );
  rule("ruleFrozen", 4, "The frozen test set is never used for tuning", "Tuning on the test set inflates every reported number.", { tags: ["evaluation"] });
  rule("ruleOffline", 8, "Offline-only: audio never leaves the device", "Field recordings contain personal data of third parties (GDPR).", {
    tags: ["privacy"],
  });
  rule("rulePerCase", 15, "Report WER per case, never pooled only", "Pooled numbers hid a far-field regression in week 2.", { tags: ["evaluation"] });
  rule("ruleFp16", 22, "Ship the fp16 small model", "Simplest export path for the first internal build.", { tags: ["release"] });
  rule("ruleInt8", 43, "Ship the int8 small model", "71 % smaller and 1.5x faster at +0.3 WER points.", { tags: ["release"], supersedes: "ruleFp16" });
  rule(
    "ruleDistil",
    61,
    "Ship distil-small int8 by default, medium-q4 as opt-in",
    "Best point on the WER/latency front that meets the latency goal; medium-q4 serves accuracy-first users.",
    { tags: ["release"], supersedes: "ruleInt8" },
  );

  // Questions for the owner: open ones wait, an answered one is a decision of its parent.
  const question = (
    key: string,
    n: number,
    title: string,
    spec: {
      parent?: string;
      text: string;
      options: string[];
      recommend: string;
      answer?: [day: number, answer: string, why: string];
      reject?: [number, string];
    },
  ) => {
    on(n, () =>
      ids.set(
        key,
        actions.newItem(project, "question", title, {
          parent: spec.parent ? id(spec.parent) : undefined,
          options: spec.options,
          sections: {
            question: spec.text,
            recommendation: spec.recommend,
            investigation: "No earlier question or rule settles this; the facts are in the question.",
          },
        }).id,
      ),
    );
    if (spec.answer) on(spec.answer[0], () => actions.decide(project, id(key), spec.answer![1], spec.answer![2]));
    if (spec.reject) on(spec.reject[0], () => actions.drop(project, id(key), spec.reject![1]));
  };
  question("qCloud", 17, "Allow a cloud fallback for long recordings?", {
    parent: "gCloud",
    text: "Long recordings are slow on device. May they be sent to a server when the user agrees?",
    options: ["Allow with consent: faster, but audio leaves the device", "Never: slower, and the offline promise holds"],
    recommend: "Never.",
    reject: [18, "contradicts the offline-only rule"],
  });
  question("qChunk", 50, "Use 320 ms chunks as the streaming default?", {
    parent: "iStream",
    text: "The chunk size fixes the latency floor and how much context the encoder sees. Which size ships as the default?",
    options: [
      "160 ms: lowest latency, WER +0.9 points",
      "320 ms with 80 ms look-ahead: WER +0.2 points",
      "640 ms: offline accuracy, but too slow to feel live",
    ],
    recommend: "320 ms with 80 ms look-ahead.",
    answer: [
      53,
      "Yes: 320 ms chunks with 80 ms look-ahead.",
      "The sweep shows the best accuracy per millisecond there, and the pilot users dictate short notes.",
    ],
  });
  question("qFlicker", 63, "Show partial results that may still change?", {
    parent: "iStream",
    text: "Partial results flicker on long words. Show them as they come, or hold a word back until it is stable?",
    options: ["Show at once, greyed until stable: feels live, but text changes under the reader", "Hold back by one chunk: stable text, 320 ms later"],
    recommend: "Show at once, greyed until stable.",
  });
  question("qFarField", 63, "Drop far-field support from the 0.3 beta?", {
    parent: "gBeta",
    text: "Far-field WER is still 18 % and the pilot users mostly dictate close to the phone.",
    options: ["Keep far-field, delay the beta by two weeks", "Ship without far-field, revisit for 1.0"],
    recommend: "Ship without far-field and collect far-field recordings during the pilot.",
  });
  question("qRam", 68, "Require 2 GB of free RAM?", {
    text: "medium-q4 needs 1.6 GB at peak. Should the app refuse to load it on smaller phones?",
    options: ["Require 2 GB", "Fall back to distil-small automatically"],
    recommend: "Fall back automatically.",
  });

  // Notes; what used to be a note kind or a one-off decision is a tag.
  const note = (key: string, n: number, tags: string[], title: string, text: string, outdated?: [number, string]) => {
    on(n, () =>
      ids.set(
        key,
        actions.newItem(project, "note", title, { tags, sections: { note: text, investigation: "Checked against the existing notes: not recorded before." } })
          .id,
      ),
    );
    if (outdated) on(outdated[0], () => actions.drop(project, id(key), outdated[1]));
  };
  note(
    "nBeam",
    18,
    ["learning", "decoding"],
    "Beam width beyond 4 does not help on short utterances",
    "Field notes average 6 s; width 8 only helps above 20 s utterances.",
  );
  note(
    "nBeamDefault",
    18,
    ["decision", "decoding"],
    "Beam width 4 is the default",
    "Decided after the width sweep: width 4 for every variant; the latency budget of each variant includes it.",
  );
  note(
    "nThermal",
    57,
    ["pitfall", "latency"],
    "The reference phone throttles after six minutes of decoding",
    "Run latency benchmarks with a 2 minute cool-down between variants, or p95 drifts up by 8-12 %.",
  );
  note(
    "nHarness",
    17,
    ["howto", "latency"],
    "Run the latency harness locally",
    "1. Connect the reference phone over USB.\n2. Run `scripts/profile_latency.sh distil-small`.\n3. Read p95 from the summary line: `grep -o $'p95\\t[0-9]*' run.log` (costs $$ nothing; `$&` is literal).",
  );
  note(
    "nTestSet",
    6,
    ["reference", "evaluation"],
    "Test set composition and hash",
    "| case | utterances |\n| --- | --- |\n| clean | 240 |\n| noisy | 220 |\n| far-field | 152 |\n\nSHA-256 `3f1c…9a2e` (synthetic).",
  );
  note("nPlots", 25, ["preference"], "Owner prefers plots over tables in reports", "Lead with a chart; put the table below it.");
  note("nFp16", 23, ["howto", "release"], "Export the fp16 model", "Use `tools/export_model.py --fp16`.", [43, "the release now ships int8"]);

  // Run all events in time order.
  events.sort((a, b) => a.n - b.n || a.seq - b.seq);
  for (const event of events) at(event.n, event.run);

  // KPIs.
  at(9, () => {
    defineMetric(project, {
      id: "wer",
      name: "Word error rate",
      unit: "%",
      better: "lower",
      headline: true,
      target: 8,
      group: "accuracy",
      protocol: "Frozen field-notes set, scorer v2, per case",
    });
    defineMetric(project, {
      id: "latency_p95",
      name: "p95 latency",
      unit: "ms",
      better: "lower",
      headline: true,
      target: 120,
      group: "speed",
      protocol: "Reference phone, 60 s warm-up, per chunk",
    });
    defineMetric(project, {
      id: "model_mb",
      name: "Model size",
      unit: "MB",
      better: "lower",
      group: "footprint",
    });
    defineMetric(project, {
      id: "coverage",
      name: "Test coverage",
      unit: "%",
      better: "higher",
      headline: true,
      target: 85,
      group: "quality",
    });
  });
  const rand = random(7);
  const noise = (value: number, spread: number) => value * (1 + (rand() - 0.5) * 2 * spread);
  const round = (value: number, digits = 1) => Number(value.toFixed(digits));
  /** Clean WER, latency and size of each model variant on day n (undefined before it exists). */
  const variants: Record<
    string,
    {
      from: number;
      wer: (n: number) => number;
      lat: (n: number) => number;
      mb: number;
    }
  > = {
    tiny: {
      from: 10,
      wer: (n) => 19 - (n >= 18 ? 0.8 : 0) - (n >= 30 ? 0.7 : 0),
      lat: (n) => (n >= 34 ? 38 : 41),
      mb: 39,
    },
    small: {
      from: 10,
      wer: (n) => 13.9 - (n >= 18 ? 0.9 : 0) - (n >= 30 ? 0.6 : 0),
      lat: (n) => 142 + (n >= 18 ? 18 : 0) - (n >= 20 ? 14 : 0) - (n >= 34 ? 12 : 0),
      mb: 244,
    },
    medium: {
      from: 20,
      wer: (n) => 9.6 - (n >= 30 ? 0.6 : 0) - (n >= 50 ? 0.2 : 0),
      lat: (n) => (n >= 34 ? 410 : 430),
      mb: 769,
    },
    "small-q8": {
      from: 42,
      wer: (n) => 12.7 - (n >= 60 ? 0.2 : 0),
      lat: (n) => (n >= 58 ? 90 : 96),
      mb: 70,
    },
    "distil-small": {
      from: 44,
      wer: (n) => 10.1 - (n >= 56 ? 0.2 : 0),
      lat: (n) => (n >= 58 ? 118 : 128),
      mb: 244,
    },
    "medium-q4": { from: 60, wer: () => 9.2, lat: () => 212, mb: 212 },
    "stream-small": {
      from: 52,
      wer: (n) => (n >= 62 ? 11.6 : 12.0),
      lat: (n) => (n >= 62 ? 74 : 79),
      mb: 246,
    },
  };
  const caseFactor = (kase: string, n: number) => (kase === "clean" ? 1 : kase === "noisy" ? (n >= 30 ? 1.32 : 1.55) : n >= 30 ? 1.66 : 1.85);
  const latFactor: Record<string, number> = {
    clean: 1,
    noisy: 1.03,
    "far-field": 1.05,
  };
  const cases = ["clean", "noisy", "far-field"];
  const observe = (n: number, hours: number, row: Parameters<typeof appendObservation>[1]) => appendObservation(project, { ...row, t: iso(when(n, hours)) });

  for (const [subject, v] of Object.entries(variants))
    observe(v.from, 1, {
      metric: "model_mb",
      subject,
      value: v.mb,
      source: "export",
    });
  for (let n = 10; n < SPAN; n += 3) {
    for (const [subject, v] of Object.entries(variants)) {
      if (n < v.from) continue;
      for (const kase of cases) {
        observe(n, 2, {
          metric: "wer",
          subject,
          case: kase,
          value: round(noise(v.wer(n) * caseFactor(kase, n), 0.012)),
          source: "nightly",
        });
        observe(n, 2, {
          metric: "latency_p95",
          subject,
          case: kase,
          value: round(noise(v.lat(n) * latFactor[kase]!, 0.02), 0),
          source: "nightly",
        });
      }
    }
  }
  // Experiment runs tagged with their item: these produce the per-item KPI deltas.
  const tagged = (key: string, n: number, subject: string, wer: number, lat: number) => {
    for (const kase of cases) {
      observe(n, 4, {
        metric: "wer",
        subject,
        case: kase,
        item: id(key),
        value: round(wer * caseFactor(kase, n)),
      });
      observe(n, 4, {
        metric: "latency_p95",
        subject,
        case: kase,
        item: id(key),
        value: round(lat * latFactor[kase]!, 0),
      });
    }
  };
  tagged("iBeam", 17, "small", 13.0, 160);
  tagged("iAug", 29, "small", 12.4, 146);
  tagged("iDistil", 43, "distil-small", 10.1, 128);
  tagged("iInt8", 41, "small", 12.7, 96);
  tagged("iFusion", 66, "distil-small", 8.9, 122);
  tagged("iFuse", 66, "distil-small", 9.9, 109);
  tagged("iStream", 63, "stream-small", 11.6, 74);
  for (let n = 7; n <= 70; n += 7) {
    observe(n, 1, {
      metric: "coverage",
      subject: "core",
      value: round(52 + (n / SPAN) * 32 + (rand() - 0.5) * 2),
      source: "ci",
    });
    observe(n, 1, {
      metric: "coverage",
      subject: "app",
      value: round(31 + (n / SPAN) * 31 + (rand() - 0.5) * 2),
      source: "ci",
    });
  }

  // Code history with item IDs in commit messages; the files were written before the first item.
  const commits: [number, string, string[]][] = [
    [3, `Add WER scorer with normalisation rules (${id("iScorer")})`, ["src/scorer.py", "scripts/eval_wer.py"]],
    [16, `Latency harness for the reference phone ${id("iHarness")}`, ["scripts/profile_latency.sh", "src/harness/latency.py"]],
    [18, `Default to beam width 4 (${id("iBeam")})`, ["src/decode/beam.py"]],
    [30, `Noise augmentation pipeline (${id("iAug")})`, ["src/train/augment.py"]],
    [36, `Error analysis notebook for noisy cases ${id("iErr")}`, ["scripts/eval_wer_noisy.py"]],
    [42, `Int8 dynamic quantization export (${id("iInt8")})`, ["tools/export_model.py", "src/quant/int8.py"]],
    [44, `Distilled small model recipe ${id("iDistil")}`, ["src/train/distil.py"]],
    [58, `Streaming chunked decoder, work in progress (${id("iStream")})`, ["src/stream/chunker.py"]],
    [66, `Fused attention kernel behind a flag (${id("iFuse")}, ${id("iStream")})`, ["src/kernels/fused_attention.c"]],
  ];
  for (const [n, message, changed] of commits) {
    const date = iso(when(n, 1));
    git(["add", "--", ...changed]);
    git(["commit", "-q", "-m", message], {
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    });
  }
  // AGENTS.md lists the rules in force, as after a real `mdpt init` rerun.
  at(SPAN, () => init(dir, setup));
  git(["add", "-A"]);
  const date = iso(when(SPAN, 0));
  git(["commit", "-q", "-m", "Record work memory"], {
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  });
}

function evalScript(purpose: string, subset: string): string {
  return `"""${purpose}"""
import json
import sys

from kestrel.scorer import normalise, word_error_rate


def load(path):
    with open(path, encoding="utf-8") as handle:
        return [json.loads(line) for line in handle if line.strip()]


def main(hypotheses_path, references_path):
    hypotheses = load(hypotheses_path)
    references = {row["id"]: row for row in load(references_path)}
    per_case = {}
    for row in hypotheses:
        reference = references[row["id"]]
        if "${subset}" != "frozen" and reference["case"] != "${subset}":
            continue
        errors = word_error_rate(normalise(reference["text"]), normalise(row["text"]))
        per_case.setdefault(reference["case"], []).append(errors)
    for case, values in sorted(per_case.items()):
        print(f"{case}: {100 * sum(values) / len(values):.2f} % over {len(values)} utterances")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
`;
}
