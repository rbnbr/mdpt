/**
 * The built-in body sections of items: stable key, visible heading, description and the other
 * headings that mean the same. Their order here is their order in every item file.
 */
export interface SectionInfo {
  key: string;
  heading: string;
  /** What belongs in the section; printed when a command is refused for it and in the guides. */
  description: string;
  /** Headings of imported trackers or hand-written bodies that map to this section. */
  aliases?: string[];
  /** Written by mdpt from other data; never edited by hand or through `mdpt edit`. */
  generated?: boolean;
}

const INVESTIGATION_PURPOSE =
  "What was checked before recording this, so the item is self-contained: the search for duplicates, problems with the item itself, related files and items, and the relevant context. When no full investigation was done, say why.";

export const CATALOGUE: readonly SectionInfo[] = [
  { key: "goal", heading: "Goal", description: "What should be true when this is done and why it matters, in one or two sentences." },
  {
    key: "symptom",
    heading: "Symptom",
    description: "What is observed and how it deviates from the intended behaviour, with evidence: the command and its output, a message, a screenshot.",
    aliases: ["Problem"],
  },
  { key: "hypothesis", heading: "Hypothesis", description: "The claim the experiment tests, stated so that a result can refute it." },
  { key: "direction", heading: "Direction", description: "The ongoing focus and why it has no end state." },
  { key: "note", heading: "Note", description: "The knowledge itself: what holds, where it applies and how to use it." },
  { key: "idea", heading: "Idea", description: "The suggestion and what it would improve. An idea is not an instruction." },
  { key: "question", heading: "Question", description: "One question the owner has to decide, with what depends on the answer." },
  { key: "rule", heading: "Rule", description: "The rule in one or two sentences, as it should be followed." },
  { key: "options", heading: "Options", description: "At least two options as a list, each with its consequence." },
  { key: "recommendation", heading: "Recommendation", description: "The recommended option and the reason." },
  { key: "answer", heading: "Answer", description: "The owner's decision, written by `mdpt decide`." },
  { key: "why", heading: "Why", description: "The reason behind the rule or the answer." },
  { key: "investigation", heading: "Investigation", description: INVESTIGATION_PURPOSE },
  { key: "scope", heading: "Scope", description: "What is included and what is explicitly left out." },
  { key: "root-cause", heading: "Root cause", description: "Why the symptom occurs, with the evidence that confirms it." },
  {
    key: "protocol",
    heading: "Protocol",
    description: "Fixed before the first run: arms and baseline, data and cases, metric, decision rule, stop rule and budget.",
  },
  {
    key: "relevant-files",
    heading: "Relevant files",
    description: "One line per ref: the link, then why the file or directory matters. A path the work will create goes into Scope or Preferred fix direction.",
  },
  {
    key: "preferred-fix-direction",
    heading: "Preferred fix direction",
    description: "The preferred approach, the alternatives rejected and the constraints a fix must respect. Update it when the approach changes.",
    aliases: ["Fix direction", "Approach"],
  },
  {
    key: "acceptance",
    heading: "Acceptance",
    description: "Verifiable criteria as checkboxes, at least one. All must be ticked or struck before closing.",
    aliases: ["Acceptance criteria", "Done when", "Criteria"],
  },
  {
    key: "exit-criteria",
    heading: "Exit criteria",
    description: "Verifiable criteria as checkboxes, at least one. All must be ticked or struck before closing.",
  },
  { key: "disposition", heading: "Disposition", description: "What became of the idea and why, written when it is closed, dropped or parked." },
  {
    key: "outcome",
    heading: "Outcome",
    description: "What came out of it, the evidence (test, KPI, commit, screenshot) and follow-ups, in at most about eight lines.",
    aliases: ["Resolution", "Result"],
  },
  { key: "decisions", heading: "Decisions", description: "The answered questions of this item, written by mdpt.", generated: true },
  { key: "related", heading: "Related", description: "Links to the parent, children, dependencies and related items, written by mdpt.", generated: true },
  { key: "reviews", heading: "Reviews", description: "Dated review verdicts of a direction, written by `mdpt review`." },
  { key: "log", heading: "Log", description: "Dated one-line progress entries, written by `mdpt log` and the status commands." },
];

const BY_KEY = new Map(CATALOGUE.map((s) => [s.key, s]));
const RANK = new Map(CATALOGUE.map((s, index) => [s.key, index]));
/** Sections a project adds sit after the authored built-in ones and before the outcome. */
const CUSTOM_RANK = RANK.get("disposition")! - 0.5;

export function slugKey(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

const NAME_TO_KEY = new Map<string, string>();
for (const section of CATALOGUE) {
  NAME_TO_KEY.set(section.key, section.key);
  NAME_TO_KEY.set(slugKey(section.heading), section.key);
  for (const alias of section.aliases ?? []) NAME_TO_KEY.set(slugKey(alias), section.key);
}

/** The section key a heading, alias or key names; unknown names become their own slug. */
export function sectionKey(name: string): string {
  const slug = slugKey(name.replace(/^#+\s*/, ""));
  return NAME_TO_KEY.get(slug) ?? slug;
}

export function sectionInfo(key: string): SectionInfo | undefined {
  return BY_KEY.get(key);
}

export function sectionRank(key: string): number {
  return RANK.get(key) ?? CUSTOM_RANK;
}

export function isGeneratedSection(key: string): boolean {
  return BY_KEY.get(key)?.generated === true;
}

/** Flags of `mdpt new` that fill a section under another name than its key. */
const SECTION_ALIASES: Record<string, string> = { fix: "preferred-fix-direction", recommend: "recommendation" };
/** Sections that take their text from a dedicated flag (--accept, --option, --ref) or from a status command. */
const NO_SECTION_FLAG = new Set(["acceptance", "exit-criteria", "relevant-files", "disposition", "outcome", "answer", "log", "reviews"]);

/** The flag of `mdpt new` that fills a section with text. */
export function sectionFlag(key: string): string | undefined {
  if (NO_SECTION_FLAG.has(key)) return undefined;
  return Object.entries(SECTION_ALIASES).find(([, k]) => k === key)?.[0] ?? key;
}
