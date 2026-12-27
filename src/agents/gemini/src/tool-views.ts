// What each of Gemini CLI's tools did, as the port's views. A call is read from what the model asked and, once it ended,
// from the answer the model was given and from what Gemini showed the person of it (`resultDisplay`: a diff, a summary or a
// text). Names and shapes are those of 0.74.1 (`core/src/tools`).
import {
  OTHER_VIEW,
  addValue,
  askedQuestions,
  commandView,
  isFields,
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
import type { SubAgentState, TextPart, ToolResult, ToolView } from "@herdr-ade/agent-port";

/** How a call ended; undefined while it runs or waits for the person. */
export type Ended = "success" | "error" | "cancelled";

/** A tool call: `shown` is what Gemini showed the person of its result. */
export type ToolCall = {
  name: string;
  input: Fields;
  ended: Ended | undefined;
  result: ToolResult | null;
  shown: unknown;
};

const ENDINGS: ReadonlySet<unknown> = new Set<Ended>(["success", "error", "cancelled"]);

const isEnding = (status: unknown): status is Ended => ENDINGS.has(status);

/** How Gemini puts what came from outside in front of the model. */
const UNTRUSTED = /^<untrusted_context[^>\n]*>\n([\s\S]*)\n<\/untrusted_context>\s*$/;
/** What a command printed, between Gemini's notes on it; a code of 0 is not noted. */
const COMMAND_OUTPUT =
  /^Output: ([\s\S]*?)(?:\nError: [^\n]*)?(?:\nExit Code: (-?\d+))?(\nSignal: [^\n]*)?(?:\nBackground PIDs: [^\n]*)?(?:\nProcess Group PGID: \d+)?$/;
const PRINTED_NOTHING = "(empty)";
/** How the answer to a call the person did not allow ends. */
const DENIED = /\bUser denied execution\b/;

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The answer the model was given for a call: its text and whether it is an error. */
function answerOf(result: unknown): { value: unknown; isError: boolean } {
  const [first] = listOf(result).flatMap((part) => (isFields(part) ? [fieldsOf(part.functionResponse)] : []));
  const { output, error } = fieldsOf(first?.response);
  return error === undefined ? { value: output, isError: false } : { value: error, isError: true };
}

/** What a command printed and its code, when all of it stands in the answer. */
function printedIn(body: readonly TextPart[]): { printed: string; exitCode: number | null } | undefined {
  const [only] = body;
  if (body.length !== 1 || only?.kind !== "text") return undefined;
  const told = COMMAND_OUTPUT.exec(only.text);
  if (told === null) return undefined;
  const [, printed = "", code, signal] = told;
  const ended = signal === undefined ? 0 : null;
  return { printed: printed === PRINTED_NOTHING ? "" : printed, exitCode: code === undefined ? ended : Number(code) };
}

/**
 * How a call ended and what it was answered.
 *
 * @param {Fields} call - The call as its message holds it.
 * @returns {Pick<ToolCall, "ended" | "result">} The result with the text the model was given, without the marks Gemini puts
 *   around what came from outside; null, and no end, while the call runs.
 */
export function endOf({ status, result }: Fields): Pick<ToolCall, "ended" | "result"> {
  if (!isEnding(status)) return { ended: undefined, result: null };
  const { value, isError } = answerOf(result);
  const body: TextPart[] = [];
  addValue(body, typeof value === "string" ? (UNTRUSTED.exec(value)?.[1] ?? value) : value);
  return { ended: status, result: { body, isError: isError || status !== "success", images: [] } };
}

function commandOf({ input, result }: ToolCall): ToolView {
  if (result === null) return commandView(input.command, [], null);
  const told = printedIn(result.body);
  if (told === undefined) return commandView(input.command, result.body.flatMap(partLines), null);
  return commandView(input.command, partLines({ kind: "text", text: told.printed }), told.exitCode);
}

/** What Gemini says in a few words of what a call found. */
const summaryOf = ({ shown }: ToolCall): string | null =>
  nameOf(shown)?.split("\n", 1)[0] ?? nameOf(fieldsOf(shown).summary) ?? null;

/** The change Gemini showed the person, which holds the lines around it. */
const shownHunks = ({ shown }: ToolCall) => {
  const { fileDiff } = fieldsOf(shown);
  return typeof fileDiff === "string" ? unifiedHunks(fileDiff) : undefined;
};

/** A file written: a change when it was there before, which only its end tells. */
function writeOf(call: ToolCall): ToolView {
  const { input, shown } = call;
  const wasThere = nameOf(fieldsOf(shown).originalContent) !== undefined;
  return wasThere ? updateView(input.file_path, shownHunks(call)) : newFileView(input.file_path, input.content);
}

const replaceOf = (call: ToolCall): ToolView =>
  updateView(
    call.input.file_path,
    shownHunks(call) ??
      replacementHunks([call.input], ({ old_string, new_string }) => ({ before: old_string, after: new_string })),
  );

/** The answers by the place of their question, which the model is given as JSON; undefined when the person gave none. */
function answersOf(result: ToolResult | null): Fields | undefined {
  const first = result?.body[0];
  if (first?.kind !== "text") return undefined;
  try {
    const told: unknown = JSON.parse(first.text);
    return isFields(told) && isFields(told.answers) ? told.answers : undefined;
  } catch {
    return undefined;
  }
}

function questionsOf({ input, result }: ToolCall): ToolView {
  const answers = answersOf(result);
  const questions = askedQuestions(input.questions, (_question, index) => nameOf(answers?.[String(index)]) ?? null);
  if (questions.length === 0) return OTHER_VIEW;
  const ended = answers === undefined ? "declined" : "answered";
  return { kind: "questions", questions, state: result === null ? "waiting" : ended };
}

function agentStateOf(ended: Ended | undefined): SubAgentState {
  if (ended === undefined) return "running";
  return ended === "success" ? "done" : "failed";
}

function agentOf({ input, ended, result }: ToolCall): ToolView {
  const [agentType, task] = [nameOf(input.agent_name), nameOf(input.prompt)];
  if (agentType === undefined || task === undefined) return OTHER_VIEW;
  const said = result?.body[0];
  return {
    kind: "agent",
    agentType,
    task,
    background: false,
    agentId: null,
    state: agentStateOf(ended),
    toolUses: null,
    durationMs: null,
    summary: said?.kind === "text" ? said.text : null,
  };
}

const manyOf = (call: ToolCall): ToolView =>
  readView(
    listOf(call.input.include)
      .filter((path) => typeof path === "string")
      .join(", "),
    summaryOf(call),
  );

const VIEWS: ReadonlyMap<string, (call: ToolCall) => ToolView> = new Map([
  ["run_shell_command", commandOf],
  ["read_file", (call) => readView(call.input.file_path, summaryOf(call))],
  ["read_many_files", manyOf],
  ["list_directory", (call) => readView(call.input.dir_path, summaryOf(call))],
  ["write_file", writeOf],
  ["replace", replaceOf],
  ["grep_search", (call) => searchView(call.input.pattern, summaryOf(call))],
  ["glob", (call) => searchView(call.input.pattern, summaryOf(call))],
  ["google_web_search", (call) => searchView(call.input.query, null)],
  ["ask_user", questionsOf],
  ["invoke_agent", agentOf],
]);

/** The input that says what a call was about, by the names Gemini's tools give it. */
const SUBJECTS = ["command", "file_path", "dir_path", "pattern", "query", "prompt"];

/** Whether the person did not allow a call. */
const wasDenied = ({ ended, result }: ToolCall): boolean =>
  ended === "cancelled" && result?.body.some((part) => part.kind === "text" && DENIED.test(part.text)) === true;

/**
 * What a call did.
 *
 * @param {ToolCall} call - The tool's name, its input with the parts the helper left out in their places, and how it ended.
 * @returns {ToolView} The view; denied for a call the person did not allow, other for a tool not listed here. It never throws.
 */
export function toolViewOf(call: ToolCall): ToolView {
  if (!wasDenied(call)) return VIEWS.get(call.name)?.(call) ?? OTHER_VIEW;
  const subject = SUBJECTS.map((name) => nameOf(call.input[name])).find((value) => value !== undefined);
  return { kind: "denied", tool: call.name, subject: subject ?? "" };
}
