// What each tool of Pi and of the agents that keep its format did, as the port's views: an edit or a write is a change
// to a file, a bash call or a piece of code run (oh-my-pi's eval, Prime's python_repl) a command and its output, a read a
// read, a grep or a glob a search, and any other tool is other. A view is read from the call's input and, once the
// result arrives, from what the agent wrote with it: the result's text (a failed command's exit code is the last line of
// it) and the files and the `diff` it keeps in the result's `details`. Every field is checked before it is used; one of
// the wrong shape leaves the view to the input, and a call that lacks what its view needs is other.
import {
  OTHER_VIEW,
  commandView,
  countLines,
  diffOpOf,
  isFields,
  nameOf,
  newFileView,
  partLines,
  readView,
  replacementHunks,
  searchView,
  updateView,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { DiffHunk, DiffLine, DiffOp, TextPart, ToolResult, ToolView } from "@herdr-ade/agent-port";

/** A tool call as the view is read from it. */
export type ToolCall = { name: string; input: Fields };

/** What an agent recorded beside a call's result: the files the call touched and the diff of an edit. */
export type Recorded = { diff?: string; edited?: string; read?: string };

/** What came back from a call: its result (null while it runs) and what was recorded beside it. */
export type CallOutcome = { result: ToolResult | null; recorded: Recorded };

/**
 * The line a bash tool appends to the output of a command that exits with a code other than 0: Pi's and PiG's
 * "Command exited with code 3", and oh-my-pi's "[exit code 3]".
 */
const EXIT_STATUS = /(?:^|\n\n)(?:Command exited with code |\[exit code )(\d+)\]?$/;

/**
 * One line of a diff after its mark: the line number padded to the width of the longest, a space (a bar in oh-my-pi's),
 * the text.
 */
const NUMBERED_LINE = /^ *(\d+)[ |](.*)$/;

/** The line Pi's diff holds where it leaves unchanged lines out; oh-my-pi's holds none, and its numbers jump there. */
const OMISSION = /^ +\.\.\.$/;

/** A line of Pi's diff as a diff line with the number it carries; undefined for a line of no known shape. */
function numberedLine(line: string): { diff: DiffLine; number: number } | undefined {
  const op = diffOpOf(line);
  const numbered = NUMBERED_LINE.exec(line.slice(1));
  if (op === undefined || numbered === null) return undefined;
  return { diff: { op, text: { kind: "text", text: numbered[2] ?? "" } }, number: Number(numbered[1]) };
}

/** A hunk of Pi's diff while it is read: its lines, the number of its first line and the last number of the old file. */
type OpenHunk = { lines: DiffLine[]; first: { op: DiffOp; number: number } | undefined; old: number | undefined };

const emptyHunk = (): OpenHunk => ({ lines: [], first: undefined, old: undefined });

/** Whether a line lies further down the old file than the one after the hunk's last; an added line does not tell. */
const jumps = (open: OpenHunk, op: DiffOp, number: number): boolean =>
  op !== "add" && open.old !== undefined && number !== open.old + 1;

/**
 * The hunk a run of Pi's diff lines makes. Pi numbers a removed line and an unchanged one by the file before the change
 * and an added line by the file after it, so the other number of the first line is that number moved by what the hunks
 * before it added and removed.
 */
function hunkOf(open: OpenHunk, shift: number): DiffHunk | undefined {
  if (open.first === undefined) return undefined;
  const { op, number } = open.first;
  const oldStart = op === "add" ? number - shift : number;
  const newStart = op === "add" ? number : number + shift;
  return { oldStart: oldStart >= 0 ? oldStart : null, newStart, lines: open.lines };
}

/**
 * The hunks of the diff recorded for an edit, split where unchanged lines were left out.
 *
 * @param {string} diff - The `diff` of the result's details, as Pi wrote it.
 * @returns {DiffHunk[] | undefined} The hunks with their line numbers; undefined when the diff holds no line or any line
 *   is of no known shape, so the view reads the change from the input instead.
 */
function diffHunks(diff: string): DiffHunk[] | undefined {
  const hunks: DiffHunk[] = [];
  let open = emptyHunk();
  let shift = 0;
  const close = (): void => {
    const hunk = hunkOf(open, shift);
    if (hunk !== undefined) {
      hunks.push(hunk);
      shift += countLines([hunk], "add") - countLines([hunk], "remove");
    }
    open = emptyHunk();
  };
  for (const text of diff.split("\n")) {
    if (OMISSION.test(text)) {
      close();
      continue;
    }
    const line = numberedLine(text);
    if (line === undefined) return undefined;
    const { op } = line.diff;
    if (jumps(open, op, line.number)) close();
    open.first ??= { op, number: line.number };
    if (op !== "add") open.old = line.number;
    open.lines.push(line.diff);
  }
  close();
  return hunks.length > 0 ? hunks : undefined;
}

const NOTHING_RECORDED: Recorded = {};

/** The file an edit changed, as oh-my-pi records it: as the call named it, else by its whole path. */
const editedFile = ({ editedPaths, path }: Fields): string | undefined =>
  nameOf(Array.isArray(editedPaths) ? editedPaths[0] : undefined) ?? nameOf(path);

/**
 * What an agent recorded beside a result. An edit of several files, which only oh-my-pi makes, has a view of none: its
 * diff holds the lines of every file one after the other.
 *
 * @param {unknown} details - The result's `details`, as written.
 * @returns {Recorded} The `diff` text and the files; nothing when the details are not an object, and no diff when they
 *   hold no text there (a diff the helper left out is no text), as a failed edit's do not.
 */
export function recordedOf(details: unknown): Recorded {
  if (!isFields(details)) return NOTHING_RECORDED;
  const { diff, perFileResults, readTarget } = details;
  const isOfSeveral = Array.isArray(perFileResults) && perFileResults.length > 1;
  const edited = editedFile(details);
  const read = isFields(readTarget) ? nameOf(readTarget.path) : undefined;
  return {
    ...(typeof diff === "string" && !isOfSeveral ? { diff } : {}),
    ...(edited === undefined ? {} : { edited }),
    ...(read === undefined ? {} : { read }),
  };
}

/** The replacements of an edit call: its list of edits, or the old and new text it carries beside none. */
function replacementsOf(input: Fields): DiffHunk[] | undefined {
  const edits: readonly unknown[] = Array.isArray(input.edits) ? input.edits : [input];
  if (edits.length === 0) return undefined;
  return replacementHunks(edits, (edit) => ({
    before: edit.oldText ?? edit.old_string,
    after: edit.newText ?? edit.new_string,
  }));
}

/** The change an edit made; oh-my-pi's call holds a script that names the file, so the record beside its result does. */
const editOf = (input: Fields, { recorded: { diff, edited } }: CallOutcome): ToolView =>
  updateView(input.path ?? edited, (diff === undefined ? undefined : diffHunks(diff)) ?? replacementsOf(input));

/** Pi's result does not say whether the file existed before, so a write is a new file. */
const writeOf = (input: Fields): ToolView => newFileView(input.path, input.content);

/**
 * What a command printed and how it ended. Pi merges stdout and stderr in one text and, for a command that failed,
 * ends it with the exit code; that line is the exit code and no part of the output.
 */
function outcomeOfCommand(result: ToolResult | null): { output: TextPart[]; exitCode: number | null } {
  if (result === null) return { output: [], exitCode: null };
  const body = [...result.body];
  const last = body.at(-1);
  const status = result.isError && last?.kind === "text" ? EXIT_STATUS.exec(last.text) : null;
  if (last?.kind !== "text" || status === null) return { output: body.flatMap(partLines), exitCode: null };
  body[body.length - 1] = { kind: "text", text: last.text.slice(0, status.index) };
  const code = Number(status[1]);
  return { output: body.flatMap(partLines), exitCode: Number.isSafeInteger(code) ? code : null };
}

function commandOf(input: Fields, { result }: CallOutcome): ToolView {
  const { output, exitCode } = outcomeOfCommand(result);
  return commandView(input.command, output, exitCode);
}

/** A piece of code that was run, as a command: the code and what it printed. */
const codeOf = (input: Fields, { result }: CallOutcome): ToolView =>
  commandView(input.code, (result?.body ?? []).flatMap(partLines), null);

/** What was read; oh-my-pi's call may say which lines after the path, and the record beside its result holds the path. */
const readOf = (input: Fields, { recorded }: CallOutcome): ToolView => readView(recorded.read ?? input.path, null);

const searchOf = (input: Fields): ToolView => searchView(input.pattern, null);

/** A search for files by the pattern oh-my-pi's call holds as its path. */
const filesOf = (input: Fields): ToolView => searchView(input.path, null);

const VIEWS: ReadonlyMap<string, (input: Fields, outcome: CallOutcome) => ToolView> = new Map([
  ["edit", editOf],
  ["write", writeOf],
  ["bash", commandOf],
  ["read", readOf],
  ["grep", searchOf],
  ["glob", filesOf],
  ["eval", codeOf],
  ["python_repl", codeOf],
]);

/**
 * What a tool call did, as the port's view.
 *
 * @param {ToolCall} call - The tool's name and its input, with the parts the helper left out in their places.
 * @param {CallOutcome} outcome - The call's result (null while it runs) and what was recorded beside it.
 * @returns {ToolView} The change, command, read or search the call made; other for a tool not listed here and for a
 *   call whose input lacks what its view needs. It never throws.
 */
export function toolViewOf(call: ToolCall, outcome: CallOutcome): ToolView {
  return VIEWS.get(call.name)?.(call.input, outcome) ?? OTHER_VIEW;
}
