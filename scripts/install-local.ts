// Installs this checkout as the global mdpt package, the way `npm install -g @rbnbr/mdpt` would: build, pack,
// install. Your projects then run this build, not the sources, until you run it again.
//
//   npm run install:local
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const { name, version } = JSON.parse(readFileSync("package.json", "utf8")) as { name: string; version: string };
// npm runs this script and names its own entry point, which also works where npm is a .cmd shim (Windows).
const npm = (...args: string[]) =>
  process.env.npm_execpath
    ? execFileSync(process.execPath, [process.env.npm_execpath, ...args], { stdio: "inherit" })
    : execFileSync("npm", args, { stdio: "inherit", shell: process.platform === "win32" });

const scratch = mkdtempSync(path.join(os.tmpdir(), "mdpt-install-"));
try {
  npm("pack", "--pack-destination", scratch); // prepack builds the CLI and the viewer
  npm("install", "--global", "--no-audit", "--no-fund", path.join(scratch, `${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
