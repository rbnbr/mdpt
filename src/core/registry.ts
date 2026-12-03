import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import YAML from "yaml";
import { isProject } from "./config.ts";
import { MARKER_PREFIX } from "./ids.ts";
import { Project } from "./project.ts";
import { TERMINAL, type Item } from "./types.ts";
import { UserError } from "./util.ts";

function expand(root: string, value: string): string {
  const home = value.startsWith("~/") ? path.join(os.homedir(), value.slice(2)) : value;
  return path.resolve(root, home);
}

/** Per-user settings, outside every repository: `$XDG_CONFIG_HOME/mdpt/config.yaml`, else `~/.config/mdpt/config.yaml`. */
export function userConfigFile(): string {
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "mdpt", "config.yaml");
}

/** The user's own commons (`commons:` in the user config), resolved against the config file's directory. */
function userCommons(): string | undefined {
  const file = userConfigFile();
  if (!existsSync(file)) return undefined;
  const value = (YAML.parse(readFileSync(file, "utf8")) as { commons?: unknown } | null)?.commons;
  return typeof value === "string" && value.trim() ? expand(path.dirname(file), value.trim()) : undefined;
}

/** The commons: the project's `commons:` setting, else the user's, else none. */
export function commonsRoot(project: Project): string | undefined {
  const setting = project.config.commons;
  if (setting === "none") return undefined;
  const dir = setting ? expand(project.root, setting) : userCommons();
  if (!dir) return undefined;
  if (!isProject(dir) || path.resolve(dir) === project.root) return undefined;
  return path.resolve(dir);
}

export function openCommons(project: Project): Project | undefined {
  const root = commonsRoot(project);
  return root ? new Project(root) : undefined;
}

/** Projects reachable from this one by key: its configured `projects` and the commons. */
export function linkedProjects(project: Project): Map<string, Project> {
  const linked = new Map<string, Project>();
  for (const [key, dir] of Object.entries(project.config.projects)) {
    const root = expand(project.root, dir);
    if (isProject(root) && root !== project.root) linked.set(key, new Project(root));
  }
  const commons = openCommons(project);
  if (commons) linked.set(commons.config.key || "commons", commons);
  return linked;
}

export interface Located {
  project: Project;
  key?: string;
  item: Item;
}

/** Resolves `id`, an imported `#number` or a cross-project `key:id` / `key:#number`. */
export function locate(project: Project, ref: string): Located {
  const cross = /^([a-z0-9][a-z0-9_-]*):(?!\/\/)(.+)$/i.exec(ref.trim());
  if (cross && !new RegExp(`^${MARKER_PREFIX}`).test(ref.trim())) {
    const key = cross[1]!;
    if (key === project.config.key) return { project, item: project.resolve(cross[2]!) };
    const target = linkedProjects(project).get(key);
    if (!target) {
      throw new UserError(
        `Unknown project key "${key}". Add it under projects: in work/config.yaml (known: ${[...linkedProjects(project).keys()].join(", ") || "none"}).`,
      );
    }
    return { project: target, key, item: target.resolve(cross[2]!) };
  }
  return { project, item: project.resolve(ref) };
}

export function tryLocate(project: Project, ref: string): Located | undefined {
  try {
    return locate(project, ref);
  } catch {
    return undefined;
  }
}

export interface Rule {
  origin: string;
  item: Item;
}

/**
 * Rules in force: active rules, and current notes tagged `preference` or `decision`, of the commons and of the
 * project. A project decision that supersedes a commons rule (`supersedes: [commons:id]`)
 * replaces it for this project only.
 */
export function rulesInForce(project: Project): Rule[] {
  const own = project.items();
  const overridden = new Set(own.filter((i) => i.status === "active").flatMap((i) => i.supersedes));
  const pick = (items: Item[]) =>
    items.filter(
      (i) =>
        (i.kind === "rule" && i.status === "active") ||
        (i.kind === "note" && !TERMINAL.has(i.status) && (i.tags.includes("preference") || i.tags.includes("decision"))),
    );
  const commons = openCommons(project);
  const shared = commons
    ? pick(commons.items())
        .filter((i) => !overridden.has(`${commons.config.key}:${i.id}`))
        .map((item) => ({ origin: commons.config.key || "commons", item }))
    : [];
  return [...shared, ...pick(own).map((item) => ({ origin: project.config.key, item }))];
}
