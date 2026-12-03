// Browser checks of the viewer against a synthetic demo project served by `startServer`.
// Set MDPT_SCREENSHOTS=1 to refresh docs/images/viewer-*.png from the same data.
import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as actions from "../../src/core/actions.ts";
import { appendObservation, defineMetric } from "../../src/core/metrics.ts";
import { Project } from "../../src/core/project.ts";
import { init } from "../../src/core/setup.ts";
import { exportHtml, startServer } from "../../src/server/serve.ts";
import type { ExportData } from "../../src/web/data.ts";
import { createDemoProject } from "../fixtures/demo-project.ts";

const NOW = "2026-10-20T16:00:00Z";
const ROOT = path.resolve(import.meta.dirname, "../..");

test.describe.configure({ mode: "serial" });

let dir: string;
let project: Project;
let byKey: Map<string, Project>;
let server: { close: () => void; url: string };

const idOf = (title: string) => {
  const item = project.items().find((i) => i.title.startsWith(title));
  if (!item) throw new Error(`demo item "${title}" not found`);
  return item.id;
};

const card = (page: Page, id: string) => page.locator(`section[aria-labelledby="${id}"]`);

async function open(page: Page, query = "") {
  await page.goto(`${server.url}${query}`);
  await expect(page.locator(".topbar .project-name")).toHaveText("Kestrel");
}

test.beforeAll(async () => {
  if (!existsSync(path.join(ROOT, "dist/web/index.html"))) throw new Error("Build the viewer first: npm run build");
  process.env.MDPT_NOW = NOW;
  dir = mkdtempSync(path.join(os.tmpdir(), "mdpt-viewer-"));
  createDemoProject(dir);
  project = Project.open({ root: dir });
  byKey = new Map([["kestrel", project]]);
  server = await startServer(byKey, 0, "127.0.0.1");
});

test.afterAll(() => {
  server?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test("overview shows counts, headline KPIs, current work and attention", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await open(page);
  await expect(page.getByRole("heading", { level: 1, name: "Kestrel" })).toBeVisible();
  await expect(page.locator(".tile", { hasText: "blocked" }).locator(".tile-value")).toHaveText("3");
  await expect(page.locator(".kpi-card")).toHaveCount(3);
  await expect(page.locator(".kpi-card").first()).toContainText("Word error rate");
  await expect(card(page, "now")).toContainText("Shallow fusion with a domain language model");
  await expect(card(page, "waiting")).toContainText("Drop far-field support from the 0.3 beta?");
  await expect(card(page, "attention")).toContainText("review-due");
  await expect(card(page, "recent")).toContainText("12 researchers from three field stations confirmed");
  // Fits within two screens at the default viewport.
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(2 * 900);
  expect(errors).toEqual([]);
});

test("item card leads with the outcome and shows the sections in template order", async ({ page }) => {
  await open(page, `?i=${idOf("Beam search width sweep")}`);
  const drawer = page.locator(".drawer");
  await expect(drawer.locator(".drawer-title")).toHaveText("Beam search width sweep");
  await expect(drawer.locator(".drawer-meta")).toContainText("issue · experiment");
  const outcome = drawer.getByRole("region", { name: "Outcome" });
  await expect(outcome).toContainText("Width 4 cuts WER by 0.9 points");
  const outcomeBox = await outcome.boundingBox();
  const goalBox = await drawer.getByRole("heading", { name: "Goal", exact: true }).boundingBox();
  expect(outcomeBox!.y).toBeLessThan(goalBox!.y);
  // Template order, then the section the template does not know; Outcome leads and is not repeated.
  await expect(drawer.locator(".drawer-section > h3")).toContainText([
    "Goal",
    "Hypothesis",
    "Investigation",
    "Protocol",
    "Acceptance",
    "Results",
    "Relations",
    "KPI effect",
    "Code",
  ]);
  await expect(drawer.locator(".drawer-section > h3", { hasText: "Outcome" })).toHaveCount(0);
  await expect(drawer.getByRole("region", { name: "Acceptance" }).locator(".checklist li.done")).toHaveCount(2);
  await expect(drawer.getByRole("region", { name: "Results" }).locator("table")).toContainText("WER noisy");
  await expect(drawer.getByRole("region", { name: "Results" }).locator("pre code")).toContainText("eval_wer.py --beam 4");
  await expect(drawer).toContainText("Default to beam width 4");
  await expect(drawer.getByRole("region", { name: "Still required" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("i")).toBeNull();
});

test("item card shows struck criteria, missing sections, relations in both directions and decisions", async ({ page }) => {
  await open(page, `?i=${idOf("Battery drains while the app is idle")}`);
  const drawer = page.locator(".drawer");
  const relations = drawer.getByRole("region", { name: "Relations" });
  const row = (label: string) => relations.locator(".kv", { has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) });

  // A bug: the struck criterion keeps its reason and counts neither as open nor as met.
  const struck = drawer.getByRole("region", { name: "Acceptance" }).locator("li.struck");
  await expect(struck).toHaveCount(1);
  await expect(struck.locator("s")).toHaveText("Idle drain measured on the 2019 phone too");
  await expect(struck).toContainText("struck: the 2019 test phone was retired");
  await expect(struck.getByRole("img", { name: "struck" })).toBeVisible();
  await expect(drawer.getByRole("region", { name: "Acceptance" }).locator(".progress-text")).toHaveText("0/2");
  // What closing still requires, with the section's description.
  const required = drawer.getByRole("region", { name: "Still required" });
  await expect(required).toContainText("Root cause is empty · needed to close");
  await expect(required).toContainText("Why the symptom occurs, with the evidence that confirms it.");
  await expect(drawer.getByRole("region", { name: "Relevant files" })).toContainText("src/stream/chunker.py: keeps the audio session open between chunks");
  // The generated Related section is not rendered as text; the relations come from the data.
  await expect(drawer.locator(".drawer-section > h3", { hasText: /^Related$/ })).toHaveCount(0);
  await expect(row("Needed by")).toContainText("0.3: pilot beta");

  // The ID typed into the investigation is a link to that item.
  await drawer.getByRole("region", { name: "Investigation" }).locator(".item-link").click();
  await expect(drawer.locator(".drawer-title")).toHaveText("Streaming chunked inference");
  await expect(row("Parent")).toContainText("p95 latency under 120 ms on the reference phone");
  await expect(row("Needed by")).toContainText("Package the signed Android build");
  await expect(row("Needed by")).toContainText("Memory-mapped weights");
  await expect(row("Milestone \\(via parent\\)")).toContainText("0.3: pilot beta");
  await expect(drawer.getByRole("region", { name: "Children" })).toContainText("Show partial results that may still change?");
  // An answered question of the item is one of its decisions.
  const decisions = drawer.getByRole("region", { name: "Decisions" });
  await expect(decisions.locator("li")).toHaveCount(1);
  await expect(decisions).toContainText("Use 320 ms chunks as the streaming default?");
  await expect(decisions).toContainText("Yes: 320 ms chunks with 80 ms look-ahead.");
  await expect(drawer.locator(".drawer-section > h3").first()).toHaveText("Goal");

  // The answered question leads with its answer and points back to the item.
  await decisions.locator(".item-link").click();
  await expect(drawer.locator(".drawer-meta")).toContainText("answered");
  const answer = drawer.getByRole("region", { name: "Answer" });
  await expect(answer).toContainText("Yes: 320 ms chunks with 80 ms look-ahead.");
  await expect(answer).toContainText("best accuracy per millisecond");
  await expect(row("Parent")).toContainText("Streaming chunked inference");
  await expect(drawer.locator(".drawer-section > h3")).toContainText(["Question", "Options", "Recommendation", "Investigation"]);

  // A superseded rule names both neighbours of its chain.
  await open(page, `?i=${idOf("Ship the int8 small model")}`);
  await expect(drawer.locator(".drawer-meta")).toContainText("superseded");
  await expect(row("Supersedes")).toContainText("Ship the fp16 small model");
  await expect(row("Superseded by")).toContainText("Ship distil-small int8 by default");
  await expect(row("Successor")).toContainText("Ship distil-small int8 by default");

  // An experiment without a protocol cannot start; an open question waits on the owner.
  await open(page, `?i=${idOf("Quantization-aware training")}`);
  await expect(drawer.getByRole("region", { name: "Still required" })).toContainText("Protocol is empty · needed to start");
  await expect(drawer.getByRole("region", { name: "Still required" })).toContainText("Fixed before the first run");
  await open(page, `?i=${idOf("Drop far-field support")}`);
  await expect(drawer.getByRole("region", { name: "Open question" })).toContainText("Ship without far-field, revisit for 1.0");
});

test("roadmap shows milestones in release order, folds resolved branches, filters and highlights dependencies", async ({ page }) => {
  await open(page, "?v=roadmap");
  const milestones = card(page, "milestones").locator(".milestone");
  await expect(milestones.locator("summary .item-link")).toHaveText(["0.2: numbers we can trust", "0.3: pilot beta", "1.0: public release"]);
  await expect(milestones.nth(0).locator("summary")).toContainText("done · 1 of 1 needed items resolved · 1/1 exit criteria met");
  await expect(milestones.nth(1).locator("summary")).toContainText(
    "open · 0 of 4 needed items resolved · 0/2 exit criteria met · after 0.2: numbers we can trust",
  );
  await expect(milestones.nth(1).locator(".milestone-needs .item-link")).toHaveText([
    "Word error rate below 8 % on field notes",
    "p95 latency under 120 ms on the reference phone",
    "Pilot with twelve field researchers",
    "Battery drains while the app is idle",
  ]);
  // A reached milestone is folded; an open one is not shown as blocked.
  await expect(milestones.nth(0).locator(".milestone-needs")).toBeHidden();
  await expect(milestones.nth(1).locator("summary").getByRole("img", { name: "open" })).toBeVisible();

  const tree = page.locator(".tree.root");
  await expect(tree).toContainText("Word error rate below 8 % on field notes");
  await expect(tree).not.toContainText("0.3: pilot beta0");
  await expect(tree.locator(".node-row", { hasText: "Pilot with twelve field researchers" }).locator(".milestone-tag")).toHaveText("0.3: pilot beta");
  await expect(tree).not.toContainText("Beam search width sweep");
  await tree.locator(".resolved-group button", { hasText: "6 resolved" }).click();
  await expect(tree).toContainText("Beam search width sweep");
  await tree.getByRole("button", { name: "Vocabulary biasing for species names" }).hover();
  await expect(page.locator(".node-row.rel-pre")).toContainText("Shallow fusion with a domain language model");
  await page.getByLabel("Filter text").fill("memory-mapped");
  await expect(tree.locator(".node-main")).toHaveCount(2);
  await expect(tree).toContainText("p95 latency under 120 ms on the reference phone");
  await tree.getByRole("button", { name: "Memory-mapped weights" }).click();
  await expect(page.locator(".drawer")).toContainText("Blocked by");
  // Filters by kind and by the milestone an item is needed for, directly or through its goal.
  await page.getByLabel("Filter text").fill("");
  await page.getByLabel("Kind").selectOption("bug");
  await expect(tree.locator(".node-main")).toHaveText([
    /Codebase hygiene/,
    /Tokenizer crash on empty audio/,
    /Flaky latency test on CI/,
    /Issues without a goal/,
    /Battery drains while the app is idle/,
  ]);
  await page.getByLabel("Kind").selectOption("");
  await page.getByLabel("Milestone", { exact: true }).selectOption({ label: "1.0: public release" });
  await expect(tree).toContainText("Survey diarization approaches");
  await expect(tree).not.toContainText("Streaming chunked inference");
});

test("timeline draws lanes, milestones, decisions and convergence; bars open the item card", async ({ page }) => {
  await open(page, "?v=timeline");
  await expect(page.locator(".tl-lane")).not.toHaveCount(0);
  // Five questions and six rules.
  await expect(page.locator(".tl-lane", { hasText: "Decisions" }).locator("g.bar")).toHaveCount(11);
  await expect(page.locator(".tl-lane", { hasText: "Milestones" }).locator("g.bar")).toHaveCount(3);
  await expect(card(page, "convergence").locator("svg")).toBeVisible();
  await page.locator("g.bar", { hasText: "Streaming chunked inference" }).locator("rect.bar-solid").click();
  await expect(page.locator(".drawer .drawer-title")).toHaveText("Streaming chunked inference");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.getByRole("button", { name: "Fit" })).toHaveAttribute("aria-pressed", "false");
});

test("KPIs show the time series, comparison table, Pareto front and item deltas", async ({ page }) => {
  await open(page, "?v=kpis&m=wer");
  await expect(card(page, "metric-detail")).toContainText("lower is better");
  await expect(page.getByRole("table", { name: "Latest value per subject and case" })).toContainText("distil-small");
  const front = page.getByRole("table", { name: "Pareto front" });
  await expect(front).toContainText("tiny · clean");
  await expect(front).toContainText("medium · clean");
  await expect(front).not.toContainText("small-q8");
  await expect(page.getByRole("table", { name: "Changes attributed to items" })).toContainText("Shallow fusion with a domain language model");
  await page.getByLabel("X metric").selectOption("model_mb");
  expect(new URL(page.url()).searchParams.get("x")).toBe("model_mb");

  // Metrics sit under their group; a group chip narrows the picker.
  const picker = page.getByRole("table", { name: "Metrics" });
  await expect(picker.locator(".group-row")).toHaveText(["accuracy", "speed", "footprint", "quality"]);
  await page.getByRole("group", { name: "Metric groups" }).getByRole("button", { name: /speed/ }).click();
  await expect(picker.locator(".group-row")).toHaveText(["speed"]);
  await expect(picker).not.toContainText("Word error rate");
  expect(new URL(page.url()).searchParams.get("g")).toBe("speed");
});

test("knowledge lists questions, rules, notes and ideas and filters them by kind and tag", async ({ page }) => {
  await open(page, "?v=knowledge");
  // Open questions come first, with the recommendation.
  const questions = card(page, "questions");
  await expect(questions.locator(".group-title").first()).toContainText("Open: waiting on the owner");
  await expect(questions.locator(".knowledge-list").first().locator(".item-link-text")).toHaveText([
    "Drop far-field support from the 0.3 beta?",
    "Show partial results that may still change?",
    "Require 2 GB of free RAM?",
  ]);
  await expect(questions).toContainText("Recommended: Fall back automatically.");
  await expect(questions).toContainText("Yes: 320 ms chunks with 80 ms look-ahead.");
  await expect(card(page, "rules").locator(".chain")).toContainText("Ship the fp16 small model");
  await expect(card(page, "rules").locator(".group-title").first()).toContainText("In force");
  await expect(card(page, "notes")).toContainText("pitfall");
  await expect(card(page, "ideas")).toContainText("Distil from an ensemble of teachers");
  for (const status of ["new", "adopted", "tried", "parked", "declined"])
    await expect(card(page, "ideas").locator(".group-title", { hasText: status })).toBeVisible();

  await page.getByLabel("Kind").selectOption("rule");
  await expect(card(page, "rules")).toBeVisible();
  for (const other of ["questions", "notes", "ideas"]) await expect(card(page, other)).toHaveCount(0);
  await page.getByLabel("Kind").selectOption("");
  await page.getByLabel("Tag").selectOption("privacy");
  await expect(card(page, "rules")).toContainText("Offline-only: audio never leaves the device");
  await expect(card(page, "rules")).not.toContainText("Report WER per case");
  await expect(card(page, "notes")).toHaveCount(0);
  // A one-off decision is a note with the tag "decision".
  await page.getByLabel("Tag").selectOption("decision");
  await expect(card(page, "notes").locator(".knowledge-list .item-link")).toHaveText(["Beam width 4 is the default"]);
  await page.getByRole("button", { name: /Clear/ }).click();
  await expect(card(page, "questions")).toBeVisible();
});

test("health lists findings, sessions and the board", async ({ page }) => {
  await open(page, "?v=health");
  await expect(page.getByRole("table", { name: "Findings" })).toContainText("review-due");
  await expect(card(page, "sessions")).toContainText("worker-latency");
  await expect(card(page, "board")).toContainText("Pilot recruitment is complete");
});

test("no view scrolls the page horizontally at 380px", async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 800 });
  for (const view of ["overview", "roadmap", "timeline", "kpis", "knowledge", "health"]) {
    await open(page, `?v=${view}&i=${idOf("Beam search width sweep")}`);
    await expect(page.locator(".drawer")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), view).toBeLessThanOrEqual(380);
  }
});

test("export renders offline without any network request", async ({ page }) => {
  const html = exportHtml(byKey);
  const file = path.join(dir, "overview.html");
  writeFileSync(file, html);
  const requests: string[] = [];
  page.context().on("request", (request) => {
    if (!request.url().startsWith("file:") && !request.url().startsWith("data:")) requests.push(request.url());
  });
  await page.goto(pathToFileURL(file).href);
  await expect(page.getByRole("heading", { level: 1, name: "Kestrel" })).toBeVisible();
  await expect(page.locator(".live")).toContainText("snapshot");
  await page.getByRole("button", { name: "KPIs", exact: true }).click();
  await expect(page.getByRole("table", { name: "Pareto front" })).toBeVisible();
  await page.locator(".item-link", { hasText: "Shallow fusion with a domain language model" }).first().click();
  await expect(page.locator(".drawer .drawer-title")).toHaveText("Shallow fusion with a domain language model");
  expect(page.url()).toContain("#");
  const fresh = await page.context().newPage();
  await fresh.setContent(html);
  await expect(fresh.getByRole("heading", { level: 1, name: "Kestrel" })).toBeVisible();
  await fresh.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(fresh.locator(".tl-lane").first()).toBeVisible();
  // Item text with `$'`, `$&` or `$$` must survive the export unchanged.
  const exported = await fresh.evaluate(
    () =>
      (window as unknown as { __MDPT_DATA__: ExportData }).__MDPT_DATA__.snapshots
        .kestrel!.items.find((i) => i.title === "Run the latency harness locally")!
        .sections.find((s) => s.key === "note")!.content,
  );
  expect(exported).toContain("grep -o $'p95\\t[0-9]*' run.log` (costs $$ nothing; `$&` is literal)");
  expect(requests).toEqual([]);
  // A passed-on export carries the licenses of the bundled packages.
  for (const name of ["react", "react-dom", "scheduler"]) expect(html).toMatch(new RegExp(`^${name} \\d+\\.\\d+\\.\\d+ \\(MIT\\)$`, "m"));
  expect(html.match(/Permission is hereby granted, free of charge/g)?.length).toBe(3);
});

test("screenshots for the documentation", async ({ browser }) => {
  test.skip(!process.env.MDPT_SCREENSHOTS, "set MDPT_SCREENSHOTS=1 to refresh docs/images");
  test.setTimeout(60000);
  const out = path.join(ROOT, "docs/images");
  const shoot = async (
    name: string,
    query: string,
    options: { width?: number; height?: number; dark?: boolean; full?: boolean; prepare?: (page: Page) => Promise<void> } = {},
  ) => {
    const context = await browser.newContext({
      viewport: { width: options.width ?? 1440, height: options.height ?? 900 },
      colorScheme: options.dark ? "dark" : "light",
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await open(page, query);
    await options.prepare?.(page);
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(out, `viewer-${name}.png`), fullPage: options.full ?? false });
    await context.close();
  };
  await shoot("overview", "", { full: true });
  await shoot("roadmap", "?v=roadmap", {
    prepare: async (page) => {
      await page.locator(".tree.root").getByRole("button", { name: "Package the signed Android build" }).hover();
    },
  });
  await shoot("timeline-dark", "?v=timeline", { dark: true, full: true });
  await shoot("kpis", "?v=kpis&m=wer", { height: 1500 });
  await shoot("item-mobile", `?i=${idOf("Shallow fusion with a domain language model")}`, { width: 390, height: 844 });
  await shoot("item", `?v=roadmap&i=${idOf("Battery drains while the app is idle")}`, { height: 1000 });
  await shoot("knowledge", "?v=knowledge");
});

test("live updates refetch the changed project", async ({ page }) => {
  await open(page, "?v=roadmap");
  await expect(page.locator(".live")).toContainText("live");
  actions.newItem(project, "task", "Live update probe", {
    parent: idOf("Word error rate below 8 %"),
    sections: { goal: "Show that the viewer follows a change.", investigation: "None needed: created by the browser test." },
    accept: ["The roadmap shows the item"],
  });
  await expect(page.locator(".tree.root")).toContainText("Live update probe", { timeout: 8000 });
  await expect(page.locator(".live.fresh")).toBeVisible();
});

test("a fresh project shows empty states, a dated axis for one day of measurements and singular counts", async ({ page }) => {
  const freshDir = mkdtempSync(path.join(os.tmpdir(), "mdpt-viewer-fresh-"));
  const fresh = Project.open({ root: (init(freshDir, { name: "Fresh", key: "fresh", exact: true }), freshDir) });
  defineMetric(fresh, { id: "boot", name: "Boot time", unit: "s", better: "lower", headline: true });
  appendObservation(fresh, { metric: "boot", value: 2.4, subject: "a", t: "2026-10-19T09:00:00Z" });
  appendObservation(fresh, { metric: "boot", value: 2.1, subject: "b", t: "2026-10-19T10:00:00Z" });
  const both = new Map([...byKey, ["fresh", fresh]]);
  const freshServer = await startServer(new Map([["fresh", fresh]]), 0, "127.0.0.1");
  try {
    const at = (query: string) => page.goto(`${freshServer.url}${query}`);
    await at("?v=roadmap");
    await expect(page.locator("main .empty")).toContainText("No goals or issues yet.");
    await expect(page.locator(".toolbar-note")).toHaveText("0 live goals · 0 directions · 0 live issues");
    await at("?v=timeline");
    await expect(page.locator("main .empty")).toHaveText("No goals or issues yet.");
    // Two measurements an hour apart still get dates on the time axis.
    await at("?v=kpis&m=boot");
    await expect(card(page, "metric-detail").locator("svg text.tick", { hasText: /^\d{1,2} Oct$/ })).not.toHaveCount(0);

    actions.newItem(fresh, "goal", "First goal", {
      sections: { goal: "Show the roadmap of a fresh project.", investigation: "None needed: created by the browser test." },
      accept: ["The roadmap shows the goal"],
    });
    await at("?v=roadmap");
    await expect(page.locator(".toolbar-note")).toHaveText("1 live goal · 0 directions · 0 live issues");
    await page.getByLabel("Filter text").fill("no such item");
    await expect(page.locator("main .empty")).toHaveText("Nothing matches the filters.");
    await expect(page.getByRole("button", { name: "Clear (0 matches)" })).toBeVisible();
    await page.getByLabel("Filter text").fill("first");
    await expect(page.getByRole("button", { name: "Clear (1 match)" })).toBeVisible();

    // An export of several projects opens on the portfolio, which still names the snapshot time.
    await page.setContent(exportHtml(both));
    await expect(page.getByRole("heading", { level: 1, name: "Portfolio" })).toBeVisible();
    await expect(page.locator(".live")).toHaveText(/^snapshot \d/);
  } finally {
    freshServer.close();
    rmSync(freshDir, { recursive: true, force: true });
  }
});

test("a malformed URL is a bad request, not a server error", async () => {
  for (const url of [`${server.url}%E0%A4%A`, `${server.url}api/projects/%E0%A4%A`]) expect((await fetch(url)).status, url).toBe(400);
});
