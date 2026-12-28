// Splits the lines of a program a call ran into runs by syntax, for the chat to draw in the theme's colors. It reads
// JavaScript well enough to color it and never fails: what it does not know stays plain, and the runs of a line always
// join back into the line.
import type { SyntaxName } from "@herdr-ade/look";

/** A run of a line, and the syntax name whose color it takes; none for plain text. */
export type ProgramRun = { text: string; color: SyntaxName | undefined };

/**
 * The most characters that are read. Herdr stops a draw at about 50 ms, and each colored run is an element: 4000
 * characters of short words took most of that on a busy machine, and few people read a program that long in a chat.
 */
const MOST_READ = 2000;

/** What a run that is not a word or a pattern can be, in the order of the token's groups. */
const GROUPS = ["comment", "string", "number"] as const;

/**
 * A comment; a quoted text, open to its line's end, or a template, open to the program's; a number; a slash where a value
 * can start, which may open a pattern, looked back from only once it is there, or each blank of a long run would look back
 * over the run; a word.
 */
const TOKEN =
  /(\/\/.*|\/\*[^]*?(?:\*\/|$))|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\[^])*`?)|(\b\d[\w.]*)|\/(?<=(?:[(,=:[!&|?{;>]|\breturn)\s*\/)|[\p{L}_$][\p{L}\p{N}_$]*/gu;

/** The longest pattern looked for, in characters: each slash of a hostile program would else read all that follows it. */
const MOST_PATTERN = 100;
const FLAGS = /[a-z]*/y;

/** Where the pattern that starts at a slash ends, after its flags; undefined when no slash closes it on its line. */
function patternEnd(code: string, from: number): number | undefined {
  let inClass = false;
  for (let at = from + 1; at < from + MOST_PATTERN && at < code.length; at += 1) {
    const char = code[at];
    if (char === "\n") return undefined;
    if (char === "\\") at += 1;
    else if (char === "[") inClass = true;
    else if (char === "]") inClass = false;
    else if (char === "/" && !inClass) {
      FLAGS.lastIndex = at + 1;
      return at + 1 + (FLAGS.exec(code)?.[0].length ?? 0);
    }
  }
  return undefined;
}

const KEYWORDS = new Set(
  "as async await break case catch class const continue default delete do else export extends finally for from function if import in instanceof let new of return static switch throw try typeof var void while yield".split(
    " ",
  ),
);
const LITERALS = new Set(["true", "false", "null", "undefined"]);

/** The syntax name of a word: none for a member's name, unless it is called, and for any other name. */
function wordColor(code: string, word: string, at: number): SyntaxName | undefined {
  const member = code[at - 1] === ".";
  if (!member && KEYWORDS.has(word)) return "keyword";
  if (!member && LITERALS.has(word)) return "boolean";
  return code[at + word.length] === "(" ? "function" : undefined;
}

/** What the token found at a place is: where it ends, and its syntax name; none for plain text. */
function tokenAt(code: string, match: RegExpExecArray): { end: number; color: SyntaxName | undefined } {
  const [text, ...groups] = match;
  const end = match.index + text.length;
  const group = groups.findIndex((held) => held !== undefined);
  if (group !== -1) return { end, color: GROUPS[group] };
  if (text !== "/") return { end, color: wordColor(code, text, match.index) };
  const closed = patternEnd(code, match.index);
  return closed === undefined ? { end, color: undefined } : { end: closed, color: "string" };
}

/** The runs of a text, plain ones that follow each other joined. */
function runsOf(code: string): ProgramRun[] {
  const runs: ProgramRun[] = [];
  let plainFrom = 0;
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(code); match !== null; match = TOKEN.exec(code)) {
    const { end, color } = tokenAt(code, match);
    TOKEN.lastIndex = end;
    if (color === undefined) continue;
    if (match.index > plainFrom) runs.push({ text: code.slice(plainFrom, match.index), color: undefined });
    runs.push({ text: code.slice(match.index, end), color });
    plainFrom = end;
  }
  if (plainFrom < code.length) runs.push({ text: code.slice(plainFrom), color: undefined });
  return runs;
}

/**
 * The lines of a program in runs by syntax.
 *
 * @param {readonly string[]} lines - The program's lines, from its first one, with no line end.
 * @returns {ProgramRun[][]} One list of runs per line, which join back into the line; an empty line has none. What follows
 *   the first 2000 characters is plain.
 */
export function programLines(lines: readonly string[]): ProgramRun[][] {
  let count = 0;
  let characters = 0;
  while (count < lines.length && characters < MOST_READ) characters += (lines[count++]?.length ?? 0) + 1;
  const read = lines.slice(0, count).join("\n");
  const runs = [...runsOf(read.slice(0, MOST_READ)), { text: read.slice(MOST_READ), color: undefined }];
  const drawn: ProgramRun[][] = [[]];
  for (const { text, color } of runs)
    text.split("\n").forEach((part, index) => {
      if (index > 0) drawn.push([]);
      if (part !== "") drawn.at(-1)?.push({ text: part, color });
    });
  const plain = lines.slice(count).map((text) => (text === "" ? [] : [{ text, color: undefined }]));
  return lines.length === 0 ? [] : [...drawn, ...plain];
}
