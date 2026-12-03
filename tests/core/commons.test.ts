import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as actions from "../../src/core/actions.ts";
import { check } from "../../src/core/check.ts";
import { FORMAT } from "../../src/core/config.ts";
import { Project } from "../../src/core/project.ts";
import { linkedProjects, locate, openCommons, rulesInForce } from "../../src/core/registry.ts";
import { renderBrief, renderFocus } from "../../src/core/render.ts";
import { searchAll } from "../../src/core/search.ts";
import { init } from "../../src/core/setup.ts";
import { cli, fails, make, tempDir, tempProject } from "./helpers.ts";

/** A commons, a web app project and an API project that uses the commons and links the app. */
function setup() {
  const commonsDir = tempDir("commons-");
  init(commonsDir, { name: "Commons", key: "commons", exact: true });
  const commons = new Project(commonsDir);
  const other = tempProject();
  writeFileSync(path.join(other.workDir, "config.yaml"), `format: ${FORMAT}\nname: Web app\nkey: app\ncommons: none\n`);
  const project = tempProject();
  writeFileSync(path.join(project.workDir, "config.yaml"), `format: ${FORMAT}\nname: API\nkey: api\ncommons: ${commonsDir}\nprojects:\n  app: ${other.root}\n`);
  return { commons, other: new Project(other.root), project: new Project(project.root) };
}

describe("commons and cross-project knowledge", () => {
  it("applies commons rules, lets a project override one, and shows them in focus and briefs", () => {
    const { commons, project } = setup();
    const tuning = make(commons, "rule", "Never tune on evaluation data", { sections: { why: "overfitting" } });
    make(commons, "note", "Warm up the cache", { tags: ["pitfall", "cache"], sections: { note: "Load the index once first." } });
    expect(openCommons(project)?.root).toBe(commons.root);

    const pushAlways = make(commons, "rule", "Push after every change");
    make(project, "rule", "Push only on request", { supersedes: [`commons:${pushAlways.id}`] });
    // The commons itself stays unchanged.
    expect(commons.resolve(pushAlways.id).status).toBe("active");
    const titles = rulesInForce(project).map((r) => `${r.origin}:${r.item.title}`);
    expect(titles.sort()).toEqual(["api:Push only on request", "commons:Never tune on evaluation data"]);

    expect(renderFocus(project)).toMatch(/Rules in force: 2 \(1 from the commons\)/);
    const brief = renderBrief(project, make(project, "task", "Time the queries", { tags: ["cache"] }));
    expect(brief).toContain("Never tune on evaluation data");
    expect(brief).toContain("Warm up the cache");
    expect(locate(project, `commons:${tuning.id}`).item.title).toBe("Never tune on evaluation data");
  });

  it("promotes rules and notes to the commons and leaves a pointer", () => {
    const plain = tempProject();
    expect(fails(plain, ["promote", make(plain, "note", "Owner prefers charts").id])).toContain("No commons is configured");

    const { commons, project } = setup();
    const goal = make(project, "goal", "Viewer");
    const note = make(project, "note", "Owner prefers charts", { tags: ["preference"], parent: goal.id });
    expect(cli(project, ["promote", note.id])).toContain(`${note.id} promoted to the commons as commons:${note.id}`);
    expect(commons.resolve(note.id)).toMatchObject({ type: "note", kind: "note", tags: ["preference"], source: `api:${note.id}`, related: [] });
    const reloaded = new Project(project.root);
    expect(reloaded.resolve(note.id)).toMatchObject({ status: "outdated", successor: `commons:${note.id}` });
    expect(
      rulesInForce(reloaded)
        .filter((r) => r.item.id === note.id)
        .map((r) => r.origin),
    ).toEqual(["commons"]);
    expect(fails(project, ["promote", goal.id])).toContain("Only rules and notes are promoted");
    // A promoted rule leaves a superseded pointer.
    const rule = make(reloaded, "rule", "Charts are SVG");
    expect(actions.promote(reloaded, commons, rule.id).local).toMatchObject({ status: "superseded", successor: `commons:${rule.id}` });
  });

  it("searches linked projects and checks cross references", () => {
    const { other, project } = setup();
    const target = make(other, "task", "Publish the client library", { sections: { goal: "The app pins client 0.2" } });
    actions.setFields(other, target.id, ["legacy=383"]);
    expect([...linkedProjects(project).keys()].sort()).toEqual(["app", "commons"]);
    expect(locate(project, "app:#383").item.id).toBe(target.id);
    expect(searchAll(project, "client library")[0]).toMatchObject({ project: "app", ref: `app:${target.id}` });

    make(project, "task", "Upgrade the client library", { related: [`app:${target.id}`, "app:zzzzz9"] });
    const findings = check(project).filter((f) => f.code === "cross-ref");
    expect(findings.map((f) => f.message)).toEqual([expect.stringContaining("app:zzzzz9")]);
  });
});
