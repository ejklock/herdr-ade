// What each of Kimi Code's tools did, as the port's views. Kimi tells a call with its input, then its result as the text the
// model was given; what the person was asked to allow, and how a sub-agent went, have lines of their own. Names and texts are
// those of 2.11.1.
import {
  OTHER_VIEW,
  askedQuestions,
  commandView,
  contentOf,
  counted,
  firstTextOf,
  isFields,
  linesOf,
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

/** What later lines say of a call; each part is absent until a line tells it. */
export type Outcome = {
  /** Its result. */
  readonly ended?: Fields;
  /** The person did not allow it. */
  readonly refused?: true;
  /** How the sub-agent it started ended: the line that says so. */
  readonly agentEnd?: Fields;
  /** The turn ended before it did. */
  readonly stopped?: true;
};

/** A tool call: the tool's name, its input with the parts the helper left out in their places, and what is told of it. */
export type ToolCall = { name: string; input: Fields; outcome: Outcome; result: ToolResult | null };

/** What Kimi tells the model of a command that printed nothing. */
const PRINTED_NOTHING = "Command executed successfully.";
/** How the text of a command that failed ends. */
const EXIT_CODE = /^Command failed with exit code: (-?\d+)\.$/;
const NUMBERED_LINE = /^\s*\d+\t/;

/**
 * What a call came to.
 *
 * @param {Outcome} outcome - What later lines say of it.
 * @returns {ToolResult | null} The text the model was given; empty and an error for a call the turn ended before; null
 *   while it runs or waits.
 */
export function resultOf({ ended, stopped }: Outcome): ToolResult | null {
  if (ended === undefined) return stopped === true ? { body: [], isError: true, images: [] } : null;
  const { body } = contentOf(ended.output, () => undefined);
  return { body, isError: ended.isError === true, images: [] };
}

/** What a command printed, a line each, without what Kimi says of how it ended, and the code it ended with. */
function printedOf(result: ToolResult): { output: TextPart[]; exitCode: number | null } {
  const output = result.body.flatMap(partLines);
  const last = output.at(-1);
  const told = last?.kind === "text" ? last.text : "";
  const code = result.isError ? EXIT_CODE.exec(told)?.[1] : undefined;
  if (code !== undefined) return { output: output.slice(0, -1), exitCode: Number(code) };
  if (result.isError) return { output, exitCode: null };
  return { output: output.length === 1 && told === PRINTED_NOTHING ? [] : output, exitCode: 0 };
}

function commandOf({ input, result }: ToolCall): ToolView {
  const { output, exitCode } = result === null ? { output: [], exitCode: null } : printedOf(result);
  return commandView(input.command, output, input.run_in_background === true ? null : exitCode);
}

const textLines = (result: ToolResult | null): string[] =>
  result === null || result.isError ? [] : linesOf(firstTextOf(result));

function readOf({ input, result }: ToolCall): ToolView {
  const lines = textLines(result).filter((line) => NUMBERED_LINE.test(line)).length;
  return readView(input.path, lines === 0 ? null : counted(lines, "line"));
}

/** The lines a search found; Kimi's own words on them come after an empty line, or stand alone. */
function foundIn(result: ToolResult | null): number | null {
  if (result === null || result.isError) return null;
  const lines = textLines(result);
  if (lines[0]?.startsWith("No matches") === true) return 0;
  const end = lines.findIndex((line) => line === "" || line.startsWith("Results truncated"));
  return end === -1 ? lines.length : end;
}

const LINES_AROUND = ["-A", "-B", "-C"];

/** A search in the files. A result with the lines around each match, or a count for each file, is not counted again. */
function grepOf({ input, result }: ToolCall): ToolView {
  const [mode, found] = [input.output_mode ?? "files_with_matches", foundIn(result)];
  if (found === null) return searchView(input.pattern, null);
  if (mode === "files_with_matches") return searchView(input.pattern, counted(found, "file"));
  const isPlain = mode === "content" && LINES_AROUND.every((option) => input[option] === undefined);
  return searchView(input.pattern, isPlain ? counted(found, "match", "matches") : null);
}

function globOf({ input, result }: ToolCall): ToolView {
  const found = foundIn(result);
  return searchView(input.pattern, found === null ? null : counted(found, "file"));
}

const editOf = ({ input }: ToolCall): ToolView =>
  updateView(
    input.path,
    replacementHunks([input], ({ old_string: before, new_string: after }) => ({ before, after })),
  );

/** A file written whole, or text put after what a file holds. */
const writeOf = ({ input }: ToolCall): ToolView =>
  input.mode === "append"
    ? updateView(
        input.path,
        replacementHunks([input], ({ content: after }) => ({ before: "", after })),
      )
    : newFileView(input.path, input.content);

/** The answers by the text of their question; none when the person gave none. */
function answersOf(result: ToolResult | null): Fields {
  try {
    const told: unknown = JSON.parse(firstTextOf(result));
    return isFields(told) && isFields(told.answers) ? told.answers : {};
  } catch {
    return {};
  }
}

function questionsOf({ input, result }: ToolCall): ToolView {
  const answers = answersOf(result);
  const questions = askedQuestions(input.questions, (question) => nameOf(answers[question]) ?? null);
  if (questions.length === 0) return OTHER_VIEW;
  const ended = Object.keys(answers).length > 0 ? "answered" : "declined";
  return { kind: "questions", questions, state: result === null ? "waiting" : ended };
}

function planOf({ input, outcome, result }: ToolCall): ToolView {
  const ended = outcome.refused === true || result?.isError === true ? "rejected" : "approved";
  const isWaiting = result === null && outcome.refused !== true;
  return { kind: "plan", title: planTitle(input.plan), state: isWaiting ? "waiting" : ended };
}

const AGENT_DONE = "subagent.completed";

/** Where a sub-agent is; one in the background goes on after its call was answered. */
function agentStateOf({ input, outcome, result }: ToolCall): SubAgentState {
  if (outcome.agentEnd !== undefined) return outcome.agentEnd.type === AGENT_DONE ? "done" : "failed";
  if (result === null) return "running";
  if (result.isError) return "failed";
  return input.run_in_background === true ? "running" : "done";
}

function agentOf(call: ToolCall): ToolView {
  const { input, outcome } = call;
  const task = nameOf(input.description) ?? nameOf(input.prompt);
  if (task === undefined) return OTHER_VIEW;
  const background = input.run_in_background === true;
  const spent = background ? undefined : outcome.ended?.durationMs;
  return {
    kind: "agent",
    agentType: nameOf(input.subagent_type) ?? "coder",
    task,
    background,
    agentId: null,
    state: agentStateOf(call),
    toolUses: null,
    durationMs: typeof spent === "number" ? Math.round(spent) : null,
    summary: nameOf(outcome.agentEnd?.resultSummary) ?? null,
  };
}

const PLAN_TOOL = "ExitPlanMode";

const VIEWS: ReadonlyMap<string, (call: ToolCall) => ToolView> = new Map([
  ["Bash", commandOf],
  ["Read", readOf],
  ["ReadMediaFile", readOf],
  ["Write", writeOf],
  ["Edit", editOf],
  ["Grep", grepOf],
  ["Glob", globOf],
  ["WebSearch", ({ input }) => searchView(input.query, null)],
  ["FetchURL", ({ input }) => readView(input.url, null)],
  ["AskUserQuestion", questionsOf],
  [PLAN_TOOL, planOf],
  ["Agent", agentOf],
]);

/** The input that says what a call was about, by the names Kimi's tools give it. */
const SUBJECTS = ["command", "path", "pattern", "url", "query"];

/**
 * What a call did.
 *
 * @param {ToolCall} call - The call and what is told of it so far.
 * @returns {ToolView} The view; denied for a call the person did not allow, other for a tool not listed here. It never throws.
 */
export function toolViewOf(call: ToolCall): ToolView {
  const { name, input, outcome } = call;
  if (outcome.refused !== true || name === PLAN_TOOL) return VIEWS.get(name)?.(call) ?? OTHER_VIEW;
  const subject = SUBJECTS.map((key) => nameOf(input[key])).find((value) => value !== undefined);
  return { kind: "denied", tool: name, subject: subject ?? "" };
}

/** What Kimi shows of a call, by the names its tools give the same things. */
const SHOWN: ReadonlyMap<unknown, (shown: Fields) => Fields> = new Map<unknown, (shown: Fields) => Fields>([
  ["command", ({ command }) => ({ command })],
  ["file_io", ({ path, content, before, after }) => ({ path, content, old_string: before, new_string: after })],
  ["diff", ({ path, before, after }) => ({ path, old_string: before, new_string: after })],
  ["search", ({ query }) => ({ query })],
  ["url_fetch", ({ url }) => ({ url })],
  [
    "agent_call",
    ({ agent_name, prompt, background }) => ({ subagent_type: agent_name, prompt, run_in_background: background }),
  ],
  ["plan_review", ({ plan }) => ({ plan })],
]);

/**
 * The input of a call: what the model asked, or what Kimi shows of it when it asked nothing, as for a plan, or nothing told
 * it yet, as while the person is asked to allow the call.
 *
 * @param {unknown} args - What the model asked.
 * @param {unknown} display - What Kimi shows of the call.
 * @returns {Fields} The input, with no field for what is not told.
 */
export function inputOf(args: unknown, display: unknown): Fields {
  if (isFields(args) && Object.keys(args).length > 0) return args;
  const shown = isFields(display) ? (SHOWN.get(display.kind)?.(display) ?? {}) : {};
  return Object.fromEntries(Object.entries(shown).filter(([, value]) => value !== undefined));
}
