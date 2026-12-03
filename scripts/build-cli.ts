// Bundles the CLI and the viewer server into dist/cli/mdpt.js for the npm package: Node does not
// strip types under node_modules, so an installed mdpt runs JavaScript. A checkout runs src/ directly.
//
//   node scripts/build-cli.ts      (part of npm run build)
import { execFileSync } from "node:child_process";
import { build } from "esbuild";

/** Output of a Git command in this checkout, "" without Git. */
const git = (...args: string[]) => {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};
const head = git("rev-parse", "--short", "HEAD");
// `mdpt version` names this commit, so a locally installed build shows what it was built from.
const commit = head && git("status", "--porcelain", "--untracked-files=no") ? `${head}-dirty` : head;

await build({
  entryPoints: ["src/cli/main.ts"],
  outfile: "dist/cli/mdpt.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  define: { MDPT_BUILD: JSON.stringify(commit) },
  // The yaml package is CommonJS and loads Node built-ins with require, which an ES module lacks.
  banner: { js: 'import { createRequire as mdptCreateRequire } from "node:module";\nconst require = mdptCreateRequire(import.meta.url);' },
  // Bundled packages keep their license comments at the end of the file.
  legalComments: "eof",
  logLevel: "warning",
});
