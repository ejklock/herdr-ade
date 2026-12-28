// What each of Command Code's tools did, as the port's views: its input, and what `results.ts` reads in the text it answered
// with. A tool not listed here, and one of an MCP server, is other. Names and fields are those of 1.100.3.
import {
  OTHER_VIEW,
  askedQuestions,
  commandView,
  counted,
  isName,
  nameOf,
  newFileView,
  partLines,
  planTitle,
  readView,
  replacementHunks,
  searchView,
  updateView,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { SubAgentState, TextPart, ToolResult, ToolView } from "@herdr-ade/agent-port";
import { answerTo, exitCodeOf, isCutShort, isRefused, isStopped, leftAtWork, reportOf, toldBy } from "./results.ts";

/** A tool call: the tool's name, its input with the parts the helper left out in their places, and its result. */
export type ToolCall = { name: string; input: Fields; result: ToolResult | null };

const PRINTED_NOTHING = "(no output)";

/** What a command printed, a line each, without what Command Code says of how it ended. */
function printedOf(result: ToolResult, text: string): readonly TextPart[] {
  if (text === PRINTED_NOTHING) return [];
  const lines = result.body.flatMap(partLines);
  if (exitCodeOf(text) !== undefined) return lines.slice(1);
  return isStopped(text) ? lines.slice(0, -1) : lines;
}

function commandOf({ input, result }: ToolCall): ToolView {
  if (result === null) return commandView(input.command, [], null);
  const text = toldBy(result);
  const isOver = input.run_in_background !== true && !isCutShort(text);
  return commandView(input.command, [...printedOf(result, text)], isOver ? (exitCodeOf(text) ?? 0) : null);
}

const READ_LINES = /^Read \d+\/\d+ files?, (\d+) lines?\b/;

function readOf({ input, result }: ToolCall): ToolView {
  const several = Array.isArray(input.paths) ? input.paths.filter(isName).join(", ") : undefined;
  const lines = READ_LINES.exec(toldBy(result))?.[1];
  return readView(input.file_path ?? several, lines === undefined ? null : counted(Number(lines), "line"));
}

const FOUND = /^Found (\d+) (file|item)s?\b/;
const FOUND_NOTHING = /^No (file|match)(?:e?s) found/;

/** How much a search found, as the first line of what it answered says; null for lines it does not count. */
function foundIn(result: ToolResult | null): string | null {
  const text = toldBy(result);
  const [, amount, noun] = FOUND.exec(text) ?? [];
  if (noun !== undefined) return counted(Number(amount), noun);
  const none = FOUND_NOTHING.exec(text)?.[1];
  return none === undefined ? null : `0 ${none === "file" ? "files" : "matches"}`;
}

const searchOf = ({ input, result }: ToolCall): ToolView => searchView(input.pattern, foundIn(result));

const editOf = ({ input }: ToolCall): ToolView =>
  input.old_string === ""
    ? newFileView(input.file_path, input.new_string)
    : updateView(
        input.file_path,
        replacementHunks([input], ({ old_string: before, new_string: after }) => ({ before, after })),
      );

const writeOf = ({ input, result }: ToolCall): ToolView =>
  newFileView(input.file_path, input.content, toldBy(result).startsWith("The file ") ? "update" : "create");

function questionsOf({ input, result }: ToolCall): ToolView {
  const text = toldBy(result);
  const questions = askedQuestions(input.questions, (question) => answerTo(question, text));
  if (questions.length === 0) return OTHER_VIEW;
  const ended = questions.some(({ answer }) => answer !== null) ? "answered" : "declined";
  return { kind: "questions", questions, state: result === null ? "waiting" : ended };
}

const APPROVED = /^(?:Plan approved|User has approved)/;
/** The heading the plan comes after once it was approved: the call holds none when it was written to a file. */
const APPROVED_PLAN = /\n## Approved Plan[^\n]*:\n/;

function planOf({ input, result }: ToolCall): ToolView {
  const text = toldBy(result);
  const heading = APPROVED_PLAN.exec(text);
  const plan = nameOf(input.plan) ?? (heading === null ? "" : text.slice(heading.index + heading[0].length));
  const ended = APPROVED.test(text) ? "approved" : "rejected";
  return { kind: "plan", title: planTitle(plan), state: result === null ? "waiting" : ended };
}

function agentStateOf(result: ToolResult | null, isOut: boolean): SubAgentState {
  if (result === null || isOut) return "running";
  return result.isError ? "failed" : "done";
}

function agentOf({ input, result }: ToolCall): ToolView {
  const task = nameOf(input.description) ?? nameOf(input.prompt);
  if (task === undefined) return OTHER_VIEW;
  const text = toldBy(result);
  const isOut = leftAtWork(text) !== undefined;
  const report = result === null || isOut ? { summary: null, toolUses: null, durationMs: null } : reportOf(text);
  return {
    kind: "agent",
    agentType: nameOf(input.subagent_type) ?? "agent",
    task,
    background: isOut || input.run_in_background === true,
    agentId: null,
    state: agentStateOf(result, isOut),
    ...report,
  };
}

const VIEWS: ReadonlyMap<string, (call: ToolCall) => ToolView> = new Map([
  ["shell_command", commandOf],
  ["read_file", readOf],
  ["read_directory", ({ input, result }) => readView(input.path, foundIn(result))],
  ["write_file", writeOf],
  ["edit_file", editOf],
  ["grep", searchOf],
  ["glob", searchOf],
  ["web_search", ({ input }) => searchView(input.query, null)],
  ["web_fetch", ({ input }) => readView(input.url, null)],
  ["ask_user_question", questionsOf],
  ["exit_plan_mode", planOf],
  ["plan_review", planOf],
  ["agent", agentOf],
]);

/** The input that says what a call was about, by the names Command Code's tools give it. */
const SUBJECTS = ["command", "file_path", "path", "pattern", "url", "query"];

/**
 * What a call did.
 *
 * @param {ToolCall} call - The call and its result.
 * @returns {ToolView} The view; denied for a call the person did not allow, other for a tool not listed here. It never throws.
 */
export function toolViewOf(call: ToolCall): ToolView {
  const { name, input, result } = call;
  if (!isRefused(toldBy(result))) return VIEWS.get(name)?.(call) ?? OTHER_VIEW;
  const subject = SUBJECTS.map((key) => nameOf(input[key])).find((value) => value !== undefined);
  return { kind: "denied", tool: name, subject: subject ?? "" };
}
