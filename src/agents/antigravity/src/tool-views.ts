// What each of Antigravity CLI's tools did, as the port's views. A call is read from what the model asked and from the step
// that answers it, whose text is what the model was given: two lines with its times, then what the tool says. Names and
// shapes are those of 1.6.4.
import {
  OTHER_VIEW,
  addText,
  addValue,
  askedQuestions,
  commandView,
  counted,
  firstTextOf,
  nameOf,
  newFileView,
  partLines,
  readView,
  replacementHunks,
  searchView,
  updateView,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { SubAgentState, TextPart, ToolResult, ToolView } from "@herdr-ade/agent-port";

/** What later steps say of a call; each part is absent until one tells it. */
export type Outcome = {
  /** The step that answers it. */
  readonly ended?: Fields;
  /** What a command left in the background came to, as the model was told. */
  readonly printed?: string;
  /** The last answer of the sub-agent it started. */
  readonly agentSaid?: string;
  /** The person stopped it, or did not allow it: Antigravity writes both alike. */
  readonly stopped?: boolean;
};

/** A tool call: the tool's name, its input with the parts the helper left out in their places, and what is told of it. */
export type ToolCall = { name: string; input: Fields; outcome: Outcome; result: ToolResult | null };

const TIMES = /^Created At: [^\n]*\n(?:Completed At: [^\n]*\n)?/;
/** What stands before a long output, whose middle is left out with a line that says so. */
const CUT = /^The tool's output was truncated[^\n]*\n\nHere is a preview[^\n]*\n/;
const FAILED = /^(?:Encountered error in step execution|Error invalid tool call): /;
const IN_BACKGROUND = /^(Tool is running as a background task) with task id: [\s\S]*$/;
const COMMAND =
  /^(?:Duration: [^\n]*\n)?Command exited with code (-?\d+)\.\n\n(?:Command output:\n|No output from the command\.\n?)?/;

/** What a tool says, without the lines Antigravity puts in front of it. */
const plain = (text: string): string =>
  text.replace(TIMES, "").replace(CUT, "").replace(FAILED, "").replace(IN_BACKGROUND, "$1").replaceAll("\r\n", "\n");

/** The code a command ended with; null while it goes on in the background, and for any other tool. */
function exitCodeOf({ ended, printed }: Outcome): number | null {
  const told = printed === undefined ? ended?.exit_code : COMMAND.exec(printed)?.[1];
  return told === undefined ? null : Number(told);
}

/**
 * What a call came to.
 *
 * @param {Outcome} outcome - What later steps say of it.
 * @returns {ToolResult | null} The text the model was given, or why it failed; empty and an error for a call that was
 *   stopped; null while it runs or waits.
 */
export function resultOf(outcome: Outcome): ToolResult | null {
  const { ended, printed, stopped } = outcome;
  if (stopped === true) return { body: [], isError: true, images: [] };
  if (ended === undefined) return null;
  const body: TextPart[] = [];
  const told = printed ?? ended.content;
  if (typeof told === "string") addText(body, plain(told).replace(COMMAND, ""));
  else addValue(body, told);
  const hasFailed = ended.status === "ERROR" || ended.status === "INVALID";
  return { body, isError: hasFailed || (exitCodeOf(outcome) ?? 0) !== 0, images: [] };
}

const commandOf = ({ input, outcome, result }: ToolCall): ToolView =>
  commandView(input.CommandLine, result?.body.flatMap(partLines) ?? [], exitCodeOf(outcome));

const SHOWN_LINES = /^Showing lines (\d+)-(\d+) of \d+$/m;

function readOf({ input, result }: ToolCall): ToolView {
  const [, from, to] = SHOWN_LINES.exec(firstTextOf(result)) ?? [];
  const lines = from === undefined || to === undefined ? null : counted(Number(to) - Number(from) + 1, "line");
  return readView(input.Path, lines);
}

/** A file written whole or added to; whether it was there before is told by neither the call nor its answer. */
const writeOf = ({ input }: ToolCall): ToolView =>
  newFileView(input.Path, input.Content, input.Append === true || input.Overwrite === true ? "update" : "create");

function editOf({ input }: ToolCall): ToolView {
  const edits: readonly unknown[] = Array.isArray(input.Edits) ? input.Edits : [input];
  return updateView(
    input.Path,
    replacementHunks(edits, ({ Target: before, Replacement: after }) => ({ before, after })),
  );
}

const NOT_ANSWERED = "User Skipped";

/** What the person chose or wrote for each question, told as `A1: …`, `A2: …`; none are told when they skipped them all. */
function questionsOf({ input, result }: ToolCall): ToolView {
  const told = firstTextOf(result);
  const answerOf = (index: number): string | null => {
    const from = `\n${told}`.indexOf(`\nA${index + 1}: `);
    if (from === -1) return null;
    const rest = told.slice(from + `A${index + 1}: `.length);
    const next = rest.indexOf(`\nA${index + 2}: `);
    const answer = next === -1 ? rest : rest.slice(0, next);
    return answer === NOT_ANSWERED ? null : answer;
  };
  const questions = askedQuestions(input.questions, (_question, index) => answerOf(index));
  if (questions.length === 0) return OTHER_VIEW;
  const ended = questions.some(({ answer }) => answer !== null) ? "answered" : "declined";
  return { kind: "questions", questions, state: result === null ? "waiting" : ended };
}

const AGENT = "invoke_subagent";
const AGENT_ID = /"conversationId":\s*"([0-9a-f-]{36})"/;

/**
 * The id of the sub-agent a call started.
 *
 * @param {string} name - The tool called.
 * @param {Outcome} outcome - What is told of the call.
 * @returns {string | undefined} The id of its conversation; undefined for any other call, and until it is told.
 */
export function agentIdOf(name: string, { ended }: Outcome): string | undefined {
  const told = ended?.content;
  return name === AGENT && typeof told === "string" ? AGENT_ID.exec(told)?.[1] : undefined;
}

/** Where a sub-agent is: it goes on after its call was answered, and is told of once it has nothing more to do. */
function agentStateOf({ outcome, result }: ToolCall): SubAgentState {
  if (outcome.agentSaid !== undefined) return "done";
  return result?.isError === true ? "failed" : "running";
}

function agentOf(call: ToolCall): ToolView {
  const { input, outcome } = call;
  const [agentType, task] = [nameOf(input.Role) ?? nameOf(input.TypeName), nameOf(input.Prompt)];
  if (agentType === undefined || task === undefined) return OTHER_VIEW;
  return {
    kind: "agent",
    agentType,
    task,
    background: true,
    agentId: null,
    state: agentStateOf(call),
    toolUses: null,
    durationMs: null,
    summary: outcome.agentSaid ?? null,
  };
}

const VIEWS: ReadonlyMap<string, (call: ToolCall) => ToolView> = new Map([
  ["run_command", commandOf],
  ["read_file", readOf],
  ["write_file", writeOf],
  ["edit_file", editOf],
  ["search_web", ({ input }) => searchView(input.query, null)],
  ["ask_question", questionsOf],
  [AGENT, agentOf],
]);

/**
 * What a call did.
 *
 * @param {ToolCall} call - The call and what is told of it so far.
 * @returns {ToolView} The view; other for a tool not listed here. It never throws.
 */
export const toolViewOf = (call: ToolCall): ToolView => VIEWS.get(call.name)?.(call) ?? OTHER_VIEW;
