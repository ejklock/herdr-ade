// What each of Hermes' tools did, as the port's views. Hermes tells a call with its input, then its answer as the JSON the
// model was given, whose fields differ with the tool. A tool not listed here, and one of an MCP server, is other. Names and
// fields are those of 1.1.2.
import {
  OTHER_VIEW,
  addValue,
  askedQuestions,
  commandView,
  counted,
  elidedOf,
  isFields,
  isName,
  isWhole,
  linesOf,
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
import type { TextPart, ToolResult, ToolView } from "@herdr-ade/agent-port";

/** What Hermes tells of a call once it ended: what the tool answered as `content`; empty before. */
export type Outcome = Fields;

/** A tool call: the tool's name, its input with the parts the helper left out in their places, and what is told of it. */
export type ToolCall = { name: string; input: Fields; outcome: Outcome; result: ToolResult | null };

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const answerOf = ({ content }: Outcome): Fields => (elidedOf(content) === undefined ? fieldsOf(content) : {});

/**
 * What a call asks for. Hermes has the model reach the tools it did not list through one of their own, `tool_call`, which
 * names them; one that asks for a single tool is that tool's call.
 *
 * @param {Fields} call - A call as it is recorded.
 * @returns {{ name: unknown, input: unknown }} The tool's name and its input, unchecked.
 */
export function calledOf({ name, input }: Fields): { name: unknown; input: unknown } {
  const inner = name === "tool_call" ? listOf(fieldsOf(input).calls) : [];
  const [only] = inner;
  return inner.length === 1 && isFields(only) ? { name: only.name, input: only.arguments } : { name, input };
}

/** What a search found, a line each. */
const foundIn = ({ matches, files }: Fields): string[] => [
  ...listOf(matches).map((match) => {
    const { path, line, content } = fieldsOf(match);
    return `${path}:${line}: ${content}`;
  }),
  ...listOf(files).filter(isName),
];

/** What a tool answered, as a text: what it printed or read, or why it failed, else all of it. */
function textOf(answer: Fields): TextPart[] {
  const body: TextPart[] = [];
  for (const value of [answer.output, answer.content, answer.diff]) addValue(body, value);
  if (isName(answer.error)) addValue(body, body.length === 0 ? answer.error : `\n${answer.error}`);
  if (body.length === 0) addValue(body, foundIn(answer).join("\n"));
  return body.length === 0 && answer.output === undefined
    ? [{ kind: "text", text: JSON.stringify(answer, null, 2) }]
    : body;
}

/**
 * @param {Outcome} outcome - What is told of a call.
 * @returns {ToolResult | null} The text the model was given; null while the call runs or waits.
 */
export function resultOf(outcome: Outcome): ToolResult | null {
  const { content } = outcome;
  if (content === undefined) return null;
  const answer = answerOf(outcome);
  const isRecord = Object.keys(answer).length > 0;
  const body: TextPart[] = isRecord ? textOf(answer) : [];
  if (!isRecord) addValue(body, content);
  return { body, isError: answer.success === false || isName(answer.error), images: [] };
}

/**
 * @param {Outcome} outcome - What is told of a call.
 * @returns {string | undefined} The name of the group of sub-agents the call started, which their report carries too.
 */
export const startedBy = (outcome: Outcome): string | undefined => nameOf(answerOf(outcome).delegation_id);

const commandBy =
  (field: string) =>
  ({ input, outcome, result }: ToolCall): ToolView => {
    const { exit_code: code, session_id: job } = answerOf(outcome);
    // One that runs on in the background has a name, and no code of its own yet.
    const isOver = isWhole(code) && job === undefined;
    return commandView(input[field], (result?.body ?? []).flatMap(partLines), isOver ? code : null);
  };

/** An edit, with the line numbers Hermes tells; before it does, the replacement asked for. */
function editOf({ input, outcome }: ToolCall): ToolView {
  const { diff, resolved_path: path, files_modified: files } = answerOf(outcome);
  const asked = () =>
    replacementHunks([input], ({ old_string: before = "", new_string: after = "" }) => ({ before, after }));
  return updateView(input.path ?? path ?? listOf(files)[0], unifiedHunks(nameOf(diff) ?? "") ?? asked());
}

function readOf({ input, outcome }: ToolCall): ToolView {
  const text = nameOf(answerOf(outcome).content);
  return readView(input.path, text === undefined ? null : counted(linesOf(text).length, "line"));
}

/** A search for text or for files, with how much it found as Hermes counts it. */
function searchOf({ input, outcome }: ToolCall): ToolView {
  const { total_count: found } = answerOf(outcome);
  const [noun, plural] = input.target === "files" ? ["file", "files"] : ["match", "matches"];
  return searchView(input.pattern, isWhole(found) ? counted(found, noun, plural) : null);
}

function questionsOf({ input, outcome, result }: ToolCall): ToolView {
  const { responses, outcome: ended } = answerOf(outcome);
  const questions = askedQuestions(input.questions, (_question, index) => {
    const { user_response: said } = fieldsOf(listOf(responses)[index]);
    return (Array.isArray(said) ? said.filter(isName).join(", ") : nameOf(said)) || null;
  });
  if (questions.length === 0) return OTHER_VIEW;
  if (result === null) return { kind: "questions", questions, state: "waiting" };
  return { kind: "questions", questions, state: ended === "submitted" ? "answered" : "declined" };
}

/** The sub-agents a call started, which work on after it was answered: how they ended is told later. */
function agentOf({ input, outcome, result }: ToolCall): ToolView {
  const goals = listOf(input.tasks).flatMap((task) => nameOf(fieldsOf(task).goal) ?? []);
  const [task] = goals;
  if (task === undefined) return OTHER_VIEW;
  const isOut = result === null || startedBy(outcome) !== undefined;
  return {
    kind: "agent",
    agentType: goals.length === 1 ? "agent" : `${goals.length} agents`,
    task: task.trim().split("\n", 1)[0] ?? task,
    background: startedBy(outcome) !== undefined,
    agentId: null,
    state: isOut ? "running" : result.isError ? "failed" : "done",
    toolUses: null,
    durationMs: null,
    summary: null,
  };
}

const VIEWS: ReadonlyMap<string, (call: ToolCall) => ToolView> = new Map([
  ["terminal", commandBy("command")],
  ["execute_code", commandBy("code")],
  ["write_file", ({ input }) => newFileView(input.path, input.content)],
  ["patch", editOf],
  ["read_file", readOf],
  ["search_files", searchOf],
  ["web_search", ({ input }) => searchView(input.query, null)],
  ["web_extract", ({ input }) => readView(listOf(input.urls)[0], null)],
  ["vision_analyze", ({ input }) => readView(input.image_url, null)],
  ["clarify", questionsOf],
  ["delegate_task", agentOf],
]);

const DENIED = /denied by user/;

/**
 * What a call did.
 *
 * @param {ToolCall} call - The call and what is told of it so far.
 * @returns {ToolView} The view; denied for a call the person did not allow, other for a tool not listed here. It never throws.
 */
export function toolViewOf(call: ToolCall): ToolView {
  const { name, input, outcome } = call;
  const { status, error } = answerOf(outcome);
  if (status !== "blocked" || !DENIED.test(nameOf(error) ?? "")) return VIEWS.get(name)?.(call) ?? OTHER_VIEW;
  return { kind: "denied", tool: name, subject: nameOf(input.command) ?? nameOf(input.path) ?? "" };
}
