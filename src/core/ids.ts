import { randomInt } from "node:crypto";
import { ID_SOURCE, MAX_WORD, WORD } from "./idpattern.ts";
import { UserError } from "./util.ts";

/*
 * An ID is a topic word (or two) and four random characters: `csv-7f3q`. The word is a
 * mnemonic chosen when the item is created and never changes; the random part keeps IDs unique.
 * Random characters are lowercase base-31 without the look-alikes 0, 1, i, l and o, with at least
 * one digit so that hyphenated words ("self-host") never look like IDs. Projects may also hold
 * short IDs of six random characters (`k7f3qm`), the form earlier trackers generated; both stay valid.
 */
const FIRST = "abcdefghjkmnpqrstuvwxyz";
const REST = "23456789abcdefghjkmnpqrstuvwxyz";

export const ID_PATTERN = new RegExp(`^${ID_SOURCE}$`);
/** The name of a code marker, `mdpt:ID`. */
export const MARKER_NAME = "mdpt";
/** Regex source of a marker's prefix, `mdpt:`. */
export const MARKER_PREFIX = `${MARKER_NAME}:`;
/**
 * What any ID, also a hand-written one outside the generated format, must be: a plain word that
 * names a file in its type folder, never a path.
 */
export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
/** Finds candidate item IDs in free text such as commit messages or code comments. */
export const ID_IN_TEXT = new RegExp(`(?<![A-Za-z0-9_-])${ID_SOURCE}(?![A-Za-z0-9_-])`, "g");

export function newId(taken: ReadonlySet<string>, word: string): string {
  for (;;) {
    let random = "";
    for (let i = 0; i < 4; i++) random += REST[randomInt(REST.length)]!;
    if (!/[2-9]/.test(random)) continue;
    const id = `${word}-${random}`;
    if (!taken.has(id)) return id;
  }
}

/** A short ID of six random characters, as projects may hold; for tests of mixed projects. */
export function shortId(taken: ReadonlySet<string>): string {
  for (;;) {
    let id = FIRST[randomInt(FIRST.length)]!;
    for (let i = 0; i < 5; i++) id += REST[randomInt(REST.length)]!;
    if (/[2-9]/.test(id) && !taken.has(id)) return id;
  }
}

// Words that say nothing about an item's topic: articles, prepositions, pronouns, vague
// adjectives, and the verbs titles usually start with ("Fix …", "Give the engine …").
const BLAND = new Set(
  (
    "a an the and or but nor of to in on at by for from with without into onto over under about after before between " +
    "through during per via vs than then as is are be been being was were it its this that these those there here " +
    "our their his her my your we they you i me us them who whom whose which what when where why how " +
    "all any both each every few more most other some such no not only own same so too very can will just should " +
    "now one two three four five first second third last next new old live local real full common better best " +
    "missing main general simple small large big proper whole remaining honest many several " +
    "add adds added make makes fix fixes fixed give gives let lets use uses using get gets set sets keep keeps " +
    "do does done find finds show shows support supports allow allows enable enables improve improves update " +
    "updates remove removes replace replaces rename move moves create creates build builds write writes " +
    "implement implements define defines handle handles run runs try test tests check checks prove proves " +
    "port ports wire wires migrate migrates measure measures establish extend extends plan plans " +
    "document documents record records track tracks ship ships drop drops reduce cut split merge refactor " +
    "clean cleanup ensure verify validate investigate evaluate explore research decide choose pick screen " +
    "calculate compute train steer score correct prevent avoid stop start restart integrate convert " +
    "issue issues item items task tasks work stuff thing things way ways part parts cycle phase milestone"
  ).split(" "),
);

// German titles (transliterated): their function words, and the words that mark a title as German.
// German titles start with the topic noun ("Festschreibung und Storno"), so no leading verb is dropped.
const GERMAN = new Set(
  (
    "der die das den dem des ein eine einer eines einem einen und oder aber sowie mit ohne fuer von vom zu zum zur " +
    "im in am an auf aus bei nach ueber unter vor als wie auch nicht nur noch schon wenn dass ob ist sind wird werden " +
    "wurde bleibt bleiben hat haben kann soll muss darf alle jede jeder jedes neue neuer neues eigene eigenen eigener " +
    "erste zweite inkl bzw etc per statt gegen durch bis seit zeigt zeigen meldet nennt prueft erzeugt richtig " +
    "korrekt sich sein seine ihre teil"
  ).split(" "),
);
const GERMAN_MARKERS = new Set("und der das des dem mit fuer ueber von vom zum zur ohne nach auf aus bei eine einer einem ist wird nicht sowie".split(" "));

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[äöüßæøå]/g, (c) => TRANSLITERATION[c] ?? c)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/**
 * The topic word mdpt proposes for a title: a "Topic: …" prefix if there is one, otherwise the
 * first telling word after the leading verb ("Fix the export of the report" gives "export"). A
 * mnemonic, not a description; `--word` overrides it.
 */
export function topicWord(title: string, fallback = "item"): string {
  const german = /[äöüß]/i.test(title) || words(title).some((w) => GERMAN_MARKERS.has(w));
  const telling = (text: string) =>
    words(text)
      .filter((w) => /^[a-z]{3,}$/.test(w) && !(german ? GERMAN : BLAND).has(w) && (german || !/^[a-z]{3,}(ly|[^e]ed)$/.test(w)))
      // Longer compounds are cut to the letters a word may have.
      .map((w) => w.slice(0, MAX_WORD));
  const colon = /^([^:]{1,40}):\s/.exec(title);
  if (colon && !/\d/.test(colon[1]!)) {
    const [word] = telling(colon[1]!);
    if (word) return word;
  }
  const rest = colon ? title.slice(colon[0].length) : title;
  const candidates = telling(rest);
  // English titles are mostly imperative; their first word is the verb unless it is the only telling one.
  const first = words(rest)[0];
  if (!german && candidates.length > 1 && candidates[0] === first) candidates.shift();
  return candidates[0] ?? fallback;
}

/** Normalizes an owner- or agent-chosen word: one or two words of 2 to MAX_WORD letters. */
export function parseWord(input: string): string {
  const parts = words(input);
  if (!parts.length || parts.length > 2 || parts.some((w) => !new RegExp(`^${WORD}$`).test(w))) {
    throw new UserError(`--word takes one or two words of 2 to ${MAX_WORD} letters, such as "csv" or "csv-export"; got "${input}".`);
  }
  return parts.join("-");
}

const TRANSLITERATION: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss", æ: "ae", ø: "oe", å: "aa" };

export function slugify(title: string, max = 48): string {
  const all = words(title);
  let slug = "";
  for (const word of all) {
    const next = slug ? `${slug}-${word}` : word;
    if (next.length > max) break;
    slug = next;
  }
  return slug || (all[0] ?? "item").slice(0, max);
}
