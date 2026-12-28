// The rows a chat view draws from a conversation's turns, whatever the agent: the port's turns in, plain rows out. It
// knows no gpui and no agent, so what is drawn can be tested as data.
import { mcpView } from "@herdr-ade/agent-kit";
import type {
  AgentView,
  Body,
  CommandView,
  DeniedView,
  DiffHunk,
  DiffOp,
  EditView,
  ImageReference,
  LoadedToolsView,
  McpView,
  MessageView,
  NoticeItem,
  PlanView,
  ProgramView,
  QuestionsView,
  TextPart,
  ToolCallItem,
  ToolResult,
  Turn,
  TurnItem,
  WebPageView,
  WebSearchView,
} from "@herdr-ade/agent-port";
import type { ToolCallsShown } from "#kernel/options.ts";
import { changedWords, type Segment } from "./word-diff.ts";

/** What the person wrote: a bubble with the text and each image attached, in the order attached. */
export type PersonRow = { kind: "person"; id: string; text: string; images: readonly ImageReference[] };

/** What the agent said, as Markdown. */
export type AgentTextRow = { kind: "agent-text"; id: string; markdown: string };

/**
 * A tool call's outcome as drawn: its text (cut when long), whether it failed and each image it returned. `whole` is all
 * of the text, as it came, made each time it is read: only a press that copies it does. `copies` is whether there is one to
 * copy: it holds something the call itself answered, and no part of it was left out for its size.
 */
export type ToolResultRow = {
  text: string;
  readonly whole: string;
  readonly copies: boolean;
  failed: boolean;
  images: readonly ImageReference[];
};

/** One field of a call's input as text: its name, dotted for one inside a list or an object, and what it holds. */
export type CallField = { name: string; value: string };

/**
 * A link a call opens to: its title on one line and, when its address may be opened in the person's browser, the site it
 * leads to and that address.
 */
export type CallLink = { title: string; site: string | undefined; url: string | undefined };

/**
 * A program's lines as its call holds them: the first ones, how many follow and those, cut where a result's text is. `whole`
 * is the program as it ran.
 */
export type CallCode = { head: readonly string[]; more: number; rest: readonly string[]; whole: string };

/**
 * What a call in a group shows, by what it did: a command with its first lines of output, the rest behind a count, and
 * its exit status when it ended with one; a read (its file's name after its folder) or a search (its pattern, no
 * folder) as one line with its detail; any other call as its input's main field on its line, when it has one, and its
 * other fields in the input's order. A search of the web and a page read from it also say, each only when there is
 * something to say, what came back (`detail`, at the line's right), the `links` they open to, and that the result's text
 * holds nothing the links do not (`hidesResult`). A program says what was said of it, else how many lines it has, and
 * holds its `code`; a message says who it went to and about what; a search for tools names what it asked for and holds
 * those loaded; a tool of an MCP server has the tool's name before its main field. A command also holds what was said
 * of it (`about`), when something was, and says when the text of the command itself was left out for its size
 * (`commandLeftOut`). `did` says what kind of call it was, for a look that marks each kind: a read, a
 * search, a web search, a page read, a program or a message; absent for any other.
 */
export type CallContent =
  | {
      kind: "command";
      command: string;
      head: readonly string[];
      more: number;
      rest: string;
      status: string | undefined;
      about?: string;
      commandLeftOut?: true;
    }
  | { kind: "line"; did: "read" | "search"; folder: string; target: string; detail: string | undefined }
  | {
      kind: "fields";
      did?: "web-search" | "web-page" | "program" | "message";
      main: string | undefined;
      fields: readonly CallField[];
      detail?: string;
      links?: readonly CallLink[];
      hidesResult?: boolean;
      code?: CallCode;
    };

/** One call in a group; `result` is undefined while the call runs. Its `content` is made when it is first read. */
export type ToolCallRow = { id: string; name: string; content: CallContent; result: ToolResultRow | undefined };

const NO_OUTPUT = "(No output)";

/** Whether a text holds anything but blanks. */
export const holdsText = (value: string): boolean => /\S/.test(value);

/** What stands for a result with no text: a line saying so, unless it holds an image, which is drawn under the call. */
const emptyLines = (result: ToolResultRow): string[] => (result.images.length > 0 ? [] : [NO_OUTPUT]);

/**
 * The lines drawn under a call for its result text.
 *
 * @param {ToolResultRow} result - The call's outcome.
 * @returns {string[]} The text's lines; "(No output)" for a result with neither a text that holds anything but blanks
 *   nor an image; none for one that holds only an image.
 */
export function callResultLines(result: ToolResultRow): string[] {
  return holdsText(result.text) ? result.text.split("\n") : emptyLines(result);
}

/**
 * The lines a call that is no command shows of its result once opened, cut where a command's output is.
 *
 * @param {ToolResultRow} result - The call's outcome.
 * @param {boolean} open - Whether the rest of the lines shows.
 * @returns {{ lines: readonly string[]; more: number }} The first lines that hold something, or all of them when open,
 *   and how many follow the first ones; "(No output)" for a result with neither text nor an image; no line for one that
 *   holds only an image.
 */
export function foldedResultLines(result: ToolResultRow, open: boolean): { lines: readonly string[]; more: number } {
  const held = result.text.split("\n").filter(holdsText);
  if (held.length === 0) return { lines: emptyLines(result), more: 0 };
  return {
    lines: open ? held : held.slice(0, OUTPUT_HEAD_LINES),
    more: Math.max(0, held.length - OUTPUT_HEAD_LINES),
  };
}

/**
 * The lines drawn under a command for its output.
 *
 * @param {Extract<CallContent, { kind: "command" }>} content - The command's first lines and the rest.
 * @param {ToolResultRow} result - The call's outcome.
 * @param {boolean} open - Whether the rest of the lines shows.
 * @returns {string[]} The first lines, or all of them when open; "(No output)" for a command with neither output nor an
 *   image; none for one that holds only an image.
 */
export function commandOutputLines(
  content: Extract<CallContent, { kind: "command" }>,
  result: ToolResultRow,
  open: boolean,
): string[] {
  if (content.head.length === 0) return emptyLines(result);
  return open ? [...content.head, ...content.rest.split("\n")] : [...content.head];
}

/**
 * One line of a change as drawn: its number in the file (the new file's for an added line, the old one's for a kept or
 * removed line; undefined when the change gives none), and its text in segments, the words that differ from its paired
 * line marked.
 */
export type DiffLineRow = {
  op: DiffOp;
  number: number | undefined;
  segments: readonly Segment[];
};

/**
 * A call that changed a file, drawn open where it occurred: "Update <folder>/<file>", the lines added and removed, and
 * the hunks' lines. `head` is the hunks cut to their first lines, drawn until the person asks for the `more` lines after
 * them, when `hunks` is drawn whole, both made when they are first read; the `omitted` lines of a made file are not held
 * at all. `newText` is what the change left, made each time it is read: all of a file written whole, else the kept and the
 * added lines of each hunk, with a blank line between two hunks. `copies` is whether there is such a text and no part of it
 * was left out for its size. `result` is undefined while the call runs.
 */
export type EditRow = {
  kind: "edit";
  id: string;
  name: string;
  title: "Update" | "Create";
  folder: string;
  file: string;
  added: number;
  removed: number;
  head: readonly (readonly DiffLineRow[])[];
  more: number;
  hunks: readonly (readonly DiffLineRow[])[];
  omitted: number;
  readonly newText: string;
  readonly copies: boolean;
  result: ToolResultRow | undefined;
};

/** Consecutive tool calls as one row: "3 tools", the names, and each call for when the row is opened. */
export type ToolGroupRow = {
  kind: "tool-group";
  id: string;
  title: string;
  names: string;
  running: boolean;
  failed: boolean;
  defaultOpen: boolean;
  calls: readonly ToolCallRow[];
};

/**
 * A sub-agent the turn started, drawn as a live row of its own: its type, its task, its state, and once it ended what it
 * reported. `callId` names it to the chat, which adds what the sub-agent does now from its own transcript.
 */
export type SubAgentRow = Omit<AgentView, "kind" | "agentId"> & { kind: "sub-agent"; id: string; callId: string };

/**
 * What the agent asked of the person, as one line of its own: its questions (named while they wait, each with its answer
 * once answered, "Skipped" for one answered with nothing), its plan (by its title) or a call the person denied (the tool
 * and its command or file). It never shows the call's input.
 */
export type RequestRow = {
  kind: "request";
  id: string;
  request: "questions" | "plan" | "permission";
  title: string;
  detail: string | undefined;
  state: QuestionsView["state"] | PlanView["state"] | "denied";
  answers: readonly { label: string; answer: string }[];
};

/** Something that happened to the conversation that is neither speech nor a tool call, drawn as one muted line. */
export type NoticeRow = { kind: "notice"; id: string; text: string };

/** The work of a finished turn behind one row, closed by default. */
export type WorkedRow = { kind: "worked"; id: string; label: string; defaultOpen: false; rows: readonly FoldedRow[] };

export type FoldedRow = AgentTextRow | ToolGroupRow | EditRow | NoticeRow | SubAgentRow | RequestRow;
export type ChatRow =
  | PersonRow
  | AgentTextRow
  | ToolGroupRow
  | EditRow
  | WorkedRow
  | NoticeRow
  | SubAgentRow
  | RequestRow;

/** The rows of one turn, named by the turn's id. */
export type TurnRows = { id: string; rows: readonly ChatRow[] };
export type ChatRows = readonly TurnRows[];

/** A string value of a tool's input longer than this is cut. */
const INPUT_VALUE_LIMIT = 200;

/** The main value of a call of fields is cut past this: its line when open, and its field when it has one, hold it so far. */
const MAIN_VALUE_LIMIT = 2000;

/** The most fields a call opens to; when an input holds more, the last one counts the rest. */
const FIELD_LIMIT = 40;

/** How many values of one input are read for its fields, so that one holding mostly empty values costs no more. */
const VALUE_READ_LIMIT = 1000;

/** A list or an object held deeper than this many names is not read. */
const NESTING_LIMIT = 8;

/** The names of the input field that says best what a call did, the best first. */
const MAIN_FIELDS = [
  "command",
  "query",
  "pattern",
  "url",
  "file_path",
  "path",
  "description",
  "summary",
  "title",
  "name",
  "skill",
  "prompt",
];

/** A link's title is cut past this. */
const LINK_TITLE_LIMIT = 200;

/** The most characters of a link's site; a longer one keeps its end, which says where the link really leads. */
const SITE_LIMIT = 30;

/** An address longer than this is not opened. */
const ADDRESS_LIMIT = 4000;

/**
 * An address a press may open: http or https, a host of ASCII letters, digits, dots, hyphens and underscores (so no user
 * before it), maybe a port, then maybe a path, query or fragment with no blank, control character or "\". This is narrower
 * than what the app opens (a host written with an accent is refused here). Herdr 0.1.21 still throws on a host it cannot
 * read, as "999.999.999.999", which it writes in its log and the chat goes on.
 */
const WEB_ADDRESS = /^[Hh][Tt][Tt][Pp][Ss]?:\/\/([A-Za-z\d][A-Za-z\d._-]*)(?::(\d{1,5}))?(?:[/?#][^\s\\\p{Cc}]*)?$/u;

const HIGHEST_PORT = 65_535;

/** A tool result's text longer than this is cut. */
const RESULT_LIMIT = 4000;

/** The lines of a command's output shown before the count of the rest, as the agent's terminal shows them. */
const OUTPUT_HEAD_LINES = 4;

/** The lines of a program shown before the count of the rest. */
const CODE_HEAD_LINES = 3;

/** A sub-agent's id as Claude Code makes it, and how many of its characters name it on a line. */
const SUB_AGENT_ID = /^a[\da-f]{16}$/i;
const SHORT_ID_LENGTH = 7;

/** What starts a search for tools by their names, and what starts the name of a server a plugin brought. */
const SELECT = "select:";
const PLUGIN_PREFIX = "plugin_";

/** The lines of a change shown open before the count of the rest. */
const EDIT_OPEN_LINES = 40;

const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const KIB = 1024;
const MIB = KIB * KIB;

const NOTICE_TEXT = { compaction: "Conversation compacted", interrupted: "Interrupted" } as const;

/**
 * A size as a person reads it.
 *
 * @param {number} bytes - A number of bytes.
 * @returns {string} Bytes under 1 KiB, else whole KB under 1 MiB, else MB with a tenth when it is not whole.
 */
function sizeOf(bytes: number): string {
  if (bytes < KIB) return `${bytes} B`;
  if (bytes < MIB) return `${Math.max(1, Math.round(bytes / KIB))} KB`;
  return `${Math.round((bytes / MIB) * 10) / 10} MB`;
}

const leftOut = (bytes: number): string => `[${sizeOf(bytes)} left out]`;

/**
 * An image in words, for a place that cannot draw it.
 *
 * @param {ImageReference} image - The image's reference.
 * @returns {string} Its media type and its size, as in "image/png, 12 KB".
 */
export const imageLabel = (image: ImageReference): string => `${image.mediaType}, ${sizeOf(image.bytes)}`;

/**
 * How long a turn worked.
 *
 * @param {number} milliseconds - The time from the person's message to the turn's last line.
 * @returns {string} Seconds under a minute ("59 s"), minutes and seconds under an hour ("1 min 1 s"), hours and
 *   minutes from an hour ("1 h 2 min"); a part that is zero is left out, except for "0 s"; a negative time is "0 s".
 */
export function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  const parts: string[] = [];
  if (minutes >= MINUTES_PER_HOUR) {
    const hours = Math.floor(minutes / MINUTES_PER_HOUR);
    parts.push(`${hours} h`);
    if (minutes % MINUTES_PER_HOUR > 0) parts.push(`${minutes % MINUTES_PER_HOUR} min`);
  } else if (minutes > 0) {
    parts.push(`${minutes} min`);
    if (seconds % SECONDS_PER_MINUTE > 0) parts.push(`${seconds % SECONDS_PER_MINUTE} s`);
  } else {
    parts.push(`${seconds} s`);
  }
  return parts.join(" ");
}

/** The text of a body, with a note where a part was left out. */
function textOf(body: Body): string {
  return body.map((part) => (part.kind === "text" ? part.text : leftOut(part.bytes))).join("");
}

/** The text cut to `limit` characters, with how many were cut. */
function cut(value: string, limit: number): string {
  return value.length <= limit ? value : `${value.slice(0, limit)}… ${value.length - limit} more characters`;
}

/** A value of an input cut to `limit` characters, with how many were cut. */
function cutInput(value: string, limit: number): string {
  if (value.length <= limit) return value;
  return `${value.slice(0, limit)}… ${counted(value.length - limit, "more character")}`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isLeftOut = (value: unknown): value is { kind: "elided"; bytes: number } =>
  isRecord(value) && value["kind"] === "elided" && typeof value["bytes"] === "number";

/**
 * A value of an input that reads as it stands.
 *
 * @param {unknown} value - A value of a tool's input.
 * @returns {string | undefined} Text, a number or a boolean as written, or the size note of a part left out; undefined
 *   for a blank text, a null, a list or an object.
 */
function wholeText(value: unknown): string | undefined {
  if (typeof value === "string") return holdsText(value) ? value : undefined;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return isLeftOut(value) ? leftOut(value.bytes) : undefined;
}

/** A value of an input that reads as it stands, cut at the limit. */
function plainText(value: unknown, limit = INPUT_VALUE_LIMIT): string | undefined {
  const whole = wholeText(value);
  return whole === undefined ? undefined : cutInput(whole, limit);
}

/** Whether a value holds others, each of which is a field of its own: a list or an object, not a part left out. */
const isNested = (value: unknown): value is object => typeof value === "object" && value !== null && !isLeftOut(value);

/** A call drawn by its input's fields. */
export type FieldsContent = Extract<CallContent, { kind: "fields" }>;

/**
 * The fields read so far from one input, the values it may still read, how many it left unread, the input's own field
 * that is on the call's line, and that field again when the line holds it whole.
 */
type FieldRead = {
  readonly fields: CallField[];
  reads: number;
  unread: number;
  readonly main: string | undefined;
  readonly onLine: string | undefined;
};

/** Where a field's value is cut: the input's own main field is held as far as the call's line holds it. */
const limitOf = (read: FieldRead, prefix: string, key: string): number =>
  prefix === "" && key === read.main ? MAIN_VALUE_LIMIT : INPUT_VALUE_LIMIT;

/** A list's text with what was left out of it: characters of the last value shown, then the values after it. */
function withCutNote(text: string, characters: number, values: number): string | undefined {
  const notes = [
    ...(characters === 0 ? [] : [counted(characters, "more character")]),
    ...(values === 0 ? [] : [counted(values, "more value")]),
  ];
  if (notes.length > 0) return `${text}… ${notes.join(", ")}`;
  return text === "" ? undefined : text;
}

/**
 * A list of plain values on one line, cut at the limit. It reads no further than the text it shows.
 *
 * @param {FieldRead} read - The reading, whose allowance each value of the list takes from.
 * @param {readonly unknown[]} items - The list.
 * @returns {string | undefined} The values joined with ", ", with how many characters of the last one shown were cut and
 *   how many values follow it unread; undefined for a list that holds a list or an object, or nothing to show.
 */
function listText(read: FieldRead, items: readonly unknown[]): string | undefined {
  let text = "";
  let characters = 0;
  let at = 0;
  for (; at < items.length && read.reads > 0 && characters === 0; at += 1) {
    const item = items[at];
    if (isNested(item)) return undefined;
    const shown = wholeText(item);
    const start = text === "" ? 0 : text.length + 2;
    // A value that would start past the limit is not shown at all: it counts among those left.
    if (shown !== undefined && start >= INPUT_VALUE_LIMIT) break;
    read.reads -= 1;
    if (shown === undefined) continue;
    characters = Math.max(0, start + shown.length - INPUT_VALUE_LIMIT);
    const part = shown.slice(0, INPUT_VALUE_LIMIT - start);
    text = text === "" ? part : `${text}, ${part}`;
  }
  return withCutNote(text, characters, items.length - at);
}

/** Adds what one value shows under its name: a field of its own, cut at `limit`, or the fields of what it holds. */
function addValue(read: FieldRead, name: string, value: unknown, depth: number, limit = INPUT_VALUE_LIMIT): void {
  read.reads -= 1;
  const text = Array.isArray(value) ? listText(read, value) : plainText(value, limit);
  if (text !== undefined) read.fields.push({ name, value: text });
  else if (!isNested(value)) return;
  else if (depth >= NESTING_LIMIT) read.fields.push({ name, value: "…" });
  else addHeld(read, `${name}.`, value, depth + 1);
}

/** Adds the values a list or an object holds, until there is one field past the limit or no more may be read. */
function addHeld(read: FieldRead, prefix: string, holder: object, depth: number): void {
  // A list's keys are its indexes, which are not made into a list of their own: it may be long. An object's are its
  // own names, listed without reading what each holds.
  const keys = Array.isArray(holder) ? undefined : Object.getOwnPropertyNames(holder);
  const size = keys?.length ?? (holder as readonly unknown[]).length;
  // Only the input's own names have no prefix.
  const onLine = prefix === "" ? read.onLine : undefined;
  let passed = false;
  let at = 0;
  for (; at < size && read.fields.length <= FIELD_LIMIT && read.reads > 0; at += 1) {
    const key = keys?.[at] ?? String(at);
    const name = `${prefix}${cutInput(key, INPUT_VALUE_LIMIT)}`;
    if (key === onLine) passed = true;
    else addValue(read, name, (holder as Record<string, unknown>)[key], depth, limitOf(read, prefix, key));
  }
  // The field on the line is no field left unread, also when the reading stopped before it.
  read.unread += size - at - (onLine !== undefined && !passed ? 1 : 0);
}

/**
 * The fields of an input, in its order, without the one its line shows whole; past the limit the last one counts what
 * was not shown.
 */
function fieldsOf(input: object, main?: string, onLine?: string): readonly CallField[] {
  const read: FieldRead = { fields: [], reads: VALUE_READ_LIMIT, unread: 0, main, onLine };
  addHeld(read, "", input, 1);
  const { fields, unread } = read;
  if (unread === 0 && fields.length <= FIELD_LIMIT) return fields;
  const shown = fields.slice(0, FIELD_LIMIT - 1);
  return [...shown, { name: "…", value: `${fields.length - shown.length + unread} more` }];
}

/** The input's first field that reads on a line, among as many as may be read. */
const firstPlainName = (input: Readonly<Record<string, unknown>>): string | undefined =>
  Object.getOwnPropertyNames(input)
    .slice(0, VALUE_READ_LIMIT)
    .find((name) => plainText(input[name]) !== undefined);

/**
 * What a call with no drawing of its own shows of its input. Its main field is the first of `MAIN_FIELDS` it holds as
 * text, else its first field that is text, a number or a boolean. The call's line takes the first line of that value that
 * holds something, cut at the main value's limit; the value is then left out of the fields, unless it has more such lines
 * or was cut, so that the line does not hold it whole.
 *
 * @param {Readonly<Record<string, unknown>>} input - The call's input.
 * @returns {FieldsContent} The main field, undefined when the input has none, and the other fields.
 */
function fieldsContent(input: Readonly<Record<string, unknown>>): FieldsContent {
  const named = MAIN_FIELDS.find((key) => {
    const value = input[key];
    return (typeof value === "string" && holdsText(value)) || isLeftOut(value);
  });
  const name = named ?? firstPlainName(input);
  if (name === undefined) return { kind: "fields", main: undefined, fields: fieldsOf(input) };
  const value = input[name];
  const text = typeof value === "string" ? value : (plainText(value) ?? "");
  const start = text.search(/\S/);
  const end = text.indexOf("\n", start);
  const several = end !== -1 && holdsText(text.slice(end));
  const line = text.slice(start, end === -1 ? undefined : end).trimEnd();
  const whole = !several && line.length <= MAIN_VALUE_LIMIT;
  const fields = fieldsOf(input, name, whole ? name : undefined);
  return { kind: "fields", main: cutInput(line, MAIN_VALUE_LIMIT), fields };
}

const isHeld = (part: TextPart): boolean => part.kind === "text";

/** A call's outcome: the text its result holds, and whether it failed. What differs for a kind of call is in `said`. */
function resultRow(
  result: ToolResult,
  said: { text?: string; whole?: () => string; copies?: () => boolean; failed?: boolean } = {},
): ToolResultRow {
  const text = said.text ?? textOf(result.body);
  return {
    text: cut(text, RESULT_LIMIT),
    get whole() {
      return said.whole?.() ?? text;
    },
    get copies() {
      return said.copies?.() ?? (holdsText(text) && (said.text !== undefined || result.body.every(isHeld)));
    },
    failed: said.failed ?? result.isError,
    images: result.images,
  };
}

const partText = (part: TextPart): string => (part.kind === "text" ? part.text : leftOut(part.bytes));

/** A command's first lines of output that hold something, the rest of them behind their count, and what was said of it. */
function commandContent(view: CommandView): CallContent {
  const lines = view.output.map(partText).filter(holdsText);
  const rest = lines.slice(OUTPUT_HEAD_LINES);
  const about = oneLine(view.about ?? "");
  return {
    ...(about === "" ? {} : { about: cutInput(about, MAIN_VALUE_LIMIT) }),
    ...(isHeld(view.command) ? {} : { commandLeftOut: true }),
    kind: "command",
    command: partText(view.command),
    head: lines.slice(0, OUTPUT_HEAD_LINES),
    more: rest.length,
    rest: cut(rest.join("\n"), RESULT_LIMIT),
    status: view.exitCode === null ? undefined : `exit ${view.exitCode}`,
  };
}

/** The last folder of a file's path, with its slash ("" for a file with none), and the file's name. */
function fileParts(path: string): { folder: string; file: string } {
  const parts = path.split("/").filter((part) => part !== "");
  const folder = parts.at(-2);
  return { folder: folder === undefined ? "" : `${folder}/`, file: parts.at(-1) ?? "" };
}

/** How long a search or a page took: "0.1s" at least, a decimal under 10 seconds, whole seconds under a minute. */
function shortTime(milliseconds: number): string {
  const tenths = Math.max(1, Math.round(milliseconds / 100));
  if (tenths < 100) return `${tenths / 10}s`;
  const seconds = Math.round(milliseconds / 1000);
  // A time that rounds up to a minute is written as one, never "60s".
  return seconds < SECONDS_PER_MINUTE
    ? `${seconds}s`
    : formatDuration(Math.max(milliseconds, SECONDS_PER_MINUTE * 1000));
}

/** The detail member of what is known of an answer; no member when nothing is. */
function detailOf(parts: readonly (string | undefined)[]): Pick<FieldsContent, "detail"> {
  const detail = parts.filter((part) => part !== undefined).join(" · ");
  return detail === "" ? {} : { detail };
}

/** The host of an address a press may open; undefined for one it may not. */
function openableHost(url: string): string | undefined {
  if (url.length > ADDRESS_LIMIT) return undefined;
  const found = WEB_ADDRESS.exec(url);
  return Number(found?.[2] ?? 0) > HIGHEST_PORT ? undefined : found?.[1];
}

/** A host as a link's site: without "www." before a name with a dot, and only its end when it is long. */
function siteOf(host: string): string {
  const site = host.replace(/^www\.(?=[^.]+\.[^.])/i, "");
  return site.length > SITE_LIMIT ? `…${site.slice(1 - SITE_LIMIT)}` : site;
}

const oneLine = (value: string): string => value.replace(/\s+/g, " ").trim();

/** A link as drawn: its title on one line (its address when it has none), and where it leads when it may be opened. */
function linkRow(title: string, url: string): CallLink {
  const words = oneLine(title) || oneLine(url);
  const shown = words.length > LINK_TITLE_LIMIT ? `${words.slice(0, LINK_TITLE_LIMIT)}…` : words;
  const host = openableHost(url);
  return host === undefined
    ? { title: shown, site: undefined, url: undefined }
    : { title: shown, site: siteOf(host), url };
}

/** A search of the web: how many links it found and how long it took, and its links in place of its result's text. */
function webSearchContent(view: WebSearchView, input: ToolCallItem["input"]): FieldsContent {
  const content: FieldsContent = { ...fieldsContent(input), did: "web-search" };
  const { links, durationMs } = view;
  if (links === null) return content;
  const time = durationMs === null ? undefined : shortTime(durationMs);
  return {
    ...content,
    ...detailOf([counted(links.length, "link"), time]),
    ...(links.length === 0 ? {} : { links: links.map(({ title, url }) => linkRow(title, url)), hidesResult: true }),
  };
}

/** A page read from the web: its address without the scheme, what came back, and a link that opens it when a press may. */
function webPageContent(view: WebPageView, input: ToolCallItem["input"]): FieldsContent {
  const content = fieldsContent(input);
  const { status, bytes, durationMs } = view;
  const link = linkRow("Open the page", view.url);
  return {
    ...content,
    did: "web-page",
    main: content.main?.replace(/^https?:\/\//i, ""),
    ...detailOf([
      status === null ? undefined : String(status),
      bytes === null || bytes === 0 ? undefined : sizeOf(bytes),
      durationMs === null ? undefined : shortTime(durationMs),
    ]),
    ...(link.url === undefined ? {} : { links: [link] }),
  };
}

/** A program's lines from its first that holds something to its last, each as written. */
function codeLines(code: string): string[] {
  const lines = code.split(/\r?\n/);
  return lines.slice(lines.findIndex(holdsText), lastIndexOf(lines, holdsText) + 1);
}

/** A program a call ran: what was said of it, else how many lines it has, and its lines, split here and nowhere else. */
function programContent(view: ProgramView): FieldsContent {
  const lines = codeLines(view.code);
  const rest = lines.slice(CODE_HEAD_LINES);
  const about = oneLine(view.about ?? "");
  const size = `${counted(lines.length, "line")} of ${view.language}`;
  return {
    kind: "fields",
    did: "program",
    main: about === "" ? size : cutInput(about, MAIN_VALUE_LIMIT),
    fields: [],
    code: {
      head: lines.slice(0, CODE_HEAD_LINES).map((line) => cut(line, RESULT_LIMIT)),
      more: rest.length,
      rest: rest.length === 0 ? [] : cut(rest.join("\n"), RESULT_LIMIT).split("\n"),
      whole: view.code,
    },
  };
}

/** A field of a value that reads as it stands, cut where a main value is; none for any other value. */
function heldField(name: string, value: unknown): CallField[] {
  const text = plainText(value, MAIN_VALUE_LIMIT);
  return text === undefined ? [] : [{ name, value: text }];
}

/**
 * A message to another agent: who it went to and about what (its first line that holds something when nothing was said
 * of it), whether it was sent, and who and what in full.
 */
function messageContent(view: MessageView, input: ToolCallItem["input"]): FieldsContent {
  const who = SUB_AGENT_ID.test(view.to) ? view.to.slice(0, SHORT_ID_LENGTH) : oneLine(view.to);
  const about = oneLine(view.about ?? "") || (view.text?.match(/\S.*/)?.[0].trimEnd() ?? "");
  const line = about === "" ? `→ ${who}` : `→ ${who} · ${about}`;
  return {
    kind: "fields",
    did: "message",
    main: cutInput(line, MAIN_VALUE_LIMIT),
    // A message the view holds no text of is shown as its input has it: one the reader helper left out, or an object.
    fields: [
      ...heldField("to", view.to),
      ...(view.text === null ? fieldsOf({ message: input["message"] }) : heldField("message", view.text)),
    ],
    ...detailOf([view.sent === null ? undefined : view.sent ? "sent" : "not sent"]),
  };
}

/** A tool's name without its server's, for one of an MCP server; any other name as it is. */
function toolName(name: string): string {
  const view = mcpView(name);
  return view.kind === "mcp" ? view.tool : name;
}

/** The tools a search by name asked for, each by its tool's name; empty for a search by words. */
function selectedNames(query: string): string {
  if (!query.startsWith(SELECT)) return "";
  const asked = query.slice(SELECT.length).split(",");
  return asked
    .map((name) => toolName(name.trim()))
    .filter(holdsText)
    .join(", ");
}

/** A search for tools: what it asked for, how many it loaded and their names. Only one that found none has a text. */
function loadedToolsContent({ query, names }: LoadedToolsView, result: ToolResult | null): FieldsContent {
  const loaded = names === null ? undefined : names.length === 0 ? "none loaded" : `${names.length} loaded`;
  return {
    kind: "fields",
    main: cutInput(selectedNames(query) || oneLine(query), MAIN_VALUE_LIMIT),
    fields: names === null || names.length === 0 ? [] : [{ name: "loaded", value: names.join(", ") }],
    ...detailOf([loaded]),
    ...(result !== null && holdsText(textOf(result.body)) ? {} : { hidesResult: true }),
  };
}

/** A tool of an MCP server: its name, then its input's main field when it has one. */
function mcpContent(view: McpView, input: ToolCallItem["input"]): FieldsContent {
  const content = fieldsContent(input);
  return { ...content, main: content.main === undefined ? view.tool : `${view.tool} · ${content.main}` };
}

/** A server's name as its calls are named: a plugin's server by the plugin, once when the server's name repeats it. */
function serverName(server: string): string {
  const plugin = server.startsWith(PLUGIN_PREFIX) ? server.slice(PLUGIN_PREFIX.length) : "";
  if (plugin === "") return server;
  const half = plugin.slice(0, (plugin.length - 1) / 2);
  return half !== "" && plugin === `${half}_${half}` ? half : plugin;
}

/** The name a call is drawn by: a tool of an MCP server by the server, a program by its tool, any other by its own. */
function drawnName({ name, view }: ToolCallItem): string {
  if (view.kind === "mcp") return serverName(view.server);
  return view.kind === "program" ? toolName(name) : name;
}

/**
 * A call's outcome as drawn: a message's is what was said of the sending, and one not sent failed with no error flag. All
 * of a command that ran well is what it printed, without what its agent writes around it or in place of nothing.
 */
function outcomeRow({ view, result }: ToolCallItem): ToolResultRow | undefined {
  if (result === null) return undefined;
  if (view.kind === "message") {
    const failed = result.isError || view.sent === false;
    return resultRow(result, view.answer === null ? { failed } : { text: view.answer, failed });
  }
  if (view.kind !== "command" || result.isError) return resultRow(result);
  return resultRow(result, {
    whole: () => view.output.map(partText).join("\n"),
    copies: () => view.output.every(isHeld) && view.output.some((line) => holdsText(partText(line))),
  });
}

function contentOf(call: ToolCallItem): CallContent {
  const { view } = call;
  switch (view.kind) {
    case "command":
      return commandContent(view);
    case "read": {
      const { folder, file } = fileParts(view.path);
      return { kind: "line", did: "read", folder, target: file, detail: view.detail ?? undefined };
    }
    case "search":
      return { kind: "line", did: "search", folder: "", target: view.pattern, detail: view.detail ?? undefined };
    default:
      return fieldsViewContent(call);
  }
}

/** What a call shows that is drawn as its line and what the line opens to. */
function fieldsViewContent(call: ToolCallItem): FieldsContent {
  const { view } = call;
  switch (view.kind) {
    case "web-search":
      return webSearchContent(view, call.input);
    case "web-page":
      return webPageContent(view, call.input);
    case "program":
      return programContent(view);
    case "message":
      return messageContent(view, call.input);
    case "loaded-tools":
      return loadedToolsContent(view, call.result);
    case "mcp":
      return mcpContent(view, call.input);
    default:
      return fieldsContent(call.input);
  }
}

/**
 * A value made when it is first asked for, and kept. Herdr stops a draw at about 50 ms, and the first draw of a
 * conversation makes the rows of every turn, most of them folded: what only a drawn row shows waits for that row.
 */
function whenAsked<Value>(make: () => Value): () => Value {
  let made: { readonly value: Value } | undefined;
  return () => (made ??= { value: make() }).value;
}

function callRow(call: ToolCallItem): ToolCallRow {
  const content = whenAsked(() => contentOf(call));
  return {
    id: call.id,
    name: drawnName(call),
    get content() {
      return content();
    },
    result: outcomeRow(call),
  };
}

/** A hunk's lines numbered as the file counts them and split into their changed and unchanged words. */
function hunkRows(hunk: DiffHunk): DiffLineRow[] {
  const segments = changedWords(hunk.lines.map((line) => ({ op: line.op, text: partText(line.text) })));
  let before = hunk.oldStart ?? undefined;
  let after = hunk.newStart ?? undefined;
  return hunk.lines.map((line, index) => {
    const number = line.op === "add" ? after : before;
    if (line.op !== "add" && before !== undefined) before += 1;
    if (line.op !== "remove" && after !== undefined) after += 1;
    return { op: line.op, number, segments: segments[index] ?? [] };
  });
}

/** The hunks cut to their first `limit` lines in all, a hunk with none left out. */
function headOf(hunks: readonly (readonly DiffLineRow[])[], limit: number): (readonly DiffLineRow[])[] {
  const head: (readonly DiffLineRow[])[] = [];
  let left = limit;
  for (const hunk of hunks) {
    if (left <= 0) break;
    head.push(hunk.slice(0, left));
    left -= hunk.length;
  }
  return head;
}

/** The text a change left: all of a file written whole, else what each hunk holds after it. */
function newTextOf({ written, hunks }: EditView): string {
  if (written !== undefined) return partText(written);
  const after = hunks.map(({ lines }) => lines.filter(({ op }) => op !== "remove").map(({ text }) => partText(text)));
  return after
    .filter((lines) => lines.length > 0)
    .map((lines) => lines.join("\n"))
    .join("\n\n");
}

/** Whether a change left a line, and the chat holds all of what it left. */
function copiesNewText({ written, hunks }: EditView): boolean {
  const left = hunks.flatMap(({ lines }) => lines.filter(({ op }) => op !== "remove").map(({ text }) => text));
  return left.length > 0 && (written === undefined ? left.every(isHeld) : isHeld(written));
}

function editRow(call: ToolCallItem, view: EditView): EditRow {
  const lines = view.hunks.reduce((sum, hunk) => sum + hunk.lines.length, 0);
  const hunks = whenAsked(() => view.hunks.map(hunkRows));
  const copies = whenAsked(() => copiesNewText(view));
  const head = whenAsked(() => (lines > EDIT_OPEN_LINES ? headOf(hunks(), EDIT_OPEN_LINES) : hunks()));
  return {
    kind: "edit",
    id: call.id,
    name: call.name,
    title: view.change === "create" ? "Create" : "Update",
    ...fileParts(view.path),
    added: view.added,
    removed: view.removed,
    get head() {
      return head();
    },
    more: Math.max(0, lines - EDIT_OPEN_LINES),
    get hunks() {
      return hunks();
    },
    omitted: view.omitted,
    get newText() {
      return newTextOf(view);
    },
    get copies() {
      return copies();
    },
    result: call.result === null ? undefined : resultRow(call.result),
  };
}

/** The names the calls are drawn by, in the order each first ran, with "×N" after one that ran more than once. */
function countedNames(calls: readonly ToolCallRow[]): string {
  const times = new Map<string, number>();
  for (const { name } of calls) times.set(name, (times.get(name) ?? 0) + 1);
  return [...times].map(([name, count]) => (count === 1 ? name : `${name} ×${count}`)).join(", ");
}

function groupRow(calls: readonly ToolCallItem[], defaultOpen: boolean): ToolGroupRow {
  const first = calls[0];
  const rows = calls.map(callRow);
  return {
    kind: "tool-group",
    id: `${first?.id ?? ""}#group`,
    title: `${calls.length} ${calls.length === 1 ? "tool" : "tools"}`,
    names: countedNames(rows),
    running: calls.some((call) => call.result === null),
    failed: rows.some((row) => row.result?.failed === true),
    defaultOpen,
    calls: rows,
  };
}

function noticeRow(item: NoticeItem): NoticeRow {
  return { kind: "notice", id: item.id, text: item.text.trim() === "" ? NOTICE_TEXT[item.reason] : item.text };
}

/** The views of calls that stand on their own rather than join the group of the calls around them. */
const SOLO_VIEWS: ReadonlySet<string> = new Set(["edit", "agent", "questions", "plan", "denied"]);

/** Whether an item joins the group of the calls around it: any call but a change to a file, a sub-agent started or a request of the person. */
const joinsGroup = (item: TurnItem): item is ToolCallItem =>
  item.kind === "tool-call" && !SOLO_VIEWS.has(item.view.kind);

const counted = (amount: number, noun: string): string => `${amount} ${noun}${amount === 1 ? "" : "s"}`;

/** The questions: named by their headers while they wait, each with its answer once answered. */
function questionsRow(call: ToolCallItem, view: QuestionsView): RequestRow {
  const label = (question: QuestionsView["questions"][number]): string =>
    question.header.trim() === "" ? question.question : question.header;
  const count = counted(view.questions.length, "question");
  const base = { kind: "request", id: call.id, request: "questions", state: view.state } as const;
  if (view.state === "waiting")
    return { ...base, title: `Asking ${count}`, detail: view.questions.map(label).join(" · "), answers: [] };
  if (view.state === "declined") return { ...base, title: `Asked ${count}`, detail: "Declined", answers: [] };
  const answers = view.questions.map((question) => ({
    label: label(question),
    answer: question.answer === null || question.answer.trim() === "" ? "Skipped" : question.answer,
  }));
  return { ...base, title: `Asked ${count}`, detail: undefined, answers };
}

const PLAN_TITLES: Readonly<Record<PlanView["state"], string>> = {
  waiting: "Plan waiting for approval",
  approved: "Plan approved",
  rejected: "Plan rejected",
};

function planRow(call: ToolCallItem, view: PlanView): RequestRow {
  return {
    kind: "request",
    id: call.id,
    request: "plan",
    title: PLAN_TITLES[view.state],
    detail: view.title,
    state: view.state,
    answers: [],
  };
}

function deniedRow(call: ToolCallItem, view: DeniedView): RequestRow {
  return {
    kind: "request",
    id: call.id,
    request: "permission",
    title: "Denied",
    detail: view.subject === "" ? view.tool : `${view.tool} · ${view.subject}`,
    state: "denied",
    answers: [],
  };
}

/** The row of a call that stands on its own: a change to a file, a sub-agent or a request of the person; none for others. */
function soloCallRow(item: ToolCallItem): FoldedRow | undefined {
  const { view } = item;
  switch (view.kind) {
    case "agent":
      return subAgentRow(item, view);
    case "edit":
      return editRow(item, view);
    case "questions":
      return questionsRow(item, view);
    case "plan":
      return planRow(item, view);
    case "denied":
      return deniedRow(item, view);
    default:
      return undefined;
  }
}

function subAgentRow(call: ToolCallItem, view: AgentView): SubAgentRow {
  const { kind: _kind, agentId: _agentId, ...shown } = view;
  return { kind: "sub-agent", id: call.id, callId: call.callId, ...shown };
}

/** Whether a row stays in sight after its turn ends, outside the fold of the turn's work. */
const staysInSight = (entry: FoldedRow): boolean =>
  entry.kind === "edit" || entry.kind === "sub-agent" || entry.kind === "request";

/** The row of an item that stands on its own: a change to a file, the agent's text or a notice; none for a person's message. */
function soloRow(item: TurnItem): FoldedRow | undefined {
  switch (item.kind) {
    case "tool-call":
      return soloCallRow(item);
    case "agent-text":
      return { kind: "agent-text", id: item.id, markdown: textOf(item.body) };
    case "notice":
      return noticeRow(item);
    default:
      return undefined;
  }
}

/** The items after the person's message as rows: a change to a file on its own, the other calls that follow one another gathered into one group. */
function entriesOf(items: readonly TurnItem[], groupsOpen: boolean): FoldedRow[] {
  const entries: FoldedRow[] = [];
  let calls: ToolCallItem[] = [];
  const flush = (): void => {
    if (calls.length > 0) entries.push(groupRow(calls, groupsOpen));
    calls = [];
  };
  for (const item of items) {
    if (joinsGroup(item)) {
      calls.push(item);
      continue;
    }
    flush();
    const row = soloRow(item);
    if (row !== undefined) entries.push(row);
  }
  flush();
  return entries;
}

function workedRow(turn: Turn, id: string, folded: readonly FoldedRow[]): WorkedRow {
  const label =
    turn.startedAt === null || turn.endedAt === null
      ? "Worked"
      : `Worked for ${formatDuration(turn.endedAt - turn.startedAt)}`;
  return { kind: "worked", id: `${id}#worked`, label, defaultOpen: false, rows: folded };
}

/**
 * Where a finished turn's work ends: before its last text, or, when it said nothing, before the notice that the person
 * stopped it or after its last tool group, whichever comes first. What follows, as a command the person ran after a stop,
 * stays visible.
 */
function foldEnd(entries: readonly FoldedRow[], items: readonly TurnItem[]): number {
  const text = lastIndexOf(entries, (entry) => entry.kind === "agent-text");
  if (text >= 0) return text;
  const afterWork = lastIndexOf(entries, (entry) => entry.kind !== "notice") + 1;
  const stop = items[lastIndexOf(items, (item) => item.kind === "notice" && item.reason === "interrupted")];
  return stop === undefined
    ? afterWork
    : Math.min(
        afterWork,
        lastIndexOf(entries, (entry) => entry.id === stop.id),
      );
}

/** The index of the last entry the test accepts; -1 when none. */
function lastIndexOf<Entry>(entries: readonly Entry[], accepts: (entry: Entry) => boolean): number {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry !== undefined && accepts(entry)) return index;
  }
  return -1;
}

/**
 * The rows of a turn: the person's message, then its work. A finished turn folds the work before its end behind one
 * Worked row, except its changes to files, which stay in sight after that row in the order they were made; with the
 * tool calls shown open nothing folds. Its groups start open or closed as the tool calls are shown.
 */
function turnRows(turn: Turn, shown: ToolCallsShown): TurnRows {
  const [first, ...later] = turn.items;
  const person = first?.kind === "person" ? first : undefined;
  const groupsOpen = shown === "automatic" ? !turn.finished : shown === "open";
  const entries = entriesOf(person === undefined ? turn.items : later, groupsOpen);
  const rows: ChatRow[] = [];
  if (person !== undefined)
    rows.push({ kind: "person", id: person.id, text: textOf(person.body), images: person.images });
  if (!turn.finished || shown === "open") return { id: turn.id, rows: [...rows, ...entries] };
  const end = foldEnd(entries, turn.items);
  const work = entries.slice(0, end);
  const folded = work.filter((entry) => !staysInSight(entry));
  if (folded.length > 0) rows.push(workedRow(turn, person?.id ?? turn.id, folded));
  return { id: turn.id, rows: [...rows, ...work.filter(staysInSight), ...entries.slice(end)] };
}

const bodyLength = (body: Body): number =>
  body.reduce((sum, part) => sum + (part.kind === "text" ? part.text.length : part.bytes + 1_000_000), 0);

/**
 * What can change how a turn is drawn, in a short string: a conversation read anew makes new objects of turns that say the
 * same, which this recognizes. A call's input is complete when it is written, so only its id counts.
 */
function signatureOf(turn: Turn): string {
  const parts = [turn.finished ? "done" : "open", String(turn.startedAt), String(turn.endedAt)];
  for (const item of turn.items) {
    switch (item.kind) {
      case "person":
        parts.push(`p${item.id}:${bodyLength(item.body)}:${item.images.length}`);
        break;
      case "agent-text":
        parts.push(`a${item.id}:${bodyLength(item.body)}`);
        break;
      case "tool-call":
        parts.push(
          `c${item.callId}:${item.result === null ? "-" : `${bodyLength(item.result.body)}:${item.result.isError}:${item.result.images.length}`}`,
        );
        if (item.view.kind === "agent")
          parts.push(`s${item.view.state}:${String(item.view.toolUses)}:${String(item.view.durationMs)}`);
        break;
      case "notice":
        parts.push(`n${item.id}:${item.text.length}`);
        break;
    }
  }
  return parts.join("|");
}

/** The rows of a turn, with the turn they were made from. */
type KnownTurn = { readonly turn: Turn; readonly signature: string; readonly rows: TurnRows };

/** The rows of a turn: those it had when it is the same object, or says the same. */
function knownTurn(turn: Turn, shown: ToolCallsShown, before: KnownTurn | undefined): KnownTurn {
  if (before?.turn === turn) return before;
  const signature = signatureOf(turn);
  return { turn, signature, rows: before?.signature === signature ? before.rows : turnRows(turn, shown) };
}

/**
 * Turns the conversation's turns into rows. It gives the same rows back for the same array of turns, and for a turn
 * that did not change when the array is another one, so a caller that draws by the rows' identity does work only for
 * the turns that changed.
 */
export class ConversationRows {
  private turns: readonly Turn[] | undefined;
  private shown: ToolCallsShown = "automatic";
  private rows: ChatRows = [];
  private known = new Map<string, KnownTurn>();

  /**
   * @param {readonly Turn[]} turns - The conversation's turns, as the port gave them.
   * @param {ToolCallsShown} shown - How the person chose to see the tool calls; a new choice draws every turn again.
   * @returns {ChatRows} One entry per turn: the person's bubble, a "Worked for" row folding a finished turn's work,
   *   the agent's text and the groups of tool calls. The same object as the last call's when `turns` is the same
   *   array, so a caller can tell that nothing changed.
   */
  of(turns: readonly Turn[], shown: ToolCallsShown = "automatic"): ChatRows {
    if (turns === this.turns && shown === this.shown) return this.rows;
    if (shown !== this.shown) this.known = new Map();
    const kept = new Map<string, KnownTurn>();
    this.rows = turns.map((turn) => {
      const entry = knownTurn(turn, shown, this.known.get(turn.id));
      kept.set(turn.id, entry);
      return entry.rows;
    });
    this.known = kept;
    this.turns = turns;
    this.shown = shown;
    return this.rows;
  }
}

/** Which rows the person opened or closed, by row id, so a redraw that adds lines keeps them. It never changes. */
export class Disclosure {
  private readonly chosen: ReadonlyMap<string, boolean>;

  /** @param {ReadonlyMap<string, boolean>} chosen - Whether each row the person chose for is open, by row id. */
  constructor(chosen: ReadonlyMap<string, boolean> = new Map()) {
    this.chosen = chosen;
  }

  /** Whether the row shows its content: the person's choice, else the row's own default. */
  isOpen(row: { id: string; defaultOpen: boolean }): boolean {
    return this.chosen.get(row.id) ?? row.defaultOpen;
  }

  /** The same choices with a closed row opened or an open one closed. */
  toggled(row: { id: string; defaultOpen: boolean }): Disclosure {
    return new Disclosure(new Map(this.chosen).set(row.id, !this.isOpen(row)));
  }
}
