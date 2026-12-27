// What each of OpenCode's tools did, as the port's views: an edit or a write is a change to a file, a shell call a command and
// its output, a read a read, a grep or a glob a search, a subagent a sub-agent and a question the questions it asked; any
// other tool is other. A view is read from the call's `state` as OpenCode stores it: its input and, once it ended, its
// content, its metadata or its error. Every field is checked before it is used; a call that lacks what its view needs is
// other.
import {
  OTHER_VIEW,
  addValue,
  askedQuestions,
  commandView,
  counted,
  firstTextOf,
  isFields,
  isWhole,
  nameOf,
  newFileView,
  partLines,
  readView,
  replacementHunks,
  searchView,
  unifiedHunks,
  updateView,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { DiffHunk, QuestionsView, SubAgentState, TextPart, ToolResult, ToolView } from "@herdr-ade/agent-port";

/** A tool call as the view is read from it: `metadata` is what OpenCode keeps beside the result, empty before it. */
export type ToolCall = { name: string; input: Fields; metadata: Fields; result: ToolResult | null };

/** The text part OpenCode adds after the output of a command that ended with a code other than 0. */
const EXIT_STATUS = /^Exit code: \d+$/;

/** How the result of a write begins when the file was there before. */
const REWROTE = /^Wrote\b/;

/** The first line of a read's result, when it read lines: `Read file <path>, lines <first>-<last>`. */
const LINES_READ = /, lines (\d+)-(\d+)$/;

/** The change OpenCode recorded with an edit's result, which it does for the one file the edit names. */
function recordedHunks({ files }: Fields): DiffHunk[] | undefined {
  const file: unknown = Array.isArray(files) ? files[0] : undefined;
  return isFields(file) && typeof file.patch === "string" ? unifiedHunks(file.patch) : undefined;
}

const editOf = ({ input, metadata }: ToolCall): ToolView =>
  updateView(
    input.path,
    recordedHunks(metadata) ??
      replacementHunks([input], ({ oldString, newString }) => ({ before: oldString, after: newString })),
  );

const writeOf = ({ input, result }: ToolCall): ToolView =>
  newFileView(input.path, input.content, REWROTE.test(firstTextOf(result)) ? "update" : "create");

const commandOf = ({ input, metadata, result }: ToolCall): ToolView =>
  commandView(input.command, (result?.body ?? []).flatMap(partLines), isWhole(metadata.exit) ? metadata.exit : null);

function readOf({ input, result }: ToolCall): ToolView {
  const lines = LINES_READ.exec(firstTextOf(result).split("\n", 1)[0] ?? "");
  return readView(input.path, lines === null ? null : counted(Number(lines[2]) - Number(lines[1]) + 1, "line"));
}

function searchOf({ input, metadata }: ToolCall): ToolView {
  const { matches, count: files } = metadata;
  if (isWhole(matches)) return searchView(input.pattern, counted(matches, "match", "matches"));
  return searchView(input.pattern, isWhole(files) ? counted(files, "file") : null);
}

const agentState = ({ metadata, result }: ToolCall): SubAgentState => {
  if (result === null || metadata.status === "running") return "running";
  return result.isError ? "failed" : "done";
};

/** A sub-agent; one still at work when its call was answered goes on in the background, and its end comes later. */
function agentOf(call: ToolCall): ToolView {
  const { input, metadata, result } = call;
  const task = nameOf(input.description);
  if (task === undefined) return OTHER_VIEW;
  const background = metadata.status === "running";
  const said = firstTextOf(result);
  return {
    kind: "agent",
    agentType: nameOf(input.agent) ?? "general",
    task,
    background,
    agentId: nameOf(metadata.sessionID) ?? null,
    state: agentState(call),
    toolUses: null,
    durationMs: null,
    summary: background || said === "" ? null : said,
  };
}

const answerOf = (answers: unknown, index: number): string | null => {
  const chosen: unknown = Array.isArray(answers) ? answers[index] : undefined;
  const said = Array.isArray(chosen) ? chosen.filter((label) => typeof label === "string") : [];
  return said.length === 0 ? null : said.join(", ");
};

const questionsState = (result: ToolResult | null): QuestionsView["state"] => {
  if (result === null) return "waiting";
  return result.isError ? "declined" : "answered";
};

function questionsOf({ input, metadata, result }: ToolCall): ToolView {
  const questions = askedQuestions(input.questions, (_, index) => answerOf(metadata.answers, index));
  return questions.length === 0 ? OTHER_VIEW : { kind: "questions", questions, state: questionsState(result) };
}

const VIEWS: ReadonlyMap<string, (call: ToolCall) => ToolView> = new Map([
  ["shell", commandOf],
  ["bash", commandOf],
  ["edit", editOf],
  ["write", writeOf],
  ["read", readOf],
  ["grep", searchOf],
  ["glob", searchOf],
  ["subagent", agentOf],
  ["question", questionsOf],
]);

/**
 * What one of OpenCode's tool calls did, as the port's view.
 *
 * @param {ToolCall} call - The call, with the parts the helper left out in their places.
 * @returns {ToolView} The view; other for a tool not listed here and for a call whose input lacks what its view needs.
 *   It never throws.
 */
export function toolViewOf(call: ToolCall): ToolView {
  return VIEWS.get(call.name)?.(call) ?? OTHER_VIEW;
}

/** The texts a tool gave, without the exit code a command's ends with, which its view tells. */
const textsOf = (content: unknown): unknown[] =>
  (Array.isArray(content) ? content : []).flatMap((part: unknown) => {
    if (!isFields(part) || part.type !== "text") return [];
    return typeof part.text === "string" && EXIT_STATUS.test(part.text) ? [] : [part.text];
  });

function outcomeOf(texts: readonly unknown[], isError: boolean): ToolResult {
  const body: TextPart[] = [];
  for (const text of texts) addValue(body, text);
  return { body, isError, images: [] };
}

/**
 * The outcome of a call.
 *
 * @param {Fields} state - The call's `state`, as OpenCode stores it.
 * @returns {ToolResult | null} The text the tool gave, without the exit code a command's ends with (its view tells it),
 *   or the error's message; null while the call runs.
 */
export function resultOf(state: Fields): ToolResult | null {
  if (state.status === "error") return outcomeOf([isFields(state.error) ? state.error.message : undefined], true);
  if (state.status !== "completed") return null;
  const exit = isFields(state.metadata) ? state.metadata.exit : undefined;
  return outcomeOf(textsOf(state.content), isWhole(exit) && exit !== 0);
}
