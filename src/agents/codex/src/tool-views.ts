// What each of Codex's tools did, as the port's views. Codex tells it twice: the model's own call with the output it was
// given back, and, once the tool ended, an item with the parts apart (the command, its exit code, the files changed). A
// call is read from what the model asked first, then from the item, or from the output alone where no item was kept.
import {
  OTHER_VIEW,
  askedQuestions,
  commandView,
  counted,
  diffLines,
  isFields,
  nameOf,
  newFileView,
  partLines,
  partOf,
  readView,
  searchView,
  unifiedHunks,
  updateView,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { TextPart, ToolView } from "@herdr-ade/agent-port";

/** A tool call: the tool's name and what it was asked. */
export type ToolCall = { name: string; input: Fields };

/** What a command printed and how it ended, as the output given to the model tells it. */
export type CommandOutcome = { printed: string; exitCode: number | null; stopped: boolean };

/** The output given to the model for a call; null while the call runs. */
type Told = string | null;

/** How many lines of a deleted file are shown, as many as of a new one. */
const DELETED_FILE_LINES = 10;

/** What stands between Codex's notes on a command (its time, how it ended) and what the command printed. */
const OUTPUT_MARK = "Output:\n";
const EXIT_CODE = /^Process exited with code (-?\d+)$/m;
const STOPPED = "aborted by user";

const FILE_ADDRESS = "file://";

/** The flag a shell takes a command after, as Codex starts every one: `/bin/bash -lc <command>`. */
const SHELL_FLAG = /^-l?c$/;

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The command as a person would type it: the text a shell was given, or a program's arguments with spaces between. */
function typedOf(command: unknown): unknown {
  if (!Array.isArray(command)) return command;
  const args: readonly unknown[] = command;
  if (args.length === 3 && typeof args[1] === "string" && SHELL_FLAG.test(args[1])) return args[2];
  return args.every((arg) => typeof arg === "string") ? args.join(" ") : undefined;
}

/** The path a `file://` address names; an address that cannot be read, and a plain path, as they are. */
function pathOf(address: unknown): unknown {
  if (typeof address !== "string" || !address.startsWith(FILE_ADDRESS)) return address;
  try {
    return decodeURIComponent(address.slice(FILE_ADDRESS.length));
  } catch {
    return address;
  }
}

/**
 * Reads the output of a command as the model was given it.
 *
 * @param {string} told - The output, with Codex's notes before what the command printed.
 * @returns {CommandOutcome} What the command printed, its exit code (null while it goes on in the background, and when no
 *   note says it) and whether the person stopped it.
 */
export function outcomeOf(told: string): CommandOutcome {
  const mark = told.indexOf(OUTPUT_MARK);
  if (mark === -1) return { printed: told, exitCode: null, stopped: told.trimEnd().endsWith(STOPPED) };
  const code = EXIT_CODE.exec(told.slice(0, mark));
  return {
    printed: told.slice(mark + OUTPUT_MARK.length),
    exitCode: code === null ? null : Number(code[1]),
    stopped: false,
  };
}

function shellView(command: unknown, told: Told): ToolView {
  if (told === null) return commandView(command, [], null);
  const { printed, exitCode } = outcomeOf(told);
  return commandView(command, partLines({ kind: "text", text: printed }), exitCode);
}

/** The answers by the id of their question; undefined when the output holds none, as when the person gave none. */
function answersOf(told: Told): Fields | undefined {
  if (told === null) return undefined;
  try {
    const answer: unknown = JSON.parse(told);
    return isFields(answer) && isFields(answer.answers) ? answer.answers : undefined;
  } catch {
    return undefined;
  }
}

/** The answer to one question: the options chosen or the person's own words; null when there is none. */
function answerTo(question: unknown, answers: Fields | undefined): string | null {
  const id = isFields(question) ? nameOf(question.id) : undefined;
  const answer = id === undefined ? undefined : answers?.[id];
  const said = isFields(answer) ? listOf(answer.answers) : [];
  return said.length === 0 ? null : said.join(", ");
}

function questionsView(input: Fields, told: Told): ToolView {
  const [asked, answers] = [listOf(input.questions), answersOf(told)];
  const questions = askedQuestions(asked, (_question, index) => answerTo(asked[index], answers));
  if (questions.length === 0) return OTHER_VIEW;
  const ended = answers === undefined ? "declined" : "answered";
  return { kind: "questions", questions, state: told === null ? "waiting" : ended };
}

const CALL_VIEWS: ReadonlyMap<string, (input: Fields, told: Told) => ToolView> = new Map([
  ["exec_command", (input, told) => shellView(input.cmd, told)],
  ["shell", (input, told) => shellView(typedOf(input.command), told)],
  ["shell_command", (input, told) => shellView(input.command, told)],
  ["local_shell", (input, told) => shellView(typedOf(input.command), told)],
  ["view_image", (input) => readView(input.path, null)],
  ["request_user_input", questionsView],
]);

/**
 * What a call does, as the model's own call and the output given back for it tell.
 *
 * @param {ToolCall} call - The tool's name and its input, with the parts the helper left out in their places.
 * @param {string | null} told - The output given to the model; null while the call runs.
 * @returns {ToolView} The command, the read or the questions; other for a tool not listed here. It never throws.
 */
export const callView = ({ name, input }: ToolCall, told: string | null): ToolView =>
  CALL_VIEWS.get(name)?.(input, told) ?? OTHER_VIEW;

/** The read or the search a command made, when Codex says it did only that and it ended well; undefined otherwise. */
function lookView(item: Fields, output: readonly TextPart[]): ToolView | undefined {
  const parsed = listOf(item.parsed_cmd);
  const only = parsed.length === 1 ? parsed[0] : undefined;
  if (item.exit_code !== 0 || !isFields(only)) return undefined;
  const lines = counted(output.length, "line");
  if (only.type === "read") return readView(only.path, lines);
  return only.type === "search" && nameOf(only.query) !== undefined ? searchView(only.query, lines) : undefined;
}

/**
 * What a command did, from the item Codex keeps of it.
 *
 * @param {Fields} item - The `CommandExecution` item.
 * @returns {ToolView} The file read or the pattern searched when the command did only that and ended well, denied when the
 *   person did not allow it, and the command with its output otherwise.
 */
export function commandItemView(item: Fields): ToolView {
  const command = typedOf(item.command);
  if (item.status === "declined") return { kind: "denied", tool: "shell", subject: nameOf(command) ?? "" };
  const printed = partOf(item.aggregated_output);
  const output = printed === undefined ? [] : partLines(printed);
  const exitCode = typeof item.exit_code === "number" ? item.exit_code : null;
  return lookView(item, output) ?? commandView(command, output, exitCode);
}

/** A file that was deleted: what it held as removed lines, cut after the tenth. */
function deletedView(path: string, content: unknown): ToolView {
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

function changeView(path: string, change: Fields): ToolView {
  if (change.type === "add") return newFileView(path, change.content);
  if (change.type === "delete") return deletedView(path, change.content);
  const hunks = typeof change.unified_diff === "string" ? unifiedHunks(change.unified_diff) : undefined;
  return updateView(nameOf(change.move_path) ?? path, hunks);
}

/**
 * What a patch did to each file.
 *
 * @param {unknown} changes - The changes by the path of their file; Codex writes them in no order of their own.
 * @returns {ToolView[]} One view per file, in the order of the paths; none for a value that holds no change.
 */
export function changeViews(changes: unknown): ToolView[] {
  if (!isFields(changes)) return [];
  return Object.keys(changes)
    .sort()
    .flatMap((path) => {
      const change = changes[path];
      return isFields(change) ? [changeView(path, change)] : [];
    });
}

/**
 * An image the agent looked at.
 *
 * @param {Fields} item - The `ImageView` item.
 * @returns {ToolView} The read of the image's file.
 */
export const imageItemView = (item: Fields): ToolView => readView(pathOf(item.path), null);
