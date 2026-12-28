// A person's message as the Markdown that shows it: only Herdr's Markdown text can be selected, and what a person typed is
// shown and copied as typed, whatever marks it holds. Pure: it imports no Herdr and no kit.

/** Every mark Markdown may read as its own, which are the ones a backslash before them takes back. */
const MARKS = /[!-/:-@[-`{-~]/g;

const LINE_BREAK = /\r\n|[\n\r]/;

/** The space or tab a line starts with: as a character reference, since Markdown drops the one written there. */
const heldIndent = (line: string): string => line.replace(/^[ \t]/, (blank) => (blank === " " ? "&#32;" : "&#9;"));

/**
 * Writes a text as Markdown that reads as that text: one paragraph with every mark taken as itself and every line break and
 * blank kept.
 *
 * @param {string} text - The text as typed.
 * @returns {string} The Markdown; the blanks at the text's end are left out.
 */
export const asTyped = (text: string): string =>
  text
    .trimEnd()
    .split(LINE_BREAK)
    .map((line) => heldIndent(line.replace(MARKS, "\\$&")))
    .join("\\\n");
