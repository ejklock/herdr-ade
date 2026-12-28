// The port's views of what tools did, built from the fields an adapter found in its agent's own shapes. A view whose
// main field is missing is other, so an adapter hands over what it read and checks nothing twice.
import type {
  AskedQuestion,
  DiffHunk,
  EditView,
  TextPart,
  ToolView,
  WebLink,
  WebPageView,
} from "@herdr-ade/agent-port";
import { diffLines, partOf } from "./content-parts.ts";
import { countLines } from "./diff.ts";
import { isFields, nameOf, type Fields } from "./record-fields.ts";

/** How many lines of a file a tool wrote are shown, as Claude Code's terminal does. */
const NEW_FILE_LINES = 10;
/** How many lines of a deleted file are shown, as many as of a new one. */
const DELETED_FILE_LINES = 10;

/** The view of a call no other view fits. */
export const OTHER_VIEW: ToolView = { kind: "other" };

/**
 * A text that holds anything but blanks, or nothing when the value is not one.
 *
 * @param {unknown} value - A value read from a transcript line.
 * @returns {string | undefined} The value as it is, when it is such a text; undefined otherwise.
 */
export const wordsOf = (value: unknown): string | undefined =>
  typeof value === "string" && /\S/.test(value) ? value : undefined;

/** What starts the name of a tool of an MCP server, and what parts the server's name from the tool's. */
const MCP_PREFIX = "mcp__";
const MCP_SPLIT = "__";

/**
 * A tool of an MCP server, read from the name it is called by.
 *
 * @param {string} name - The tool's name, as the agent calls it.
 * @returns {ToolView} The server and the tool of a name `mcp__<server>__<tool>`, split at the first "__" after the
 *   prefix; other for any other name and when either part is empty.
 */
export function mcpView(name: string): ToolView {
  if (!name.startsWith(MCP_PREFIX)) return OTHER_VIEW;
  const at = name.indexOf(MCP_SPLIT, MCP_PREFIX.length);
  if (at === -1) return OTHER_VIEW;
  const [server, tool] = [name.slice(MCP_PREFIX.length, at), name.slice(at + MCP_SPLIT.length)];
  return server === "" || tool === "" ? OTHER_VIEW : { kind: "mcp", server, tool };
}

/**
 * A change to a file that was there.
 *
 * @param {unknown} path - The file, as the call names it.
 * @param {readonly DiffHunk[] | undefined} hunks - What changed; undefined when it is not known.
 * @returns {ToolView} The change; other without a path or without hunks.
 */
export function updateView(path: unknown, hunks: readonly DiffHunk[] | undefined): ToolView {
  const file = nameOf(path);
  if (file === undefined || hunks === undefined) return OTHER_VIEW;
  const [added, removed] = [countLines(hunks, "add"), countLines(hunks, "remove")];
  return { kind: "edit", path: file, change: "update", hunks, added, removed, omitted: 0 };
}

/**
 * A file written whole: its content as added lines from line 1, cut after the tenth.
 *
 * @param {unknown} path - The file, as the call names it.
 * @param {unknown} content - What was written, as the call holds it.
 * @param {EditView["change"]} [change="create"] - Whether the file was there before.
 * @returns {ToolView} The change, with no hunk for an empty file; other without a path or a content.
 */
export function newFileView(path: unknown, content: unknown, change: EditView["change"] = "create"): ToolView {
  const [file, written] = [nameOf(path), partOf(content)];
  if (file === undefined || written === undefined) return OTHER_VIEW;
  const lines = diffLines("add", written);
  const shown = lines.slice(0, NEW_FILE_LINES);
  return {
    kind: "edit",
    path: file,
    change,
    hunks: shown.length === 0 ? [] : [{ oldStart: null, newStart: 1, lines: shown }],
    added: lines.length,
    removed: 0,
    omitted: lines.length - shown.length,
    written,
  };
}

/**
 * A file that was deleted: what it held as removed lines, cut after the tenth.
 *
 * @param {string} path - The file.
 * @param {unknown} content - What it held, as its agent keeps it.
 * @returns {ToolView} The change, with no hunk when what it held is not known.
 */
export function deletedFileView(path: string, content: unknown): ToolView {
  const held = partOf(content);
  const lines = held === undefined ? [] : diffLines("remove", held);
  const shown = lines.slice(0, DELETED_FILE_LINES);
  return {
    kind: "edit",
    path,
    change: "update",
    hunks: shown.length === 0 ? [] : [{ oldStart: 1, newStart: null, lines: shown }],
    added: 0,
    removed: lines.length,
    omitted: lines.length - shown.length,
  };
}

/**
 * What a plan is called.
 *
 * @param {unknown} plan - The plan in Markdown, as the call holds it.
 * @returns {string} Its first line that holds words, without a heading's marks; "Plan" when it has none.
 */
export function planTitle(plan: unknown): string {
  const lines = typeof plan === "string" ? plan.split("\n") : [];
  return lines.map((each) => each.replace(/^\s*#+\s*/, "").trim()).find((each) => each !== "") ?? "Plan";
}

/**
 * A command that was run.
 *
 * @param {unknown} command - The command's text, as the call holds it.
 * @param {TextPart[]} output - The lines it printed.
 * @param {number | null} exitCode - How it ended; null when that is not known.
 * @param {unknown} [about] - What was said of what it does, as the call holds it.
 * @returns {ToolView} The command, with what was said of it when that is a text that holds something; other when the
 *   call names no command.
 */
export function commandView(command: unknown, output: TextPart[], exitCode: number | null, about?: unknown): ToolView {
  const line = partOf(command);
  if (line === undefined || (line.kind === "text" && line.text === "")) return OTHER_VIEW;
  const said = wordsOf(about);
  return { kind: "command", command: line, output, exitCode, ...(said === undefined ? {} : { about: said }) };
}

/**
 * A file that was read.
 *
 * @param {unknown} path - The file, as the call names it.
 * @param {string | null} detail - How much was read; null when that is not known.
 * @returns {ToolView} The read; other without a path.
 */
export function readView(path: unknown, detail: string | null): ToolView {
  const file = nameOf(path);
  return file === undefined ? OTHER_VIEW : { kind: "read", path: file, detail };
}

/**
 * A search in files or for files.
 *
 * @param {unknown} pattern - What was looked for, as the call holds it.
 * @param {string | null} detail - What was found; null when that is not known.
 * @returns {ToolView} The search; other without a pattern.
 */
export function searchView(pattern: unknown, detail: string | null): ToolView {
  const sought = nameOf(pattern);
  return sought === undefined ? OTHER_VIEW : { kind: "search", pattern: sought, detail };
}

/**
 * A search of the web.
 *
 * @param {unknown} query - What was looked for, as the call holds it.
 * @param {readonly WebLink[] | null} links - What it found; null while that is not known.
 * @param {number | null} durationMs - How long it took; null while that is not known.
 * @returns {ToolView} The search; other without a query that holds something.
 */
export function webSearchView(query: unknown, links: readonly WebLink[] | null, durationMs: number | null): ToolView {
  const sought = wordsOf(query);
  return sought === undefined ? OTHER_VIEW : { kind: "web-search", query: sought, links, durationMs };
}

/**
 * A page read from the web.
 *
 * @param {unknown} url - The page's address, as the call holds it.
 * @param {Pick<WebPageView, "status" | "bytes" | "durationMs">} answered - What came back, each null while not known.
 * @returns {ToolView} The page; other without an address that holds something.
 */
export function webPageView(url: unknown, answered: Pick<WebPageView, "status" | "bytes" | "durationMs">): ToolView {
  const address = wordsOf(url);
  return address === undefined ? OTHER_VIEW : { kind: "web-page", url: address, ...answered };
}

/**
 * An amount with its noun: "1 file", "2 files".
 *
 * @param {number} amount - How many.
 * @param {string} noun - The noun of one.
 * @param {string} [plural] - The noun of any other amount; with an "s" by default.
 * @returns {string} The words.
 */
export const counted = (amount: number, noun: string, plural = `${noun}s`): string =>
  `${amount} ${amount === 1 ? noun : plural}`;

/**
 * The questions an agent asked the person.
 *
 * @param {unknown} questions - The list of the call's input; each entry holds a `question` and may hold a `header`.
 * @param {(question: string, index: number) => string | null} answerOf - The answer to a question, by its text and its
 *   place in the list; null while there is none.
 * @returns {AskedQuestion[]} The questions; an entry that asks nothing is left out.
 */
export function askedQuestions(
  questions: unknown,
  answerOf: (question: string, index: number) => string | null,
): AskedQuestion[] {
  const entries: readonly unknown[] = Array.isArray(questions) ? questions : [];
  return entries.flatMap((entry, index) => {
    const fields: Fields = isFields(entry) ? entry : {};
    const question = nameOf(fields.question);
    if (question === undefined) return [];
    return [{ header: nameOf(fields.header) ?? "", question, answer: answerOf(question, index) }];
  });
}
