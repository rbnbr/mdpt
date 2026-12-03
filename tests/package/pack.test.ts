// The npm package as users get it: `npm pack` (which builds), the file list, and an installed copy
// that runs from node_modules. Slow (a full build), so it runs with `npm run test:package`.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
let base: string;
let mdpt: string;
let files: string[];
let env: NodeJS.ProcessEnv;

// Windows runs neither npm's nor the package's .cmd shims without a shell: npm runs from its own script
// there (npm_execpath, set by npm run), and the installed launcher with node.
const WINDOWS = process.platform === "win32";
const npm = (args: string[], options: Parameters<typeof execFileSync>[2]) =>
  WINDOWS && process.env.npm_execpath ? execFileSync(process.execPath, [process.env.npm_execpath, ...args], options) : execFileSync("npm", args, options);
/** The installed mdpt as a command and its leading arguments. */
const command = (...args: string[]): [string, string[]] => (WINDOWS ? [process.execPath, [mdpt, ...args]] : [mdpt, args]);

/** Runs the installed mdpt in `cwd`. */
const run = (cwd: string, ...args: string[]) => execFileSync(...command(...args), { cwd, env, encoding: "utf8" });

beforeAll(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "mdpt-package-"));
  // npm's cache and the user config stay inside the scratch folder.
  env = { ...process.env, npm_config_cache: path.join(base, "npm-cache"), XDG_CONFIG_HOME: path.join(base, "xdg") };
  // The build prepack would run, done first so its output stays out of npm pack's JSON.
  npm(["run", "build"], { cwd: ROOT, env, stdio: "ignore" });
  const packed = JSON.parse(String(npm(["pack", "--json", "--ignore-scripts", "--pack-destination", base], { cwd: ROOT, env, encoding: "utf8" }))) as [
    { filename: string; files: { path: string }[] },
  ];
  files = packed[0].files.map((f) => f.path);
  const app = path.join(base, "app");
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, "package.json"), '{ "name": "app", "private": true }\n');
  // A project with its own Git history, whose commit must not pass for mdpt's.
  execFileSync("git", ["init", "-q"], { cwd: app });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "app"], { cwd: app });
  npm(["install", "--offline", "--no-audit", "--no-fund", path.join(base, packed[0].filename)], { cwd: app, env, stdio: "ignore" });
  mdpt = WINDOWS ? path.join(app, "node_modules", "@rbnbr", "mdpt", "bin", "mdpt") : path.join(app, "node_modules", ".bin", "mdpt");
}, 300000);

afterAll(() => {
  if (base) fs.rmSync(base, { recursive: true, force: true });
});

describe("the npm package", () => {
  it("contains only the launcher, the build, the guides and the legal files", () => {
    const allowed = /^(bin\/mdpt|dist\/(cli|web)\/.+|guides\/[a-z-]+\.md|package\.json|README\.md|LICENSE|NOTICE|THIRD_PARTY_NOTICES\.md)$/;
    expect(files.filter((f) => !allowed.test(f))).toEqual([]);
    expect(files).toEqual(expect.arrayContaining(["bin/mdpt", "dist/cli/mdpt.js", "dist/web/index.html", "guides/main.md", "LICENSE", "NOTICE"]));
  });

  it("runs from node_modules without TypeScript sources or dependencies", () => {
    const project = path.join(base, "project");
    fs.mkdirSync(project);
    execFileSync("git", ["init", "-q"], { cwd: project });
    expect(run(path.join(base, "app"), "version")).toMatch(/^mdpt \d+\.\d+\.\d+ \(package [0-9a-f]{7,}(-dirty)?\)/);
    run(project, "init", "--name", "Demo", "--agents", "--skills");
    expect(fs.readFileSync(path.join(project, "AGENTS.md"), "utf8")).toContain("npm install -g @rbnbr/mdpt");
    run(project, "new", "task", "Try the package", "--goal", "It runs.", "--investigation", "None.", "--accept", "Runs");
    expect(run(project, "focus")).toContain("Demo");
    expect(run(project, "guide", "main")).toContain("mdpt focus");
  });

  it("serves the viewer from the bundled build", async () => {
    const project = path.join(base, "project");
    const server = spawn(...command("serve", "--port", "0"), { cwd: project, env });
    try {
      const url = await new Promise<string>((resolve, reject) => {
        server.stdout.on("data", (chunk: Buffer) => {
          const found = /http:\/\/\S+\//.exec(chunk.toString());
          if (found) resolve(found[0]);
        });
        server.on("exit", (code) => reject(new Error(`mdpt serve exited with ${code}`)));
      });
      const page = await fetch(url);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('<div id="root">');
    } finally {
      server.kill();
    }
  });
});
