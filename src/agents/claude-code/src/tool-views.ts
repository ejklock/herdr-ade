// What each of Claude Code's tools did, as the port's views: an Edit, a MultiEdit or a Write is a change to a file, a
// Bash call a command, its output and what it says it does, a Read a read, a Grep or a Glob a search, a WebSearch a search of the web with
// its links, a WebFetch a page read from it, an Agent call a
// sub-agent started, with its type, task and, once its result says so, its state, agent id, tool uses, time and the final
// words it reported, an AskUserQuestion call the questions with the answers Claude Code recorded, an ExitPlanMode call the
// plan's title, waiting, approved or rejected, a call the person refused the tool and its command or file, a codemode
// call its program, a SendMessage call who it wrote to, about what and whether it was sent, a ToolSearch call what it
// asked for and the tools it loaded, a tool of an MCP server the server and the tool, and any other tool is other. A
// view is read from the call's input and, once the result line arrives, from the `toolUseResult` Claude Code writes on
// it. That record is parsed when its line is read into only the fields a view uses (`recordOf`), so a file's content
// that Claude Code keeps in it (a Read's file, an Edit's original file) is never held. Every field is checked before
// it is used; one of the wrong shape leaves the view to the input.
import {
  OTHER_VIEW,
  askedQuestions,
  commandView,
  counted,
  diffOpOf,
  firstTextOf,
  isFields,
  isName,
  isWhole,
  mcpView,
  nameOf,
  newFileView,
  partLines,
  partOf,
  planTitle,
  readView,
  replacementHunks,
  searchView,
  updateView,
  webPageView,
  webSearchView,
  wordsOf,
  type Fields,
  type Replacement,
} from "@herdr-ade/agent-kit";
import type { AgentView, DiffHunk, DiffLine, TextPart, ToolResult, ToolView, WebLink } from "@herdr-ade/agent-port";

/** A tool call as the view is read from it. */
export type ToolCall = { name: string; input: Fields };

/**
 * What a view reads of the record Claude Code writes beside a result (`toolUseResult`); a field is absent when the
 * record has none of the right shape.
 */
export type CallRecord = {
  /** Whether a Write made the file or replaced one. */
  readonly type?: "create" | "update";
  /** The patch of a change, with its line numbers; an empty list when the change changed nothing. */
  readonly hunks?: readonly DiffHunk[];
  readonly stdout?: TextPart;
  readonly stderr?: TextPart;
  readonly exitCode?: number;
  /** The lines a Read read. */
  readonly numLines?: number;
  /** The files a search found, and the matches it counted in them. */
  readonly numFiles?: number;
  readonly numMatches?: number;
  /** A sub-agent's id, and what its call's record says of it: `completed`, `async_launched` for one that runs on. */
  readonly agentId?: string;
  readonly agentStatus?: string;
  /** The tool calls and the time a sub-agent that ended took. */
  readonly totalToolUseCount?: number;
  readonly totalDurationMs?: number;
  /** A sub-agent's final words, as its record holds them. */
  readonly agentSummary?: string;
  /** The answers to an AskUserQuestion call, by the question's text. */
  readonly answers?: ReadonlyMap<string, string>;
  /** The links a web search found, and how long it took. */
  readonly links?: readonly WebLink[];
  readonly searchMs?: number;
  /** The server's status for a page read from the web, the page's size and how long the read took. */
  readonly httpStatus?: number;
  readonly pageBytes?: number;
  readonly pageMs?: number;
  /** Whether a message was sent, and what was said of the sending. */
  readonly sent?: boolean;
  readonly sendAnswer?: string;
  /** The names of the tools a search for tools loaded. */
  readonly toolNames?: readonly string[];
};

/** What came back from a call: its result, and what was kept of Claude Code's record of it. */
export type CallOutcome = { result: ToolResult | null; record: CallRecord | undefined };

/** The mark jsdiff writes for a line that ends the file with no line break; it is not a line of the file. */
const NO_NEWLINE_MARK = "\\";

/** One line of a patch as a diff line; "skip" for the no-line-break mark, undefined for a line of the wrong shape. */
function patchLine(value: unknown): DiffLine | "skip" | undefined {
  if (typeof value !== "string") return undefined;
  if (value.startsWith(NO_NEWLINE_MARK)) return "skip";
  const op = diffOpOf(value);
  return op === undefined ? undefined : { op, text: { kind: "text", text: value.slice(1) } };
}

function patchHunk(value: unknown): DiffHunk | undefined {
  if (!isFields(value) || !isWhole(value.oldStart) || !isWhole(value.newStart) || !Array.isArray(value.lines))
    return undefined;
  const lines: DiffLine[] = [];
  for (const item of value.lines) {
    const line = patchLine(item);
    if (line === undefined) return undefined;
    if (line !== "skip") lines.push(line);
  }
  return { oldStart: value.oldStart, newStart: value.newStart, lines };
}

/**
 * The hunks of the patch Claude Code recorded for a change (`structuredPatch`).
 *
 * @param {unknown} patch - The record's `structuredPatch`, as written.
 * @returns {DiffHunk[] | undefined} The hunks with their line numbers, none for an empty list; undefined when it is not
 *   a list or any hunk is of the wrong shape, so the view reads the change from the input instead.
 */
function patchHunks(patch: unknown): DiffHunk[] | undefined {
  if (!Array.isArray(patch)) return undefined;
  const hunks: DiffHunk[] = [];
  for (const item of patch) {
    const hunk = patchHunk(item);
    if (hunk === undefined) return undefined;
    hunks.push(hunk);
  }
  return hunks;
}

/** The record's patch when it holds at least one hunk. */
const heldPatch = (record: CallRecord | undefined): readonly DiffHunk[] | undefined =>
  record?.hunks !== undefined && record.hunks.length > 0 ? record.hunks : undefined;

/** The two texts of an Edit, or of one entry of a MultiEdit. */
const replacementOf = (edit: Fields): Replacement => ({ before: edit.old_string, after: edit.new_string });

const editOf = (input: Fields, { record }: CallOutcome): ToolView =>
  updateView(input.file_path, heldPatch(record) ?? replacementHunks([input], replacementOf));

function multiEditOf(input: Fields, { record }: CallOutcome): ToolView {
  if (!Array.isArray(input.edits)) return OTHER_VIEW;
  return updateView(input.file_path, heldPatch(record) ?? replacementHunks(input.edits, replacementOf));
}

/**
 * A Write: the patch Claude Code recorded when it holds hunks; no lines when it replaced a file with what it held;
 * else the content as added lines from line 1, cut long.
 */
function writeOf(input: Fields, { record }: CallOutcome): ToolView {
  if (partOf(input.content) === undefined) return OTHER_VIEW;
  const patch = heldPatch(record);
  if (patch !== undefined) return updateView(input.file_path, patch);
  if (record?.type === "update" && record.hunks !== undefined) return updateView(input.file_path, []);
  return newFileView(input.file_path, input.content, record?.type);
}

/** What a command printed: stdout then stderr as Claude Code recorded them, else the lines of the result's text. */
function outputOf({ record, result }: CallOutcome): TextPart[] {
  if (record?.stdout !== undefined && record.stderr !== undefined)
    return [...partLines(record.stdout), ...partLines(record.stderr)];
  return result === null ? [] : result.body.flatMap(partLines);
}

const commandOf = (input: Fields, outcome: CallOutcome): ToolView =>
  commandView(input.command, outputOf(outcome), outcome.record?.exitCode ?? null, input.description);

const readOf = (input: Fields, { record }: CallOutcome): ToolView =>
  readView(input.file_path, record?.numLines === undefined ? null : counted(record.numLines, "line"));

/** What a search reports: "5 matches in 2 files" when it counted both, else how many files it found. */
function searchDetail(record: CallRecord | undefined): string | null {
  if (record?.numFiles === undefined) return null;
  const files = counted(record.numFiles, "file");
  return record.numMatches === undefined ? files : `${counted(record.numMatches, "match", "matches")} in ${files}`;
}

const searchOf = (input: Fields, { record }: CallOutcome): ToolView => searchView(input.pattern, searchDetail(record));

const webSearchOf = (input: Fields, { record }: CallOutcome): ToolView =>
  webSearchView(input.query, record?.links ?? null, record?.searchMs ?? null);

const webPageOf = (input: Fields, { record }: CallOutcome): ToolView =>
  webPageView(input.url, {
    status: record?.httpStatus ?? null,
    bytes: record?.pageBytes ?? null,
    durationMs: record?.pageMs ?? null,
  });

/** The agent type Claude Code gives a sub-agent whose call names none. */
const DEFAULT_AGENT_TYPE = "general-purpose";

/** A sub-agent's state from its call's result and record: running until a result says it ended, or while it runs on in the background. */
function agentState({ result, record }: CallOutcome): AgentView["state"] {
  if (result === null) return "running";
  if (result.isError) return "failed";
  if (record?.agentStatus === "async_launched") return "running";
  return record?.agentStatus === undefined || record.agentStatus === "completed" ? "done" : "failed";
}

function agentOf(input: Fields, outcome: CallOutcome): ToolView {
  const { record } = outcome;
  return {
    kind: "agent",
    agentType: nameOf(input.subagent_type) ?? DEFAULT_AGENT_TYPE,
    task: nameOf(input.description) ?? "",
    background: input.run_in_background === true,
    agentId: record?.agentId ?? null,
    state: agentState(outcome),
    toolUses: record?.agentStatus === "completed" ? (record.totalToolUseCount ?? null) : null,
    durationMs: record?.agentStatus === "completed" ? (record.totalDurationMs ?? null) : null,
    summary: record?.agentStatus === "completed" ? (record.agentSummary ?? null) : null,
  };
}

/** The text of a sub-agent's final words, joined from the text blocks its record holds; undefined when it holds none. */
function summaryOf(content: unknown): string | undefined {
  if (!Array.isArray(content)) return undefined;
  const text = content
    .flatMap((block) =>
      isFields(block) && block.type === "text" && typeof block.text === "string" ? [block.text] : [],
    )
    .join("\n")
    .trim();
  return text === "" ? undefined : text;
}

/** A sub-agent's id: letters, digits, `_` and `-`, as Claude Code names its transcript by it. */
const AGENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** What a sub-agent call's record says of the sub-agent. */
function agentFields(
  recorded: Fields,
): Pick<CallRecord, "agentId" | "agentStatus" | "totalToolUseCount" | "totalDurationMs" | "agentSummary"> {
  const agentId =
    typeof recorded.agentId === "string" && AGENT_ID.test(recorded.agentId) ? recorded.agentId : undefined;
  const agentSummary = agentId === undefined ? undefined : summaryOf(recorded.content);
  return {
    ...(agentSummary === undefined ? {} : { agentSummary }),
    ...(agentId === undefined ? {} : { agentId }),
    ...(isName(recorded.status) ? { agentStatus: recorded.status } : {}),
    ...(isWhole(recorded.totalToolUseCount) ? { totalToolUseCount: recorded.totalToolUseCount } : {}),
    ...(isWhole(recorded.totalDurationMs) ? { totalDurationMs: recorded.totalDurationMs } : {}),
  };
}

/** The patch of a change and whether a Write made or replaced its file. */
function changeFields(recorded: Fields): Pick<CallRecord, "type" | "hunks"> {
  const hunks = patchHunks(recorded.structuredPatch);
  const type = recorded.type === "create" || recorded.type === "update" ? recorded.type : undefined;
  return { ...(type === undefined ? {} : { type }), ...(hunks === undefined ? {} : { hunks }) };
}

/** What a command printed and how it ended. */
function commandFields(recorded: Fields): Pick<CallRecord, "stdout" | "stderr" | "exitCode"> {
  const stdout = partOf(recorded.stdout);
  const stderr = partOf(recorded.stderr);
  return {
    ...(stdout === undefined ? {} : { stdout }),
    ...(stderr === undefined ? {} : { stderr }),
    ...(isWhole(recorded.exitCode) ? { exitCode: recorded.exitCode } : {}),
  };
}

/** How many lines a read read, and how many files and matches a search found. */
function countFields(recorded: Fields): Pick<CallRecord, "numLines" | "numFiles" | "numMatches"> {
  const numLines = isFields(recorded.file) ? recorded.file.numLines : undefined;
  return {
    ...(isWhole(numLines) ? { numLines } : {}),
    ...(isWhole(recorded.numFiles) ? { numFiles: recorded.numFiles } : {}),
    ...(isWhole(recorded.numMatches) ? { numMatches: recorded.numMatches } : {}),
  };
}

/** The most links kept of one web search. */
const LINK_LIMIT = 50;

/** One entry of a list of results as a link: none without an address, the title "" for one without a title. */
function linkOf(entry: unknown): WebLink[] {
  if (!isFields(entry) || typeof entry.url !== "string") return [];
  return [{ title: typeof entry.title === "string" ? entry.title : "", url: entry.url }];
}

/**
 * The links of a web search: those of the list each object among its results holds, in order, at most 50; undefined
 * when the record holds no list of results. The words the search says of them are not kept.
 */
function linksOf(results: unknown): WebLink[] | undefined {
  if (!Array.isArray(results)) return undefined;
  const entries: unknown[] = results.flatMap((each) =>
    isFields(each) && Array.isArray(each.content) ? each.content : [],
  );
  return entries.flatMap(linkOf).slice(0, LINK_LIMIT);
}

/** A time span in whole milliseconds, from a number of `unit` milliseconds; undefined for a value that is no span. */
function spanOf(value: unknown, unit: number): number | undefined {
  const milliseconds = typeof value === "number" ? value * unit : Number.NaN;
  return Number.isFinite(milliseconds) && milliseconds >= 0 ? Math.round(milliseconds) : undefined;
}

/** What a web search found and how long it took; what a page read answered. No text of either is kept. */
function webFields(recorded: Fields): Pick<CallRecord, "links" | "searchMs" | "httpStatus" | "pageBytes" | "pageMs"> {
  const links = linksOf(recorded.results);
  const searchMs = spanOf(recorded.durationSeconds, 1000);
  const pageMs = spanOf(recorded.durationMs, 1);
  return {
    ...(links === undefined ? {} : { links }),
    ...(searchMs === undefined ? {} : { searchMs }),
    ...(isWhole(recorded.code) ? { httpStatus: recorded.code } : {}),
    ...(isWhole(recorded.bytes) ? { pageBytes: recorded.bytes } : {}),
    ...(pageMs === undefined ? {} : { pageMs }),
  };
}

/** Whether a message was sent and what was said of it. */
function sendFields(recorded: Fields): Pick<CallRecord, "sent" | "sendAnswer"> {
  const { success, message } = recorded;
  return {
    ...(typeof success === "boolean" ? { sent: success } : {}),
    ...(isName(message) ? { sendAnswer: message } : {}),
  };
}

/** The most names kept of the tools one search loaded. */
const TOOL_NAME_LIMIT = 100;

/** The names of the tools a search for tools loaded: those of its matches that are names, at most 100. */
function loadedFields({ matches }: Fields): Pick<CallRecord, "toolNames"> {
  return Array.isArray(matches) ? { toolNames: matches.filter(isName).slice(0, TOOL_NAME_LIMIT) } : {};
}

/**
 * The part of Claude Code's record of a call (`toolUseResult`) that a view reads, parsed when its line is read.
 *
 * @param {unknown} recorded - The record as written, with the parts the helper left out in their places.
 * @returns {CallRecord | undefined} The fields of the right shape and nothing else (no file content, no original file,
 *   no old or new string); undefined when the record is not an object, as an error's text is.
 */
export function recordOf(recorded: unknown): CallRecord | undefined {
  if (!isFields(recorded)) return undefined;
  return {
    ...changeFields(recorded),
    ...commandFields(recorded),
    ...countFields(recorded),
    ...agentFields(recorded),
    ...answerFields(recorded),
    ...webFields(recorded),
    ...sendFields(recorded),
    ...loadedFields(recorded),
  };
}

/** The answers an AskUserQuestion record holds: each string answer by its question. */
function answerFields(recorded: Fields): Pick<CallRecord, "answers"> {
  const { answers } = recorded;
  if (!isFields(answers)) return {};
  return {
    answers: new Map(
      Object.entries(answers).flatMap(([question, answer]) =>
        typeof answer === "string" ? [[question, answer] as const] : [],
      ),
    ),
  };
}

/** What Claude Code writes as the result of a call the person refused in its dialog. */
const REFUSAL = "The user doesn't want to proceed with this tool use";

/** Whether the person refused the call: an error result that starts with Claude Code's refusal. */
const refused = ({ result }: CallOutcome): boolean =>
  result?.isError === true && firstTextOf(result).startsWith(REFUSAL);

/** The questions of an AskUserQuestion call, with the answers once Claude Code recorded them. */
function questionsOf(input: Fields, outcome: CallOutcome): ToolView {
  const answered = outcome.result !== null && !refused(outcome);
  const answers = answered ? outcome.record?.answers : undefined;
  const questions = askedQuestions(input.questions, (question) => answers?.get(question) ?? null);
  if (questions.length === 0) return OTHER_VIEW;
  return {
    kind: "questions",
    questions,
    state: outcome.result === null ? "waiting" : answered ? "answered" : "declined",
  };
}

function planOf(input: Fields, { result }: CallOutcome): ToolView {
  const state = result === null ? "waiting" : result.isError ? "rejected" : "approved";
  return { kind: "plan", title: planTitle(input.plan), state };
}

/** A codemode call: the program it ran; a tool of its server when it holds no code to show. */
function programOf(name: string, input: Fields): ToolView {
  const code = wordsOf(input.code);
  if (code === undefined) return mcpView(name);
  return { kind: "program", language: "JavaScript", code, about: wordsOf(input.description) ?? null };
}

/** A SendMessage call: who it wrote to and what, with what the record says of the sending. */
function messageOf(input: Fields, { record }: CallOutcome): ToolView {
  const to = wordsOf(input.to);
  if (to === undefined) return OTHER_VIEW;
  return {
    kind: "message",
    to,
    about: wordsOf(input.summary) ?? null,
    text: typeof input.message === "string" ? input.message : null,
    sent: record?.sent ?? null,
    answer: record?.sendAnswer ?? null,
  };
}

/** A ToolSearch call: what it asked for and the tools its record says it loaded. */
function loadedToolsOf(input: Fields, { record }: CallOutcome): ToolView {
  const query = wordsOf(input.query);
  return query === undefined ? OTHER_VIEW : { kind: "loaded-tools", query, names: record?.toolNames ?? null };
}

/** What a refused call was for: its command, file, path, pattern, address or query; empty when its input names none. */
function subjectOf(input: Fields): string {
  const named = [input.command, input.file_path, input.path, input.pattern, input.url, input.query].find(
    (value): value is string => typeof value === "string",
  );
  return named ?? "";
}

/** The tools whose own view says the person refused them: declined questions, a rejected plan. */
const OWN_REFUSAL: ReadonlySet<string> = new Set(["AskUserQuestion", "ExitPlanMode"]);

/** The name Claude Code calls codemode by. */
const CODEMODE = "mcp__codemode__codemode";

const VIEWS: ReadonlyMap<string, (input: Fields, outcome: CallOutcome) => ToolView> = new Map([
  ["Edit", editOf],
  ["MultiEdit", multiEditOf],
  ["Write", writeOf],
  ["Bash", commandOf],
  ["Read", readOf],
  ["Grep", searchOf],
  ["Glob", searchOf],
  ["WebSearch", webSearchOf],
  ["WebFetch", webPageOf],
  ["Agent", agentOf],
  ["AskUserQuestion", questionsOf],
  ["ExitPlanMode", planOf],
  [CODEMODE, (input) => programOf(CODEMODE, input)],
  ["SendMessage", messageOf],
  ["ToolSearch", loadedToolsOf],
]);

/**
 * What one of Claude Code's tool calls did, as the port's view.
 *
 * @param {ToolCall} call - The tool's name and its input, with the parts the helper left out in their places.
 * @param {CallOutcome} outcome - The call's result (null while it runs) and the `toolUseResult` written beside it.
 * @returns {ToolView} The change, command, read, search, web search, page read, sub-agent, questions, plan, program,
 *   message or loaded tools the call made, or the call the person refused; for a tool not listed here, the server and
 *   tool of an MCP one, else other; other for a call whose input lacks what its view needs. A record of the wrong shape
 *   leaves the view to the input; it never throws.
 */
export function toolViewOf(call: ToolCall, outcome: CallOutcome): ToolView {
  if (!OWN_REFUSAL.has(call.name) && refused(outcome))
    return { kind: "denied", tool: call.name, subject: subjectOf(call.input) };
  return VIEWS.get(call.name)?.(call.input, outcome) ?? mcpView(call.name);
}
