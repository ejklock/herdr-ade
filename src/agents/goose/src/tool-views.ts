// What each of goose's tools did, as the port's views: those of its `developer` extension, which is on unless the person turns
// it off, and `delegate`. A tool of another extension, and one of an MCP server, is other. Names and texts are those of
// 1.64.0.
import {
  OTHER_VIEW,
  addValue,
  commandView,
  contentOf,
  firstTextOf,
  isFields,
  isWhole,
  nameOf,
  newFileView,
  partLines,
  readView,
  replacementHunks,
  updateView,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { SubAgentState, TextPart, ToolResult, ToolView } from "@herdr-ade/agent-port";

/** What goose tells of a call once it ended: `{"status","value"}` or `{"status","error"}`; empty before. */
export type Outcome = Fields;

/** A tool call: the tool's name, its input with the parts the helper left out in their places, and what is told of it. */
export type ToolCall = { name: string; input: Fields; outcome: Outcome; result: ToolResult | null };

/** What goose gives the model in place of a result. */
const DECLINED = "The user has declined to run this tool.";
const STOPPED = "Tool call was interrupted before completing";

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});

/**
 * @param {Outcome} outcome - What is told of a call.
 * @returns {ToolResult | null} The text the model was given; null while the call runs or waits.
 */
export function resultOf({ status, value, error }: Outcome): ToolResult | null {
  if (status === undefined) return null;
  const { content, isError } = fieldsOf(value);
  const { body } = contentOf(status === "success" ? content : error, () => undefined);
  return { body, isError: status !== "success" || isError === true, images: [] };
}

/**
 * @param {Outcome} outcome - What is told of a call.
 * @returns {boolean} Whether the person stopped goose before the call ended.
 */
export const wasStopped = (outcome: Outcome): boolean => firstTextOf(resultOf(outcome)) === STOPPED;

/**
 * @param {Outcome} outcome - What is told of a call.
 * @returns {string | undefined} The id of the sub-agent the call started, which is that of its own session.
 */
export const startedBy = (outcome: Outcome): string | undefined =>
  nameOf(fieldsOf(fieldsOf(outcome.value)._meta).subagent_session_id);

function commandOf({ input, outcome, result }: ToolCall): ToolView {
  const { stdout, stderr, exit_code: code } = fieldsOf(fieldsOf(outcome.value).structuredContent);
  // goose gives the model both in one text, with how the command ended below them.
  const printed = [stdout, stderr].flatMap((text): TextPart[] => {
    const part: TextPart[] = [];
    addValue(part, text);
    return part;
  });
  const output = isWhole(code) ? printed : (result?.body ?? []);
  return commandView(input.command, output.flatMap(partLines), isWhole(code) ? code : null);
}

const editOf = ({ input }: ToolCall): ToolView =>
  updateView(
    input.path,
    replacementHunks([input], ({ before, after }) => ({ before, after })),
  );

/** A file written whole; before goose says so, one that was not there. */
const writeOf = ({ input, result }: ToolCall): ToolView =>
  newFileView(
    input.path,
    input.content,
    result === null || firstTextOf(result).startsWith("Created ") ? "create" : "update",
  );

const agentState = (result: ToolResult | null): SubAgentState => (result?.isError === true ? "failed" : "running");

/** A sub-agent, which works on after its call was answered: how it ended is told later. */
function agentOf({ input, outcome, result }: ToolCall): ToolView {
  const task = nameOf(input.instructions)?.trim().split("\n", 1)[0] ?? nameOf(input.source);
  if (task === undefined) return OTHER_VIEW;
  return {
    kind: "agent",
    agentType: nameOf(input.source) ?? "general",
    task,
    background: false,
    agentId: startedBy(outcome) ?? null,
    state: agentState(result),
    toolUses: null,
    durationMs: null,
    summary: null,
  };
}

const VIEWS: ReadonlyMap<string, (call: ToolCall) => ToolView> = new Map([
  ["shell", commandOf],
  ["write", writeOf],
  ["edit", editOf],
  ["tree", ({ input }) => readView(input.path, null)],
  ["analyze", ({ input }) => readView(input.path, null)],
  ["read_image", ({ input }) => readView(input.source, null)],
  ["delegate", agentOf],
]);

/** The input that says what a call was about, by the names goose's tools give it. */
const SUBJECTS = ["command", "path", "source", "instructions"];

/**
 * What a call did.
 *
 * @param {ToolCall} call - The call and what is told of it so far.
 * @returns {ToolView} The view; denied for a call the person did not allow, other for a tool not listed here. It never throws.
 */
export function toolViewOf(call: ToolCall): ToolView {
  const { name, input, result } = call;
  if (!firstTextOf(result).startsWith(DECLINED)) return VIEWS.get(name)?.(call) ?? OTHER_VIEW;
  const subject = SUBJECTS.map((field) => nameOf(input[field])).find((value) => value !== undefined);
  return { kind: "denied", tool: name, subject: subject ?? "" };
}
