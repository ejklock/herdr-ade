// What each of OpenCode's tools did, as the port's views: an edit or a write is a change to a file, a shell call a command and
// its output, a read a read, a grep or a glob a search, a subagent a sub-agent and a question the questions it asked; any
// other tool is other. A view is read from the call's `state` as OpenCode stores it: its input and, once it ended, its
// content, its metadata or its error. Every field is checked before it is used; a call that lacks what its view needs is
// other.
import {
  addValue,
  diffLines,
  isFields,
  isWhole,
  nameOf,
  partLines,
  partOf,
  type AskedQuestion,
  type DiffHunk,
  type DiffLine,
  type DiffOp,
  type Fields,
  type QuestionsView,
  type SubAgentState,
  type TextPart,
  type ToolResult,
  type ToolView,
} from "@herdr-ade/agent-port";

/** A tool call as the view is read from it: `metadata` is what OpenCode keeps beside the result, empty before it. */
export type ToolCall = { name: string; input: Fields; metadata: Fields; result: ToolResult | null };

/** A write shows the first ten lines of the file, as the other harnesses' do, then how many it left out. */
const WRITE_LINE_LIMIT = 10;

const OTHER: ToolView = { kind: "other" };

/** The text part OpenCode adds after the output of a command that ended with a code other than 0. */
const EXIT_STATUS = /^Exit code: \d+$/;

/** How the result of a write begins when the file was there before. */
const REWROTE = /^Wrote\b/;

/** The first line of a read's result, when it read lines: `Read file <path>, lines <first>-<last>`. */
const LINES_READ = /, lines (\d+)-(\d+)$/;

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

const DIFF_OPS: ReadonlyMap<string, DiffOp> = new Map([
  [" ", "context"],
  ["+", "add"],
  ["-", "remove"],
]);

const countOf = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

const count = (hunks: readonly DiffHunk[], op: DiffOp): number =>
  hunks.reduce((sum, hunk) => sum + hunk.lines.filter((line) => line.op === op).length, 0);

/** The hunks of a unified diff; undefined when it holds none. A line before the first hunk is the diff's own header. */
function hunksOf(patch: string): DiffHunk[] | undefined {
  const hunks: { oldStart: number; newStart: number; lines: DiffLine[] }[] = [];
  for (const line of patch.split("\n")) {
    const start = HUNK.exec(line);
    if (start !== null) {
      hunks.push({ oldStart: Number(start[1]), newStart: Number(start[2]), lines: [] });
      continue;
    }
    const op = DIFF_OPS.get(line.slice(0, 1));
    if (op !== undefined) hunks.at(-1)?.lines.push({ op, text: { kind: "text", text: line.slice(1) } });
  }
  return hunks.length > 0 ? hunks : undefined;
}

/** The change OpenCode recorded with an edit's result, which it does for the one file the edit names. */
function recordedHunks({ files }: Fields): DiffHunk[] | undefined {
  const file: unknown = Array.isArray(files) ? files[0] : undefined;
  return isFields(file) && typeof file.patch === "string" ? hunksOf(file.patch) : undefined;
}

/** An edit read from its input alone: the old text's lines removed, then the new text's added. */
function askedHunks(input: Fields): DiffHunk[] | undefined {
  const before = partOf(input.oldString);
  const after = partOf(input.newString);
  if (before === undefined || after === undefined) return undefined;
  return [{ oldStart: null, newStart: null, lines: [...diffLines("remove", before), ...diffLines("add", after)] }];
}

function editOf({ input, metadata }: ToolCall): ToolView {
  const path = nameOf(input.path);
  const hunks = recordedHunks(metadata) ?? askedHunks(input);
  if (path === undefined || hunks === undefined) return OTHER;
  const [added, removed] = [count(hunks, "add"), count(hunks, "remove")];
  return { kind: "edit", path, change: "update", hunks, added, removed, omitted: 0 };
}

const firstText = (result: ToolResult | null): string => {
  const first = result?.body[0];
  return first?.kind === "text" ? first.text : "";
};

/** A write: the file's content as added lines from line 1, cut long. */
function writeOf({ input, result }: ToolCall): ToolView {
  const path = nameOf(input.path);
  const content = partOf(input.content);
  if (path === undefined || content === undefined) return OTHER;
  const lines = diffLines("add", content);
  const shown = lines.slice(0, WRITE_LINE_LIMIT);
  return {
    kind: "edit",
    path,
    change: REWROTE.test(firstText(result)) ? "update" : "create",
    hunks: shown.length === 0 ? [] : [{ oldStart: null, newStart: 1, lines: shown }],
    added: lines.length,
    removed: 0,
    omitted: lines.length - shown.length,
  };
}

function commandOf({ input, metadata, result }: ToolCall): ToolView {
  const command = partOf(input.command);
  if (command === undefined || (command.kind === "text" && command.text === "")) return OTHER;
  const exitCode = isWhole(metadata.exit) ? metadata.exit : null;
  return { kind: "command", command, output: (result?.body ?? []).flatMap(partLines), exitCode };
}

function readOf({ input, result }: ToolCall): ToolView {
  const path = nameOf(input.path);
  if (path === undefined) return OTHER;
  const lines = LINES_READ.exec(firstText(result).split("\n", 1)[0] ?? "");
  const detail = lines === null ? null : countOf(Number(lines[2]) - Number(lines[1]) + 1, "line", "lines");
  return { kind: "read", path, detail };
}

function searchOf({ input, metadata }: ToolCall): ToolView {
  const pattern = nameOf(input.pattern);
  if (pattern === undefined) return OTHER;
  const { matches, count: files } = metadata;
  if (isWhole(matches)) return { kind: "search", pattern, detail: countOf(matches, "match", "matches") };
  return { kind: "search", pattern, detail: isWhole(files) ? countOf(files, "file", "files") : null };
}

const agentState = ({ metadata, result }: ToolCall): SubAgentState => {
  if (result === null || metadata.status === "running") return "running";
  return result.isError ? "failed" : "done";
};

/** A sub-agent; one still at work when its call was answered goes on in the background, and its end comes later. */
function agentOf(call: ToolCall): ToolView {
  const { input, metadata, result } = call;
  const task = nameOf(input.description);
  if (task === undefined) return OTHER;
  const background = metadata.status === "running";
  const said = firstText(result);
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
  const asked = (Array.isArray(input.questions) ? input.questions : []).flatMap((entry, index): AskedQuestion[] => {
    const question = isFields(entry) ? nameOf(entry.question) : undefined;
    if (question === undefined) return [];
    return [{ header: nameOf(entry.header) ?? "", question, answer: answerOf(metadata.answers, index) }];
  });
  return asked.length === 0 ? OTHER : { kind: "questions", questions: asked, state: questionsState(result) };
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
  return VIEWS.get(call.name)?.(call) ?? OTHER;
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
