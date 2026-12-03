// Runs before `npm publish` (prepublishOnly): a release is published only from a clean checkout whose
// commit carries the tag of the package's version, so the package matches a reviewed, tagged commit.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const git = (...args: string[]) => {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return undefined;
  }
};

const problems: string[] = [];
const status = git("status", "--porcelain");
if (status === undefined) problems.push("this is not a Git checkout");
else if (status) problems.push("the working tree has uncommitted changes");
const tags = (git("tag", "--points-at", "HEAD") ?? "").split("\n");
if (!tags.includes(`v${version}`)) problems.push(`HEAD is not tagged v${version}`);

if (problems.length) {
  console.error(`Refusing to publish mdpt ${version}: ${problems.join("; ")}.`);
  process.exit(1);
}
