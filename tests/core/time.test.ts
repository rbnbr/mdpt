import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as actions from "../../src/core/actions.ts";
import { check } from "../../src/core/check.ts";
import { Project } from "../../src/core/project.ts";
import { renderOverview, renderShow } from "../../src/core/render.ts";
import { history, snapshot } from "../../src/core/snapshot.ts";
import { dayOf, onOrAfter, stamp } from "../../src/core/time.ts";
import type { Item } from "../../src/core/types.ts";
import { fmtTime } from "../../src/web/model.ts";
import { make, tempProject } from "./helpers.ts";

const pinned = process.env.MDPT_NOW;
afterEach(() => {
  if (pinned === undefined) delete process.env.MDPT_NOW;
  else process.env.MDPT_NOW = pinned;
});

/** A project whose work/config.yaml sets `timezone`, reopened so the setting applies. */
function zoned(zone: string): Project {
  const project = tempProject({ git: false });
  const file = path.join(project.workDir, "config.yaml");
  writeFileSync(file, readFileSync(file, "utf8").replace(/^timezone: .*$/m, `timezone: ${zone}`));
  return new Project(project.root);
}

describe("exact timestamps", () => {
  it("formats stored values in a zone and keeps bare dates as dates", () => {
    expect(stamp("2026-10-28T23:30:00Z", "Europe/Berlin")).toBe("2026-10-29 00:30");
    expect(stamp("2026-10-28T23:30:00Z", "UTC")).toBe("2026-10-28 23:30");
    expect(stamp("2026-10-28", "Europe/Berlin")).toBe("2026-10-28");
    expect(dayOf("2026-10-28T23:30:00Z", "Europe/Berlin")).toBe("2026-10-29");
    expect(fmtTime("2026-10-28T23:30:00Z", true, "Europe/Berlin")).toBe("29 Oct 2026, 00:30");
    expect(fmtTime("2026-10-28", true, "Europe/Berlin")).toBe("28 Oct 2026");
    // A timestamp compares exactly, a bare date by its day.
    const since = new Date("2026-10-28T12:00:00Z");
    expect(onOrAfter("2026-10-28T11:59:00Z", since, "UTC")).toBe(false);
    expect(onOrAfter("2026-10-28T12:00:00Z", since, "UTC")).toBe(true);
    expect(onOrAfter("2026-10-28", since, "UTC")).toBe(true);
  });

  it("stamps lifecycle fields with UTC times and shows them in the configured zone", () => {
    const project = zoned("Europe/Berlin");
    process.env.MDPT_NOW = "2026-10-28T08:15:42Z";
    const item = make(project, "task", "Add a CSV export", { start: true });
    expect(item).toMatchObject({ created: "2026-10-28T08:15:42Z", updated: "2026-10-28T08:15:42Z", started: "2026-10-28T08:15:42Z" });
    process.env.MDPT_NOW = "2026-10-28T23:05:00Z";
    actions.tick(project, item.id, [1]);
    const closed = actions.close(project, item.id, { outcome: "CSV export added." });
    expect(closed.closed).toBe("2026-10-28T23:05:00Z");

    expect(readFileSync(path.join(project.workDir, "README.md"), "utf8")).toContain(`| 2026-10-29 00:05 | ✔ | [${item.id}]`);
    expect(readFileSync(path.join(project.workDir, "issues/README.md"), "utf8")).toContain("| 2026-10-29 00:05 |");
    expect(renderShow(project, project.resolve(item.id))).toContain("created 2026-10-28 09:15 · started 2026-10-28 09:15 · closed 2026-10-29 00:05");
    expect(renderOverview(project)).toContain(`2026-10-29 00:05 ${item.id}`);
    expect(snapshot(project).project.timezone).toBe("Europe/Berlin");

    process.env.MDPT_NOW = "2026-10-29T13:11:00Z";
    const logged = actions.log(project, item.id, "Checked the export by hand.");
    expect(logged.body).toContain("## Log\n- 2026-10-29 14:11 Checked the export by hand.");
  });

  it("counts history by day in the zone, mixing bare dates and timestamps", () => {
    process.env.MDPT_NOW = "2026-10-29T12:00:00Z";
    const item = (created: string, closed?: string) => ({ type: "issue", created, closed }) as Item;
    // 23:30 UTC is 00:30 the next day in Berlin (CET, UTC+1); 22:30 UTC stays on its day.
    const points = history(
      [item("2026-10-27"), item("2026-10-27T23:30:00Z", "2026-10-28T22:30:00Z"), item("2026-10-28T08:00:00Z", "2026-10-28T23:30:00Z")],
      "Europe/Berlin",
    );
    expect(points.map((p) => [p.date, p.created, p.closed, p.open])).toEqual([
      ["2026-10-27", 1, 0, 1],
      ["2026-10-28", 2, 1, 2],
      ["2026-10-29", 0, 1, 1],
    ]);
  });

  it("keeps local time by default and reports an unknown zone", () => {
    const local = tempProject({ git: false });
    expect(local.config.timezone).toBe("local");
    expect(local.zone).toBeUndefined();
    const wrong = zoned("Mars/Olympus");
    expect(wrong.zone).toBeUndefined();
    expect(check(wrong, { quick: true }).find((f) => f.code === "timezone")?.message).toContain("Mars/Olympus");
  });
});
