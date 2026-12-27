// What each of Grok's tools did, as the port's views. A call is told in three lines: what the model asked, the call once it is
// allowed, and how it ended, with the text the model was given in `content` and the tool's own answer in `rawOutput`.
// Names and shapes are those of 1.0.116.
import {
  OTHER_VIEW,
  addValue,
  askedQuestions,
  commandView,
  counted,
  diffLines,
  isFields,
  isWhole,
  nameOf,
  newFileView,
  partLines,
  partOf,
  planTitle,
  readView,
  replacementHunks,
  searchView,
  updateView,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { DiffHunk, DiffLine, SubAgentState, TextPart, ToolResult, ToolView } from "@herdr-ade/agent-port";

/** What later lines say of a call; each part is absent until a line tells it. */
export type Outcome = {
  /** How it ended. */
  readonly ended?: Fields;
  /** How the sub-agent it started ended, for one that worked on in the background. */
  readonly agentEnd?: Fields;
  /** The turn was stopped before it ended. */
  readonly stopped?: boolean;
};

/** A tool call: the tool's name, its input with the parts the helper left out in their places, and what is told of it. */
export type ToolCall = { name: string; input: Fields; outcome: Outcome; result: ToolResult | null };

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The tool's own answer. */
const answerOf = ({ outcome }: Pick<ToolCall, "outcome">): Fields => fieldsOf(outcome.ended?.rawOutput);

/** The code a command ended with; null while it goes on in the background, and for any other tool. */
function exitCodeOf(ended: Fields | undefined): number | null {
  const { exit_code: code } = fieldsOf(ended?.rawOutput);
  return typeof code === "number" ? code : null;
}

/**
 * What a call came to.
 *
 * @param {Outcome} outcome - What later lines say of it.
 * @returns {ToolResult | null} The text the model was given, or why it failed; empty and an error for a call that was
 *   stopped; null while it runs or waits.
 */
export function resultOf({ ended, stopped }: Outcome): ToolResult | null {
  if (ended === undefined) return stopped === true ? { body: [], isError: true, images: [] } : null;
  const body: TextPart[] = [];
  for (const block of listOf(ended.content)) addValue(body, fieldsOf(fieldsOf(block).content).text);
  if (body.length === 0) {
    // A folder's list, and what a command the person ran printed, are told in the tool's own answer alone.
    const { Content: folder, output_for_prompt: printed } = fieldsOf(ended.rawOutput);
    addValue(body, fieldsOf(folder).content ?? printed);
  }
  return { body, isError: ended.status !== "completed" || (exitCodeOf(ended) ?? 0) !== 0, images: [] };
}

const commandOf = ({ input, outcome, result }: ToolCall): ToolView =>
  commandView(input.command, result?.body.flatMap(partLines) ?? [], exitCodeOf(outcome.ended));

const linesFrom = (op: DiffLine["op"], text: unknown): DiffLine[] => {
  const part = text === "" ? undefined : partOf(text);
  return part === undefined ? [] : diffLines(op, part);
};

/** One place a file was changed at, with the lines around it as Grok tells them. */
function hunkOf(detail: unknown): DiffHunk {
  const { old_string, new_string, old_line, new_line, context_before, context_after } = fieldsOf(detail);
  const before = linesFrom("context", context_before);
  const startOf = (line: unknown): number | null => (isWhole(line) ? Math.max(1, line - before.length) : null);
  return {
    oldStart: startOf(old_line),
    newStart: startOf(new_line),
    lines: [
      ...before,
      ...linesFrom("remove", old_string),
      ...linesFrom("add", new_string),
      ...linesFrom("context", context_after),
    ],
  };
}

/** A change of a file: where it was made, or what the model asked while it waits, failed, or tells no place. */
function editOf({ input, outcome }: ToolCall): ToolView {
  const details = listOf(fieldsOf(fieldsOf(answerOf({ outcome }).EditsApplied).edits).details);
  if (details.length > 0) return updateView(input.file_path, details.map(hunkOf));
  return updateView(
    input.file_path,
    replacementHunks([input], ({ old_string: before, new_string: after }) => ({ before, after })),
  );
}

/** A file written whole; one that was there before shows what was replaced. */
function writeOf(call: ToolCall): ToolView {
  const { old_string: replaced } = fieldsOf(answerOf(call).EditsApplied);
  return replaced === undefined || replaced === ""
    ? newFileView(call.input.file_path, call.input.content)
    : editOf(call);
}

function readOf(call: ToolCall): ToolView {
  const { total_lines: lines } = fieldsOf(answerOf(call).FileContent);
  return readView(call.input.target_file, isWhole(lines) ? counted(lines, "line") : null);
}

function searchOf(call: ToolCall): ToolView {
  const { match_count: found } = answerOf(call);
  return searchView(call.input.pattern, isWhole(found) ? counted(found, "match", "matches") : null);
}

/** What the person chose or wrote for each question; none are told when they answered nothing. */
function questionsOf(call: ToolCall): ToolView {
  const answers = listOf(fieldsOf(answerOf(call).UserAnswered).answers).map(fieldsOf);
  const picked = (index: number): string | null => {
    const words = listOf(answers[index]?.picked).filter((word) => typeof word === "string");
    return words.length === 0 ? null : words.join(", ");
  };
  const questions = askedQuestions(call.input.questions, (_question, index) => picked(index));
  if (questions.length === 0) return OTHER_VIEW;
  const state = answers.length > 0 ? "answered" : "declined";
  return { kind: "questions", questions, state: call.result === null ? "waiting" : state };
}

/** The plan, which Grok keeps in a file of its own and tells once it was approved. */
function planOf(call: ToolCall): ToolView {
  const { PlanReady: ready, EmptyPlan: empty } = answerOf(call);
  const ended = isFields(ready) || isFields(empty) ? "approved" : "rejected";
  return {
    kind: "plan",
    title: planTitle(fieldsOf(ready).plan_content),
    state: call.result === null ? "waiting" : ended,
  };
}

const AGENT_ID = /^subagent_id: (\S+)$/m;

/**
 * The id of the sub-agent a call left working in the background.
 *
 * @param {Fields} ended - The end of the call.
 * @returns {string | undefined} Its id; undefined for any other call.
 */
export function backgroundAgentOf({ rawOutput }: Fields): string | undefined {
  const { type, text } = fieldsOf(rawOutput);
  return type === "Text" && typeof text === "string" ? AGENT_ID.exec(text)?.[1] : undefined;
}

/** Where a sub-agent is; one in the background goes on after its call was answered. */
function agentStateOf({ outcome, result }: ToolCall, background: boolean): SubAgentState {
  const { agentEnd } = outcome;
  if (agentEnd !== undefined) return agentEnd.status === "completed" ? "done" : "failed";
  if (result === null) return "running";
  if (result.isError) return "failed";
  return background ? "running" : "done";
}

function agentOf(call: ToolCall): ToolView {
  const { input, outcome } = call;
  const task = nameOf(input.prompt) ?? nameOf(input.description);
  if (task === undefined) return OTHER_VIEW;
  const background = input.background === true;
  const told = outcome.agentEnd ?? answerOf(call);
  return {
    kind: "agent",
    agentType: nameOf(input.subagent_type) ?? nameOf(told.subagent_type) ?? "general-purpose",
    task,
    background,
    agentId: null,
    state: agentStateOf(call, background),
    toolUses: isWhole(told.tool_calls) ? told.tool_calls : null,
    durationMs: isWhole(told.duration_ms) ? told.duration_ms : null,
    summary: nameOf(told.output) ?? null,
  };
}

const VIEWS: ReadonlyMap<string, (call: ToolCall) => ToolView> = new Map([
  ["run_terminal_command", commandOf],
  ["read_file", readOf],
  ["write", writeOf],
  ["search_replace", editOf],
  ["grep", searchOf],
  ["list_dir", ({ input }) => readView(input.target_directory, null)],
  ["web_search", ({ input }) => searchView(input.query, null)],
  ["ask_user_question", questionsOf],
  ["exit_plan_mode", planOf],
  ["spawn_subagent", agentOf],
]);

/** The input that says what a call was about, by the names Grok's tools give it. */
const SUBJECTS = ["command", "file_path", "target_file", "target_directory", "pattern", "url", "query"];

/** Whether the person did not allow the call; one stopped while it asked was not refused. */
const wasRefused = ({ ended }: Outcome): boolean => fieldsOf(ended?._meta).toolNotRun === "rejected";

/**
 * What a call did.
 *
 * @param {ToolCall} call - The call and what is told of it so far.
 * @returns {ToolView} The view; denied for a call that was not allowed, other for a tool not listed here. It never throws.
 */
export function toolViewOf(call: ToolCall): ToolView {
  if (!wasRefused(call.outcome)) return VIEWS.get(call.name)?.(call) ?? OTHER_VIEW;
  const subject = SUBJECTS.map((name) => nameOf(call.input[name])).find((value) => value !== undefined);
  return { kind: "denied", tool: call.name, subject: subject ?? "" };
}
