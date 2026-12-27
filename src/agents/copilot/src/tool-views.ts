// What each of Copilot CLI's tools did, as the port's views. Copilot tells a call in several lines: what the model asked, what
// the person allowed or answered, how a sub-agent went and how the call ended, where a change of files is told as a diff.
// Names and shapes are those of 1.0.129.
import {
  OTHER_VIEW,
  addValue,
  askedQuestions,
  commandView,
  counted,
  deletedFileView,
  isFields,
  isWhole,
  nameOf,
  newFileView,
  partLines,
  planTitle,
  readView,
  replacementHunks,
  searchView,
  unifiedHunks,
  updateView,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { SubAgentState, TextPart, ToolResult, ToolView } from "@herdr-ade/agent-port";

/** What later lines say of a call; each part is absent until a line tells it. */
export type Outcome = {
  /** How it ended. */
  readonly ended?: Fields;
  /** Whether the person or a rule allowed it. */
  readonly decision?: string;
  /** What the person answered in a dialog it opened. */
  readonly answer?: Fields;
  /** The sub-agent it started, and how that one ended. */
  readonly agent?: Fields;
  readonly agentEnd?: Fields & { failed: boolean };
  /** The turn was stopped before it ended. */
  readonly stopped?: boolean;
};

/** A tool call: the tool's name, its input with the parts the helper left out in their places, and what is told of it. */
export type ToolCall = { name: string; input: Fields; outcome: Outcome; result: ToolResult | null };

/** What Copilot adds, for the model, to what a command printed. */
const COMMAND_NOTE = /\n?<shellId: \S+ completed with exit code -?\d+>\s*$/;
/** How each file of a diff begins. */
const FILE_DIFF = /^(?=diff --git )/m;
const NOTHING_FOUND = /^No (?:matches|files)\b/;
const ALLOWED = "approved";
const DISMISSED: ReadonlySet<unknown> = new Set(["cancel", "decline"]);

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The code a command ended with; null while it goes on in the background, and for any other tool. */
function exitCodeOf({ shellExecution }: Fields): number | null {
  const { exitCode } = fieldsOf(shellExecution);
  return typeof exitCode === "number" ? exitCode : null;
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
  addValue(body, fieldsOf(ended.result).content ?? fieldsOf(ended.error).message);
  return { body, isError: ended.success !== true || (exitCodeOf(ended) ?? 0) !== 0, images: [] };
}

/** The lines of what a call was answered. */
const answeredLines = (result: ToolResult | null): TextPart[] => result?.body.flatMap(partLines) ?? [];

function commandOf({ input, outcome, result }: ToolCall): ToolView {
  const printed = (result?.body ?? []).map((part) =>
    part.kind === "text" ? { ...part, text: part.text.replace(COMMAND_NOTE, "") } : part,
  );
  return commandView(input.command, printed.flatMap(partLines), exitCodeOf(outcome.ended ?? {}));
}

/** What a change of one file is told as: its hunks, and the file's own text for one that is new or gone. */
function changeOf(edit: unknown, diff: string): ToolView {
  const { path, kind } = fieldsOf(edit);
  const hunks = unifiedHunks(diff);
  const whole = hunks
    ?.flatMap(({ lines }) => lines.map(({ text }) => (text.kind === "text" ? text.text : "")))
    .join("\n");
  if (kind === "create") return newFileView(path, whole ?? "");
  return kind === "delete" && nameOf(path) !== undefined
    ? deletedFileView(String(path), whole)
    : updateView(path, hunks);
}

/**
 * What a call changed in each file, from the diff Copilot shows of it.
 *
 * @param {Fields} ended - The end of the call.
 * @returns {ToolView[]} One view per file, in the order they were changed; none when the end names no file, or its diff is
 *   not there whole.
 */
export function changesIn(ended: Fields): ToolView[] {
  const { detailedContent } = fieldsOf(ended.result);
  const edits = listOf(ended.fileEdits);
  if (typeof detailedContent !== "string") return [];
  const diffs = detailedContent.split(FILE_DIFF).filter((part) => part.startsWith("diff --git "));
  return diffs.length === edits.length ? edits.map((edit, index) => changeOf(edit, diffs[index] ?? "")) : [];
}

const changed = ({ outcome }: ToolCall): ToolView | undefined => outcome.ended && changesIn(outcome.ended)[0];

const asReplaced = ({ input }: ToolCall): ToolView =>
  updateView(
    input.path,
    replacementHunks([input], ({ old_str, new_str }) => ({ before: old_str, after: new_str })),
  );

function readOf({ input, result }: ToolCall): ToolView {
  const shown = result === null || result.isError ? null : counted(answeredLines(result).length, "line");
  return readView(input.path, shown);
}

/** A search, with how many files it named, or how many lines when it was asked for those. */
function searchOf({ input, result }: ToolCall): ToolView {
  if (result === null || result.isError) return searchView(input.pattern, null);
  const lines = answeredLines(result);
  const [first] = lines;
  const found = first?.kind === "text" && NOTHING_FOUND.test(first.text) ? 0 : lines.length;
  const tellsFiles = input.output_mode === undefined || input.output_mode === "files_with_matches";
  return searchView(input.pattern, counted(found, tellsFiles ? "file" : "line"));
}

/** An answer of the form as a person reads it; null for a field left out. */
function answerWords(value: unknown): string | null {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.length === 0 ? null : value.join(", ");
  return typeof value === "number" ? String(value) : (nameOf(value) ?? null);
}

/** The fields of the form the agent showed, each as a question; the message above the form is told with the first. */
function questionsOf({ input, outcome, result }: ToolCall): ToolView {
  const asked = Object.entries(fieldsOf(fieldsOf(input.requestedSchema).properties));
  const message = nameOf(input.message);
  const written = asked.map(([key, field], index) => {
    const { title, description } = fieldsOf(field);
    const own = asked.length === 1 && message !== undefined ? undefined : (nameOf(description) ?? nameOf(title) ?? key);
    const question = [index === 0 ? message : undefined, own].filter((text) => text !== undefined).join("\n");
    return { header: nameOf(title) ?? key, question };
  });
  const { content, action } = outcome.answer ?? {};
  const isAnswered = outcome.answer !== undefined && !DISMISSED.has(action);
  const answers = isAnswered ? fieldsOf(content) : {};
  const questions = askedQuestions(written, (_question, index) => answerWords(answers[asked[index]?.[0] ?? ""]));
  if (questions.length === 0) return OTHER_VIEW;
  const state = isAnswered ? "answered" : "declined";
  return { kind: "questions", questions, state: result === null ? "waiting" : state };
}

function planOf({ input, outcome, result }: ToolCall): ToolView {
  const ended = outcome.answer?.approved === true ? "approved" : "rejected";
  return { kind: "plan", title: planTitle(input.summary), state: result === null ? "waiting" : ended };
}

/** Where a sub-agent is; one in the background goes on after its call was answered. */
function agentStateOf({ agentEnd, stopped }: Outcome, result: ToolResult | null, background: boolean): SubAgentState {
  if (agentEnd !== undefined) return agentEnd.failed ? "failed" : "done";
  if (stopped === true || result?.isError === true) return "failed";
  return result === null || background ? "running" : "done";
}

function agentOf({ input, outcome, result }: ToolCall): ToolView {
  const [agentType, task] = [nameOf(input.agent_type), nameOf(input.prompt) ?? nameOf(input.description)];
  if (agentType === undefined || task === undefined) return OTHER_VIEW;
  const background = input.mode === "background" || outcome.agent?.executionMode === "background";
  const { totalToolCalls, durationMs }: Fields = outcome.agentEnd ?? {};
  const said = background ? undefined : result?.body[0];
  return {
    kind: "agent",
    agentType,
    task,
    background,
    agentId: null,
    state: agentStateOf(outcome, result, background),
    toolUses: isWhole(totalToolCalls) ? totalToolCalls : null,
    durationMs: isWhole(durationMs) ? durationMs : null,
    summary: said?.kind === "text" ? said.text : null,
  };
}

const VIEWS: ReadonlyMap<string, (call: ToolCall) => ToolView> = new Map([
  ["bash", commandOf],
  ["powershell", commandOf],
  // What the person ran with `!`.
  ["local_shell", commandOf],
  ["view", readOf],
  ["create", (call) => changed(call) ?? newFileView(call.input.path, call.input.file_text)],
  ["edit", (call) => changed(call) ?? asReplaced(call)],
  ["apply_patch", (call) => changed(call) ?? OTHER_VIEW],
  ["grep", searchOf],
  ["rg", searchOf],
  ["glob", searchOf],
  ["web_search", ({ input }) => searchView(input.query, null)],
  ["ask_user", questionsOf],
  ["exit_plan_mode", planOf],
  ["task", agentOf],
]);

/** The input that says what a call was about, by the names Copilot's tools give it. */
const SUBJECTS = ["command", "path", "pattern", "url", "query"];

/** Whether the person, or a rule, did not allow a call; one allowed again after that ended well. */
const wasDenied = ({ decision, ended }: Outcome): boolean =>
  decision !== undefined && !decision.startsWith(ALLOWED) && ended?.success !== true;

/**
 * What a call did.
 *
 * @param {ToolCall} call - The call and what is told of it so far.
 * @returns {ToolView} The view; denied for a call that was not allowed, other for a tool not listed here. It never throws.
 */
export function toolViewOf(call: ToolCall): ToolView {
  if (!wasDenied(call.outcome)) return VIEWS.get(call.name)?.(call) ?? OTHER_VIEW;
  const subject = SUBJECTS.map((name) => nameOf(call.input[name])).find((value) => value !== undefined);
  return { kind: "denied", tool: call.name, subject: subject ?? "" };
}
