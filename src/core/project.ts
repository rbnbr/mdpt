import { existsSync } from "node:fs";
import path from "node:path";
import { CONFIG_FILE, configPath, findRoot, OLDEST_FORMAT, parseConfig, WORK_DIR, type Config } from "./config.ts";
import { listOwn, readOwn, Refused, removeOwn, symlinkOn, withLock, writeAtomic } from "./fsutil.ts";
import { gitRoot } from "./git.ts";
import { MARKER_PREFIX, newId, SAFE_ID, slugify, topicWord } from "./ids.ts";
import { parseItem, serializeItem } from "./items.ts";
import { linkBody, refreshGenerated } from "./links.ts";
import { stateDir, statePath } from "./state.ts";
import { buildSchema, DEFAULT_KIND, type Schema } from "./schema.ts";
import { ITEM_TYPES, TYPE_FOLDERS, type Item, type ItemType } from "./types.ts";
import { validZone } from "./time.ts";
import { decodeLink, isoTime, slashed, UserError } from "./util.ts";
import { writeViews } from "./views.ts";

export interface LoadProblem {
  file: string;
  message: string;
  /** A symlink or an oversized file that mdpt does not read, rather than a broken item. */
  skipped?: boolean;
}

/** Fields of an item to create; `word` is the ID's topic word (default: derived from the title). */
export type NewItem = Partial<Item> & { type: ItemType; title: string; word?: string };

/**
 * Why `dir`, whose work/ has no configuration, is no project. Usually an older checkout of a project that
 * has since been migrated (its configuration had another name then): a fresh configuration would mix formats.
 */
export function workWithoutConfig(dir: string): string {
  return (
    `${dir} has a ${WORK_DIR}/ folder but no ${WORK_DIR}/${CONFIG_FILE}. If this checkout is older than its project's move to the current format, ` +
    `pull or merge that branch first; mdpt init starts a tracker only where ${WORK_DIR}/ is missing or empty.`
  );
}

/** Why this tool cannot read the project's work/, when its format predates OLDEST_FORMAT. */
export function unsupportedFormat(project: Project): string | undefined {
  const { format, name } = project.config;
  if (format >= OLDEST_FORMAT) return undefined;
  return `${name} uses work/ format ${format}, written by a pre-release version; this mdpt reads format ${OLDEST_FORMAT} and later (\`format: ${OLDEST_FORMAT}\` in ${WORK_DIR}/${CONFIG_FILE}).`;
}

export class Project {
  readonly root: string;
  readonly config: Config;
  readonly workDir: string;
  private cache?: Item[];
  /** Lookups over `cache`, built on first use and dropped with it. */
  private idIndex?: Map<string, Item>;
  private childIndex?: Map<string, Item[]>;
  private problems: LoadProblem[] = [];
  private kinds?: Schema;

  constructor(root: string) {
    this.root = path.resolve(root);
    // The configuration is read like every other file of work/: never through a symlink.
    this.config = parseConfig(readOwn(this.root, configPath(this.root)) ?? "", path.basename(this.root));
    this.workDir = path.join(this.root, WORK_DIR);
  }

  /** The kinds of this project: the built-in ones with the overrides and additions of `templates:`. */
  get schema(): Schema {
    return (this.kinds ??= buildSchema(this.config.templates));
  }

  /** Opens the project at `root`, or the nearest one above `cwd`. */
  static open(options: { root?: string; cwd?: string } = {}): Project {
    const start = options.root ?? options.cwd ?? process.cwd();
    const root = options.root ? path.resolve(options.root) : findRoot(start);
    if (!root || !existsSync(configPath(root))) {
      // A work/ folder without its configuration, here or at the repository's root, is no project; saying so beats "not found".
      const bare = (options.root ? [root] : [path.resolve(start), gitRoot(start)]).find((dir) => dir && existsSync(path.join(dir, WORK_DIR)));
      if (bare) throw new UserError(workWithoutConfig(bare));
      // --root names the project itself; only the working directory is searched upwards.
      const where = options.root ? `at ${start}` : `at or above ${start}`;
      throw new UserError(`No mdpt project found ${where}. Run \`mdpt init\` in the repository root.`);
    }
    const project = new Project(root);
    const unsupported = unsupportedFormat(project);
    if (unsupported) throw new UserError(unsupported);
    return project;
  }

  /** The folder of this checkout's local, uncommitted state (src/core/state.ts). */
  get stateDir(): string {
    return stateDir(this.root);
  }

  /** Configured display time zone; undefined is the local one (also for an invalid name, which check reports). */
  get zone(): string | undefined {
    return validZone(this.config.timezone);
  }

  get isGit(): boolean {
    return gitRoot(this.root) !== undefined;
  }

  relative(file: string): string {
    return slashed(path.relative(this.root, file)) || ".";
  }

  /** The folder that holds items of `type`. */
  folder(type: ItemType): string {
    return path.join(this.workDir, TYPE_FOLDERS[type]);
  }

  /** The type folders. */
  private itemDirs(): string[] {
    return ITEM_TYPES.map((type) => this.folder(type));
  }

  /** Item files of the type folders; the generated README.md files are not items. A symlinked folder is not listed. */
  itemFiles(): string[] {
    return this.itemDirs().flatMap((dir) =>
      listOwn(this.root, dir)
        .filter((name) => name.endsWith(".md") && name !== "README.md")
        .map((name) => path.join(dir, name)),
    );
  }

  items(): Item[] {
    if (this.cache) return this.cache;
    this.problems = [];
    const items: Item[] = [];
    const links = new Set(this.itemDirs().flatMap((dir) => symlinkOn(this.root, dir) ?? []));
    for (const link of links)
      this.problems.push({
        file: this.relative(link),
        message: `${this.relative(link)} is a symlink; mdpt reads and writes no item through one`,
        skipped: true,
      });
    for (const file of this.itemFiles()) {
      try {
        items.push(parseItem(readOwn(this.root, file)!, this.relative(file)));
      } catch (error) {
        this.problems.push({ file: this.relative(file), message: (error as Error).message, skipped: error instanceof Refused });
      }
    }
    this.cache = items;
    return items;
  }

  loadProblems(): LoadProblem[] {
    this.items();
    return this.problems;
  }

  byId(): Map<string, Item> {
    const items = this.items();
    return (this.idIndex ??= new Map(items.map((item) => [item.id, item])));
  }

  /** Resolves an ID, a unique ID prefix, or an imported tracker number such as `#1086`. */
  resolve(ref: string): Item {
    const wanted = ref.trim().replace(new RegExp(`^${MARKER_PREFIX}`), "");
    const items = this.items();
    const legacy = /^#?(\d+)$/.exec(wanted);
    if (legacy) {
      const number = String(Number(legacy[1]));
      const match = items.filter((item) => item.legacy !== undefined && String(Number(item.legacy)) === number);
      if (match.length === 1) return match[0]!;
      if (match.length > 1) throw new UserError(`Imported number #${number} is ambiguous: ${match.map((i) => i.id).join(", ")}`);
      throw new UserError(`No item with imported number #${number}.`);
    }
    const exact = items.find((item) => item.id === wanted);
    if (exact) return exact;
    if (wanted.length >= 3) {
      const candidates = items.filter((item) => item.id.startsWith(wanted));
      if (candidates.length === 1) return candidates[0]!;
      if (candidates.length > 1) {
        throw new UserError(`"${wanted}" is ambiguous: ${candidates.map((i) => `${i.id} ${i.title}`).join("; ")}`);
      }
    }
    throw new UserError(`No item "${ref}". Use \`mdpt search\` or \`mdpt list --all\`.`);
  }

  tryResolve(ref: string | undefined): Item | undefined {
    if (!ref) return undefined;
    try {
      return this.resolve(ref);
    } catch {
      return undefined;
    }
  }

  /** Runs `fn` under this checkout's lock in .mdpt/lock. */
  lock<T>(fn: () => T): T {
    return withLock(statePath(this.root, "lock", true), fn);
  }

  invalidate(): void {
    this.cache = undefined;
    this.idIndex = undefined;
    this.childIndex = undefined;
    this.kinds = undefined;
  }

  /** The file an item is written to; an ID that is no plain word could name a path outside work/. */
  private itemPath(type: ItemType, id: string, title: string): string {
    if (!SAFE_ID.test(id)) throw new UserError(`Invalid ID "${id}": use letters, digits, - and _ only.`);
    return path.join(this.folder(type), `${id}-${slugify(title)}.md`);
  }

  create(fields: NewItem): Item {
    return this.createMany([fields])[0]!;
  }

  /** Creates items under one lock; IDs are generated (from `word` or the title's topic) unless given and must be unused. */
  createMany(entries: NewItem[]): Item[] {
    return this.lock(() => {
      this.invalidate();
      const taken = new Set(this.items().map((item) => item.id));
      const date = isoTime();
      const created = entries.map(({ word, ...fields }) => {
        const id = fields.id ?? newId(taken, word ?? topicWord(fields.title, fields.kind === "milestone" ? "milestone" : fields.type));
        if (taken.has(id)) throw new UserError(`Item ${id} already exists.`);
        taken.add(id);
        const file = this.itemPath(fields.type, id, fields.title);
        const item: Item = {
          depends: [],
          related: [],
          supersedes: [],
          tags: [],
          metrics: [],
          refs: [],
          extra: {},
          body: "",
          kind: DEFAULT_KIND[fields.type],
          status: this.schema.of({ type: fields.type, kind: fields.kind }).lifecycle.initial,
          ...fields,
          created: fields.created || date,
          updated: fields.updated || fields.created || date,
          id,
          file: this.relative(file),
        };
        writeAtomic(this.root, file, serializeItem(item));
        return item;
      });
      this.invalidate();
      // IDs typed into the new items become links once every item of this call exists.
      const byId = this.byId();
      for (const item of created) {
        const body = linkBody(item.body, item, byId);
        if (body === item.body) continue;
        item.body = body;
        writeAtomic(this.root, path.join(this.root, item.file), serializeItem(item));
      }
      this.invalidate();
      this.refreshGenerated();
      this.refreshViews();
      return created.map((item) => this.byId().get(item.id) ?? item);
    });
  }

  /**
   * Re-reads the item under the lock, applies `change`, stamps `updated` and writes it back. A changed
   * type or title (or `rename`) moves the file to its new folder or name and rewrites the links that pointed to it.
   */
  update(ref: string, change: (item: Item) => void, options: { touch?: boolean; rename?: boolean } = {}): Item {
    return this.lock(() => {
      this.invalidate();
      const current = this.resolve(ref);
      const file = path.join(this.root, current.file);
      const fresh = parseItem(readOwn(this.root, file)!, current.file);
      const title = fresh.title;
      const byId = this.byId();
      change(fresh);
      fresh.body = linkBody(fresh.body, fresh, byId);
      if (options.touch !== false) fresh.updated = isoTime();
      const target =
        fresh.title === title && !options.rename ? path.join(this.folder(fresh.type), path.basename(file)) : this.itemPath(fresh.type, fresh.id, fresh.title);
      if (target !== file) {
        fresh.file = this.relative(target);
        writeAtomic(this.root, target, serializeItem(fresh));
        removeOwn(this.root, file);
        this.invalidate();
        this.relink(new Map([[file, target]]));
      } else {
        writeAtomic(this.root, file, serializeItem(fresh));
      }
      this.invalidate();
      this.refreshGenerated();
      this.refreshViews();
      return this.byId().get(fresh.id) ?? fresh;
    });
  }

  /** Rewrites relative Markdown links in item bodies after files moved (absolute old path → new path). */
  relink(moves: Map<string, string>): number {
    const previous = new Map([...moves].map(([from, to]) => [to, from]));
    let changed = 0;
    for (const item of this.items()) {
      const file = path.join(this.root, item.file);
      const before = path.dirname(previous.get(file) ?? file);
      const body = item.body.replace(/\]\(([^)\s]+)\)/g, (whole, target: string) => {
        if (/^([a-z]+:|#|\/)/i.test(target)) return whole;
        const [relative, anchor] = target.split("#", 2) as [string, string | undefined];
        const absolute = path.resolve(before, decodeLink(relative));
        const next = path
          .relative(path.dirname(file), moves.get(absolute) ?? absolute)
          .split(path.sep)
          .join("/");
        return next === path.posix.normalize(decodeLink(relative)) ? whole : `](${next}${anchor ? `#${anchor}` : ""})`;
      });
      if (body === item.body) continue;
      writeAtomic(this.root, file, serializeItem({ ...item, body }));
      changed++;
    }
    this.invalidate();
    return changed;
  }

  /** Links the item IDs typed into any item since it was last written by mdpt (hand edits, merges, migration); returns the files written. */
  linkAll(): string[] {
    return this.lock(() => {
      this.invalidate();
      const byId = this.byId();
      const changed: string[] = [];
      for (const item of this.items()) {
        const body = linkBody(item.body, item, byId);
        if (body === item.body) continue;
        writeAtomic(this.root, path.join(this.root, item.file), serializeItem({ ...item, body }));
        changed.push(item.file);
      }
      this.invalidate();
      return changed;
    });
  }

  /** Rewrites the generated Related and Decisions sections whose links changed; returns the files written. */
  refreshGenerated(): string[] {
    return refreshGenerated(this);
  }

  /** Rewrites the generated README.md views in work/; returns the files that changed. */
  refreshViews(): string[] {
    return writeViews(this);
  }

  children(id: string): Item[] {
    if (!this.childIndex) {
      const index = new Map<string, Item[]>();
      for (const item of this.items()) if (item.parent) index.set(item.parent, [...(index.get(item.parent) ?? []), item]);
      this.childIndex = index;
    }
    return [...(this.childIndex.get(id) ?? [])];
  }

  ancestors(item: Item): Item[] {
    const byId = this.byId();
    const chain: Item[] = [];
    const seen = new Set<string>([item.id]);
    let parent = item.parent ? byId.get(item.parent) : undefined;
    while (parent && !seen.has(parent.id)) {
      chain.unshift(parent);
      seen.add(parent.id);
      parent = parent.parent ? byId.get(parent.parent) : undefined;
    }
    return chain;
  }

  descendants(id: string): Item[] {
    const out: Item[] = [];
    const queue = [id];
    const seen = new Set(queue);
    while (queue.length) {
      const next = queue.shift()!;
      for (const child of this.children(next)) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        out.push(child);
        queue.push(child.id);
      }
    }
    return out;
  }
}
