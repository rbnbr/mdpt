/*
 * The item-ID pattern, without Node imports: the CLI (ids.ts, links.ts) and the viewer's inline
 * Markdown share it. An ID is a topic word (or two) and four random characters, `csv-7f3q`, or a
 * short ID of six random characters (`k7f3qm`). See ids.ts for how they are made.
 */

/** Longest word of an ID: room for German compounds such as "fremdwaehrungsbuchungen" (23). */
export const MAX_WORD = 24;
export const WORD = `[a-z]{2,${MAX_WORD}}`;
/** Four characters of lowercase base-31 without 0, 1, i, l and o, at least one of them a digit. */
const RANDOM = "(?=[2-9a-hjkmnp-z]{0,3}[2-9])[2-9a-hjkmnp-z]{4}";
/** A short ID: six random characters, the first a letter. */
const SHORT_ID = "[a-hjkmnp-z][2-9a-hjkmnp-z]{5}";
/** Regex source of either ID form. */
export const ID_SOURCE = `(?:${WORD}(?:-${WORD})?-${RANDOM}|${SHORT_ID})`;
