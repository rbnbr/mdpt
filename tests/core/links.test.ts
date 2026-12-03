import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as actions from "../../src/core/actions.ts";
import { getSection, parseBody } from "../../src/core/body.ts";
import { check } from "../../src/core/check.ts";
import { linkBody, linkIds, refLine, refsInSection, refsWithReason, relativeLink, staleGenerated } from "../../src/core/links.ts";
import { Project } from "../../src/core/project.ts";
import type { Item } from "../../src/core/types.ts";
import { cli, fails, finish, make, tempProject } from "./helpers.ts";

const read = (project: Project, file: string) => readFileSync(path.join(project.root, file), "utf8");
const related = (project: Project, id: string) => getSection(new Project(project.root).resolve(id).body, "related");
const name = (item: Item) => path.basename(item.file);

describe("refs and Relevant files", () => {
  it("writes one reason line per ref, as a link to the file or directory", () => {
    const project = tempProject();
    mkdirSync(path.join(project.root, "src/export dir"), { recursive: true });
    writeFileSync(path.join(project.root, "src/export dir/csv.ts"), "export function writeRows() {}\n");
    const bug = make(project, "bug", "Export drops empty columns", {
      refs: [
        { path: "src/export dir/csv.ts#writeRows", reason: "writes the   rows" },
        { path: "src", reason: "the exporter" },
      ],
    });
    expect(bug.refs).toEqual(["src/export dir/csv.ts#writeRows", "src"]);
    expect(getSection(bug.body, "relevant-files")).toBe(
      "- [src/export dir/csv.ts#writeRows](../../src/export%20dir/csv.ts): writes the rows\n- [src](../../src): the exporter",
    );
    expect(read(project, bug.file)).toContain('refs: ["src/export dir/csv.ts#writeRows", src]');
    expect(check(project, { quick: true }).filter((f) => f.item === bug.id && f.level !== "info")).toEqual([]);
    // Brackets and spaces in a path survive the link; a line without a reason is no reason line.
    const from = { file: "work/issues/x.md" } as Item;
    expect(refLine(from, "docs/a [b].md", " why ")).toBe("- [docs/a \\[b\\].md](../../docs/a%20%5Bb%5D.md): why");
    expect(refsInSection("- [docs/a \\[b\\].md](../../docs/a%20%5Bb%5D.md): why\n- [src/x.ts](../../src/x.ts)\n- plain line")).toEqual([
      "docs/a [b].md",
      "src/x.ts",
    ]);
    expect(refsWithReason("- [a.ts](../../a.ts): because\n- [b.ts](../../b.ts)\n- [c.ts](../../c.ts):  ")).toEqual(["a.ts"]);
    expect(relativeLink("work/issues/a.md", "work/goals/b c.md")).toBe("../goals/b%20c.md");
  });

  it("adds and removes refs one at a time with mdpt set, each with its reason line", () => {
    const project = tempProject();
    writeFileSync(path.join(project.root, "a.ts"), "export const a = 1;\n");
    writeFileSync(path.join(project.root, "b.ts"), "export const b = 1;\n");
    const task = make(project, "task", "Tidy the exporter");
    let item = actions.setFields(project, task.id, ["refs+=a.ts=holds the constant, value = 1"]);
    item = actions.setFields(project, task.id, ["refs+=b.ts#b=the other one"]);
    expect(item.refs).toEqual(["a.ts", "b.ts#b"]);
    expect(getSection(item.body, "relevant-files")).toBe("- [a.ts](../../a.ts): holds the constant, value = 1\n- [b.ts#b](../../b.ts): the other one");
    // Adding a ref again replaces its reason; nothing is listed twice.
    item = actions.setFields(project, task.id, ["refs+=a.ts=a better reason"]);
    expect(item.refs).toEqual(["a.ts", "b.ts#b"]);
    expect(getSection(item.body, "relevant-files")).toBe("- [b.ts#b](../../b.ts): the other one\n- [a.ts](../../a.ts): a better reason");
    // Refusals: a path that does not exist, no reason, and replacing the whole list.
    expect(fails(project, ["set", task.id, "refs+=gone.ts=why"])).toContain(
      "gone.ts does not exist in the repository; refs point to existing files or directories",
    );
    expect(fails(project, ["set", task.id, "refs+=b.ts"])).toContain(`A ref needs its reason: mdpt set ${task.id} "refs+=b.ts=why this file matters"`);
    expect(fails(project, ["set", task.id, "refs=a.ts,b.ts"])).toContain("Change refs one at a time: mdpt set ID refs+=PATH=REASON or refs-=PATH");
    // Removing a ref removes its line; the last one removes the section.
    cli(project, ["set", task.id, "refs-=a.ts"]);
    expect(cli(project, ["set", task.id, "refs-=b.ts#b"])).toContain("updated");
    item = new Project(project.root).resolve(task.id);
    expect(item.refs).toEqual([]);
    expect(item.body).not.toContain("Relevant files");
    expect(read(project, item.file)).not.toMatch(/^refs:/m);
  });

  it("requires the reason line while an item has refs, and checks refs of open items only", () => {
    const project = tempProject();
    writeFileSync(path.join(project.root, "a.ts"), "export function parseThing() {}\n");
    const task = make(project, "task", "Hand-edited refs");
    const closed = finish(project, make(project, "task", "Closed with a ref", { refs: [{ path: "a.ts", reason: "the parser" }] }).id);
    // A ref added by hand has no reason line yet: the item is incomplete until it gets one.
    const file = path.join(project.root, task.file);
    writeFileSync(file, readFileSync(file, "utf8").replace("created:", 'refs: [a.ts#parseThing, "a.ts:12", a.ts#missingSymbol]\ncreated:'));
    let findings = check(new Project(project.root), { quick: true });
    expect(findings.find((f) => f.code === "incomplete" && f.item === task.id)).toMatchObject({
      level: "warn",
      message: `${task.id} (task) lacks: Relevant files: no reason line for a.ts#parseThing, a.ts:12, a.ts#missingSymbol`,
    });
    expect(() => actions.start(new Project(project.root), task.id)).toThrow(/Missing:\n {2}- Relevant files: no reason line for a\.ts#parseThing/);
    expect(findings.filter((f) => f.code === "ref" && f.item === task.id).map((f) => f.message)).toEqual([
      `${task.id} ref a.ts:12: line numbers drift; reference the symbol instead (path#Symbol)`,
      `${task.id} ref a.ts#missingSymbol: symbol missingSymbol not found in a.ts`,
    ]);
    // A file that disappears is reported for the open item; the closed one keeps its ref as a record.
    rmSync(path.join(project.root, "a.ts"));
    findings = check(new Project(project.root), { quick: true });
    expect(findings.some((f) => f.code === "ref" && f.item === task.id && f.message.includes("missing file a.ts"))).toBe(true);
    expect(findings.filter((f) => f.item === closed.id && f.level !== "info")).toEqual([]);
  });
});

describe("the generated Related section", () => {
  it("lists both directions of every relation, one line per item with its title, sorted by ID", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Reliable export");
    const first = make(project, "task", "Write the exporter", { parent: goal.id });
    const second = make(project, "task", "Document the exporter", { parent: goal.id, depends: [first.id], related: [goal.id] });
    const lone = make(project, "task", "Unrelated work");
    const oldRule = make(project, "rule", "Push after every change");
    const newRule = make(project, "rule", "Push at milestones", { supersedes: [oldRule.id] });
    const replaced = finish(project, make(project, "task", "Old approach").id);
    actions.setFields(project, replaced.id, [`successor=${second.id}`]);

    const children = [first, second].sort((a, b) => a.id.localeCompare(b.id));
    expect(related(project, goal.id)).toBe(
      [...children.map((c) => `- Child: [${c.title}](../issues/${name(c)})`), `- Related: [Document the exporter](../issues/${name(second)})`].join("\n"),
    );
    expect(related(project, first.id)).toBe(`- Parent: [Reliable export](../goals/${name(goal)})\n- Needed by: [Document the exporter](${name(second)})`);
    expect(related(project, second.id)).toBe(
      `- Parent: [Reliable export](../goals/${name(goal)})\n- Depends on: [Write the exporter](${name(first)})\n- Related: [Reliable export](../goals/${name(goal)})\n- Predecessor: [Old approach](${name(replaced)})`,
    );
    expect(related(project, replaced.id)).toBe(`- Successor: [Document the exporter](${name(second)})`);
    // A rule that supersedes another is also its successor, so both relations are listed on both sides.
    expect(related(project, newRule.id)).toBe(
      `- Supersedes: [Push after every change](${name(oldRule)})\n- Predecessor: [Push after every change](${name(oldRule)})`,
    );
    expect(related(project, oldRule.id)).toBe(`- Superseded by: [Push at milestones](${name(newRule)})\n- Successor: [Push at milestones](${name(newRule)})`);
    // Without any relation the section is not written at all.
    expect(read(project, lone.file)).not.toContain("Related");
    // It is a generated section: marked as such, last before the log, and not editable.
    expect(read(project, first.file)).toContain("<!-- work:generated related -->\n## Related\n- Parent: ");
    actions.log(project, first.id, "Started reading.");
    expect(
      parseBody(project.resolve(first.id).body)
        .parts.map((p) => p.key)
        .slice(-2),
    ).toEqual(["related", "log"]);
    expect(fails(project, ["edit", first.id, "--section", "Related", "--body=- mine"])).toContain(
      "Related is generated by mdpt from the item's links and answered questions; change those instead",
    );
    expect(fails(project, ["edit", first.id, "--section", "Decisions", "--body=- mine"])).toContain("Decisions is generated by mdpt");
  });

  it("rewrites both sides when an item is reparented, relinked or retitled, and nothing on a status change", () => {
    const project = tempProject();
    const a = make(project, "goal", "Goal A");
    const b = make(project, "goal", "Goal B");
    const child = make(project, "task", "Moves between goals", { parent: a.id });
    const other = make(project, "task", "Other task", { related: [child.id] });

    // A status change of the child never rewrites the parent's or the neighbour's file.
    const before = [read(project, a.file), read(project, other.file)];
    actions.start(project, child.id);
    actions.tick(project, child.id, [1]);
    actions.pause(project, child.id, { reason: "r", next: "n" });
    expect([read(project, a.file), read(project, other.file)]).toEqual(before);

    actions.setFields(project, child.id, [`parent=${b.id}`]);
    expect(read(project, a.file)).not.toContain("Related");
    expect(related(project, b.id)).toBe(`- Child: [Moves between goals](../issues/${name(child)})`);
    expect(related(project, child.id)).toBe(`- Parent: [Goal B](../goals/${name(b)})\n- Related: [Other task](${name(other)})`);

    // A new title renames the file; every link to it follows, with the new title as its text.
    actions.setFields(project, child.id, ["title=Lives under goal B"]);
    expect(related(project, b.id)).toBe(`- Child: [Lives under goal B](../issues/${child.id}-lives-under-goal-b.md)`);
    expect(related(project, other.id)).toBe(`- Related: [Lives under goal B](${child.id}-lives-under-goal-b.md)`);
    const retitled = actions.setFields(project, b.id, ["title=Goal B [renamed]"]);
    expect(related(project, child.id)).toBe(`- Parent: [Goal B \\[renamed\\]](../goals/${name(retitled)})\n- Related: [Other task](${name(other)})`);

    // Removing the relations removes the lines, and the section with the last one.
    actions.setFields(project, child.id, ["parent="]);
    actions.setFields(project, other.id, [`related-=${child.id}`]);
    for (const item of [child, other, b]) expect(related(project, item.id), item.title).toBeUndefined();
    expect(check(new Project(project.root), { quick: true }).filter((f) => f.code === "generated" || f.code === "views" || f.level === "error")).toEqual([]);
  });

  it("reports sections a hand edit left stale and regenerates them with mdpt views", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Reliable export");
    const task = make(project, "task", "Write the exporter");
    const file = path.join(project.root, task.file);
    writeFileSync(file, readFileSync(file, "utf8").replace("parent:", `parent: ${goal.id}`));
    const reloaded = new Project(project.root);
    expect(staleGenerated(reloaded).sort()).toEqual([goal.id, task.id].sort());
    expect(check(reloaded, { quick: true }).find((f) => f.code === "generated")?.message).toMatch(
      /^2 item\(s\) have outdated Related or Decisions sections \(.*\); run mdpt views$/,
    );
    expect(cli(project, ["focus"])).toContain("! The generated views or Related sections in work/ are out of date (merge or hand edit) → mdpt views");
    expect(cli(project, ["views"])).toMatch(/^Rewrote /);
    expect(related(project, goal.id)).toBe(`- Child: [Write the exporter](../issues/${name(task)})`);
    expect(related(project, task.id)).toBe(`- Parent: [Reliable export](../goals/${name(goal)})`);
    expect(cli(project, ["views"])).toBe("Views are up to date.\n");
    // A hand edit of the generated text is put right as well.
    writeFileSync(file, readFileSync(file, "utf8").replace("- Parent: [Reliable export]", "- Parent: [Edited by hand]"));
    expect(staleGenerated(new Project(project.root))).toEqual([task.id]);
    cli(project, ["views"]);
    expect(related(project, task.id)).toBe(`- Parent: [Reliable export](../goals/${name(goal)})`);
  });

  it("links an item of another project only when that project has a url", () => {
    const other = tempProject();
    const target = make(other, "task", "Publish the client library");
    const project = tempProject();
    const config = path.join(project.workDir, "config.yaml");
    const base = readFileSync(config, "utf8").replace(/^projects: \{\}$/m, "");
    writeFileSync(config, `${base}\nprojects:\n  app: ${other.root}\n`);
    const plain = make(new Project(project.root), "task", "Upgrade the client library", { related: [`app:${target.id}`] });
    expect(related(project, plain.id)).toBe(`- Related: app:${target.id}`);
    writeFileSync(config, `${base}\nprojects:\n  app: { path: ${other.root}, url: "https://git.example/owner/app/src/branch/main/" }\n`);
    cli(project, ["views"]);
    expect(related(project, plain.id)).toBe(
      `- Related: [Publish the client library](https://git.example/owner/app/src/branch/main/work/issues/${name(target)}) (app:${target.id})`,
    );
    // In typed text a reference to another project stays plain text.
    const logged = actions.log(new Project(project.root), plain.id, `See app:${target.id} for the version.`);
    expect(getSection(logged.body, "log")).toMatch(new RegExp(`See app:${target.id} for the version\\.$`));
  });
});

describe("the generated Decisions section", () => {
  it("lists the answered questions of a goal or issue with their answers, and only those", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Reliable export");
    const fallback = make(project, "question", "Keep the old exporter as a fallback?", { parent: goal.id });
    const format = make(project, "question", "Which format first?", { parent: goal.id });
    const rejected = make(project, "question", "Support PDF?", { parent: goal.id });
    const decisions = () => getSection(new Project(project.root).resolve(goal.id).body, "decisions");
    expect(read(project, goal.file)).not.toContain("Decisions");

    actions.decide(project, fallback.id, "No, remove it.", "Two exporters double the test matrix.");
    expect(decisions()).toMatch(
      new RegExp(
        `^- \\[Keep the old exporter as a fallback\\?\\]\\(\\.\\./notes/${name(fallback)}\\): No, remove it\\. \\(\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d\\)$`,
      ),
    );
    actions.drop(project, rejected.id, "Nobody asked for it.");
    actions.decide(project, format.id, "CSV.\nXLSX follows later.", "Smaller files.");
    // Sorted by ID, one line each with the first line of the answer.
    const lines = decisions()!.split("\n");
    expect(lines.map((l) => /\]\(\.\.\/notes\/([^)]+)\)/.exec(l)![1])).toEqual([fallback, format].sort((a, b) => a.id.localeCompare(b.id)).map(name));
    expect(decisions()).toMatch(/\[Which format first\?\]\(.*\): CSV\. \(\d{4}-\d\d-\d\d \d\d:\d\d\)$/m);
    expect(read(project, goal.file)).toContain("<!-- work:generated decisions -->\n## Decisions\n- [");
    // The questions stay children in Related.
    expect(related(project, goal.id)!.split("\n").length).toBe(3);

    // A reopened question leaves the list; a retitled one is listed under its new title.
    actions.reopen(project, format.id);
    actions.setFields(project, fallback.id, ["title=Keep the legacy exporter?"]);
    expect(decisions()).toMatch(
      new RegExp(`^- \\[Keep the legacy exporter\\?\\]\\(\\.\\./notes/${fallback.id}-keep-the-legacy-exporter\\.md\\): No, remove it\\. \\([^)]+\\)$`),
    );
    actions.reopen(project, fallback.id);
    expect(read(project, goal.file)).not.toContain("Decisions");

    // A note gets no Decisions section; its question is only its child.
    const note = make(project, "note", "A note");
    actions.decide(project, make(project, "question", "For the note?", { parent: note.id }).id, "Yes.", "w");
    expect(getSection(project.resolve(note.id).body, "decisions")).toBeUndefined();
    expect(getSection(project.resolve(note.id).body, "related")).toMatch(/^- Child: \[For the note\?\]/);
  });
});

describe("item IDs in typed text become links", () => {
  const from = { id: "self-2abc", file: "work/issues/self-2abc-x.md" } as Item;
  const items = [
    { id: "login-7f3q", file: "work/issues/login-7f3q-login-rejects-valid-emails.md" },
    { id: "auth-k2m4", file: "work/goals/auth-k2m4-reliable-sign-in.md" },
    { id: "k7f3qm", file: "work/notes/k7f3qm-old-note.md" },
    { id: "self-2abc", file: "work/issues/self-2abc-x.md" },
  ] as Item[];
  const byId = new Map(items.map((i) => [i.id, i]));
  const link = (text: string) => linkIds(text, from, byId);
  const L = "[login-7f3q](login-7f3q-login-rejects-valid-emails.md)";
  const A = "[auth-k2m4](../goals/auth-k2m4-reliable-sign-in.md)";

  it("links an exact ID of an existing item that stands as a whole word", () => {
    expect(link("login-7f3q, then auth-k2m4; (k7f3qm)")).toBe(`${L}, then ${A}; ([k7f3qm](../notes/k7f3qm-old-note.md))`);
    expect(link("Blocked by login-7f3q: see **login-7f3q**")).toBe(`Blocked by ${L}: see **${L}**`);
    expect(link("- [ ] ~~Remember me~~ (dropped: moved to login-7f3q)")).toBe(`- [ ] ~~Remember me~~ (dropped: moved to ${L})`);
    // A code span that holds exactly one ID is linked as a whole.
    expect(link("Run `login-7f3q` first")).toBe("Run [`login-7f3q`](login-7f3q-login-rejects-valid-emails.md) first");
    // Linking twice changes nothing.
    expect(link(link("See login-7f3q and `login-7f3q`."))).toBe(link("See login-7f3q and `login-7f3q`."));
  });

  it("links nothing else", () => {
    const untouched = [
      "an unknown ID such as signup-4k2d",
      "a prefix: login, login-7f3, login-",
      "a longer word: login-7f3qx, xlogin-7f3q, login-7f3q-form, re-login-7f3q",
      "a file name: login-7f3q-login-rejects-valid-emails.md and login-7f3q.md",
      "a path: work/issues/login-7f3q and src/login-7f3q/index.ts",
      "the item itself: self-2abc",
      "an existing link: [the bug](login-7f3q-login-rejects-valid-emails.md) and [login-7f3q](../x.md)",
      "an image: ![login-7f3q](login-7f3q.png)",
      "a URL: https://git.example/owner/repo/issues/login-7f3q and <https://example.org/login-7f3q>",
      "a longer code span: `mdpt show login-7f3q` and `login-7f3q auth-k2m4`",
      "a double-backtick span: ``git log --grep login-7f3q``",
      "another project's item: app:login-7f3q",
      `a marker or tag: ${"mdpt"}:login-7f3q, #login-7f3q, @login-7f3q`,
      "an imported number: #1086 and #7",
      "an uppercase lookalike: Login-7f3q and LOGIN-7F3Q",
      "    login-7f3q in an indented code block",
      "\tlogin-7f3q after a tab",
    ];
    for (const text of untouched) expect(link(text), text).toBe(text);
    const fenced = "Before login-7f3q\n```sh\nmdpt show login-7f3q\nlogin-7f3q\n```\n~~~\nauth-k2m4\n~~~\nAfter auth-k2m4";
    expect(link(fenced)).toBe(`Before ${L}\n\`\`\`sh\nmdpt show login-7f3q\nlogin-7f3q\n\`\`\`\n~~~\nauth-k2m4\n~~~\nAfter ${A}`);
  });

  it("links the typed sections of a body and leaves the generated ones alone", () => {
    const body = "<!-- work:section goal -->\n## Goal\nFollows login-7f3q.\n\n<!-- work:generated related -->\n## Related\n- Related: login-7f3q\n";
    expect(linkBody(body, from, byId)).toBe(
      `<!-- work:section goal -->\n## Goal\nFollows ${L}.\n\n<!-- work:generated related -->\n## Related\n- Related: login-7f3q\n`,
    );
  });

  it("links IDs whenever mdpt writes an item: new, edit, log, the status commands and the criteria", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Reliable sign-in");
    const bug = make(project, "task", "Login rejects valid emails", {
      sections: { goal: `Part of ${goal.id}; not of ${goal.id}x or \`mdpt show ${goal.id}\`.` },
      accept: [`Agrees with ${goal.id}`],
    });
    const G = `[${goal.id}](../goals/${name(goal)})`;
    expect(getSection(bug.body, "goal")).toBe(`Part of ${G}; not of ${goal.id}x or \`mdpt show ${goal.id}\`.`);
    expect(getSection(bug.body, "acceptance")).toBe(`- [ ] Agrees with ${G}`);
    const B = `[${bug.id}](../issues/${name(bug)})`;
    expect(getSection(actions.log(project, goal.id, `Waiting for ${bug.id}.`).body, "log")).toMatch(
      new RegExp(`Waiting for ${B.replace(/[[\]().]/g, "\\$&")}\\.$`),
    );
    expect(getSection(actions.editSection(project, goal.id, "Scope", `Only what ${bug.id} needs.\n\n    ${bug.id} in a code block`).item.body, "scope")).toBe(
      `Only what ${B} needs.\n\n    ${bug.id} in a code block`,
    );
    actions.tick(project, bug.id, [1]);
    actions.strike(project, goal.id, [1], { reason: `covered by ${bug.id}` });
    expect(getSection(project.resolve(goal.id).body, "exit-criteria")).toBe(`- [ ] ~~It works~~ (dropped: covered by ${B})`);
    const closed = actions.close(project, bug.id, { outcome: `Fixed; ${goal.id} can go on. Itself: ${bug.id}.` });
    expect(getSection(closed.body, "outcome")).toBe(`Fixed; ${G} can go on. Itself: ${bug.id}.`);
    // The link follows a rename of its target, and a write never links twice.
    const renamed = actions.setFields(project, goal.id, ["title=Sign-in that works"]);
    actions.log(project, bug.id, "Another entry.");
    expect(getSection(project.resolve(bug.id).body, "goal")).toBe(
      `Part of [${goal.id}](../goals/${name(renamed)}); not of ${goal.id}x or \`mdpt show ${goal.id}\`.`,
    );
    // Two items created in one go link each other; an ID that does not exist yet is not linked.
    const [x, y] = project.createMany([
      { type: "note", kind: "note", title: "First of two", id: "first-2aaa", body: "<!-- work:section note -->\n## Note\nSee second-2bbb and third-2ccc.\n" },
      { type: "note", kind: "note", title: "Second of two", id: "second-2bbb", body: "<!-- work:section note -->\n## Note\nSee first-2aaa.\n" },
    ]);
    expect(getSection(x!.body, "note")).toBe("See [second-2bbb](second-2bbb-second-of-two.md) and third-2ccc.");
    expect(getSection(y!.body, "note")).toBe("See [first-2aaa](first-2aaa-first-of-two.md).");
  });

  it("reports IDs a hand edit left unlinked in open items and links them with mdpt views", () => {
    const project = tempProject();
    const goal = make(project, "goal", "Reliable export");
    const task = make(project, "task", "Write the exporter");
    const done = finish(project, make(project, "task", "Closed long ago").id);
    for (const item of [task, done]) {
      const file = path.join(project.root, item.file);
      writeFileSync(file, readFileSync(file, "utf8").replace("Goal of ", `Typed by hand: ${goal.id}. Goal of `));
    }
    // Open items only: a closed one is a record and is left alone by the check.
    expect(check(new Project(project.root), { quick: true }).filter((f) => f.code === "unlinked")).toEqual([
      { level: "info", code: "unlinked", item: task.id, message: `${task.id} mentions item IDs that are not links; mdpt views links them` },
    ]);
    expect(cli(project, ["views"])).toContain("Rewrote");
    expect(getSection(new Project(project.root).resolve(task.id).body, "goal")).toBe(
      `Typed by hand: [${goal.id}](../goals/${name(goal)}). Goal of Write the exporter.`,
    );
    expect(check(new Project(project.root), { quick: true }).filter((f) => f.code === "unlinked")).toEqual([]);
  });

  it("never links imported numbers in new text, while they still resolve", () => {
    const project = tempProject();
    const old = make(project, "task", "Imported long ago");
    actions.setFields(project, old.id, ["legacy=1086"]);
    const fresh = make(project, "task", "Follows the old one", { sections: { goal: "Continues #1086 and #7." } });
    expect(getSection(fresh.body, "goal")).toBe("Continues #1086 and #7.");
    expect(cli(project, ["show", "#1086"])).toContain("# Imported long ago");
    expect(check(project, { quick: true }).filter((f) => f.code === "unlinked")).toEqual([]);
  });
});
