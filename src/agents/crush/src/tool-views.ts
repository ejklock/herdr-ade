// What each of Crush's tools did, as the port's views. Crush tells a call with its input, then its result as the text the
// model was given, with notes of its own beside it. A tool not listed here, and one of an MCP server, is other. Names and
// texts are those of 1.2.1.
import {
  OTHER_VIEW,
  askedQuestions,
  commandView,
  contentOf,
  counted,
  firstTextOf,
  isFields,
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

/** What Crush tells of a call once it ended: `{"content","is_error","metadata","outcome"}`; empty before. */
export type Outcome = Fields;

/** A tool call: the tool's name, its input with the parts the helper left out in their places, and what is told of it. */
export type ToolCall = { name: string; input: Fields; outcome: Outcome; result: ToolResult | null };

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const metadataOf = ({ outcome }: ToolCall): Fields => fieldsOf(outcome.metadata);

/**
 * @param {Outcome} outcome - What is told of a call.
 * @returns {ToolResult | null} The text the model was given; null while the call runs or waits.
 */
export function resultOf({ content, is_error: isError }: Outcome): ToolResult | null {
  if (content === undefined) return null;
  return { body: contentOf(content, () => undefined).body, isError: isError === true, images: [] };
}

/**
 * @param {Outcome} outcome - What is told of a call.
 * @returns {string | undefined} The name of the sub-agent the call started, which its report carries too.
 */
export const startedBy = ({ name, metadata }: Outcome): string | undefined =>
  name === "agent_dispatch" ? nameOf(fieldsOf(metadata).label) : undefined;

const PRINTED_NOTHING = "no output";
/** What Crush puts below what a command printed: the folder it ended in. */
const FOLDER = /\n\n<cwd>.*<\/cwd>$/;
const EXIT_CODE = /(?:^|\n)Exit code (\d+)$/;
const ENDED_OTHERWISE = /(?:^|\n)(?:Command was aborted before completion$|Error: )/;

type Printed = { output: TextPart[]; exitCode: number | null };

/** What a command printed, a line each, without what Crush says of how it ended, and the code it ended with. */
function printedOf(body: readonly TextPart[]): Printed {
  const told = body.at(-1);
  if (told?.kind !== "text") return { output: body.flatMap(partLines), exitCode: null };
  const said = told.text.replace(FOLDER, "");
  const code = EXIT_CODE.exec(said);
  const text = code === null ? said : said.slice(0, code.index);
  const printed = text === PRINTED_NOTHING ? [] : [...body.slice(0, -1), { ...told, text }];
  const ended = ENDED_OTHERWISE.test(said) ? null : 0;
  return { output: printed.flatMap(partLines), exitCode: code === null ? ended : Number(code[1]) };
}

function commandOf(call: ToolCall): ToolView {
  const { input, outcome, result } = call;
  // What is told of a call that was stopped is meant for the model.
  if (result === null || outcome.outcome !== undefined) return commandView(input.command, [], null);
  const { output, exitCode } = printedOf(result.body);
  const isOver = metadataOf(call).background !== true && !result.isError;
  return commandView(input.command, output, isOver ? exitCode : null);
}

/** The change as Crush tells it, with its line numbers; undefined before it does. */
const toldHunks = (call: ToolCall) => unifiedHunks(nameOf(metadataOf(call).diff) ?? "");

/** An edit: one replacement, or a list of them. */
function editOf(call: ToolCall): ToolView {
  const { input } = call;
  const edits = Array.isArray(input.edits) && input.edits.length > 0 ? input.edits : [input];
  const asked = () =>
    replacementHunks(edits, ({ old_string: before = "", new_string: after = "" }) => ({ before, after }));
  return updateView(input.file_path, toldHunks(call) ?? asked());
}

/** A file written whole; before Crush says so, one that was not there. */
function writeOf(call: ToolCall): ToolView {
  const { file_path: path, content } = call.input;
  const hunks = toldHunks(call);
  return hunks === undefined || hunks[0]?.oldStart === 0 ? newFileView(path, content) : updateView(path, hunks);
}

const NUMBERED_LINE = /^\s*\d+\|/;

function viewOf({ input, result }: ToolCall): ToolView {
  const lines = linesOf(firstTextOf(result)).filter((line) => NUMBERED_LINE.test(line));
  // Crush numbers what comes after the last line break too.
  if (lines.at(-1)?.endsWith("|") === true) lines.pop();
  return readView(input.file_path, lines.length === 0 ? null : counted(lines.length, "line"));
}

/** A search, with how much it found as Crush counts it. */
const searchBy =
  (field: string, count: string, noun: string, plural?: string) =>
  (call: ToolCall): ToolView => {
    const found = metadataOf(call)[count];
    return searchView(call.input[field], isWhole(found) ? counted(found, noun, plural) : null);
  };

/** The answer to a question: the labels of what was chosen and the person's own words; null for one they skipped. */
function answerOf({ questions, answers }: Fields, index: number): string | null {
  const [asked, answer] = [fieldsOf(listOf(questions)[index]), fieldsOf(listOf(answers)[index])];
  if (typeof answer.yes === "boolean") return answer.yes ? "Yes" : "No";
  const chosen = listOf(answer.selected_ids);
  const labels = listOf(asked.choices).flatMap((choice) => {
    const { id, label } = fieldsOf(choice);
    return chosen.includes(id) ? [nameOf(label) ?? ""] : [];
  });
  return [...labels, nameOf(answer.fill_in_text) ?? ""].filter((words) => words !== "").join(", ") || null;
}

function questionsOf(call: ToolCall): ToolView {
  const { input, result } = call;
  const entries = listOf(input.questions).map((entry) => {
    const { question, label, header } = fieldsOf(entry);
    return { question, header: label ?? header };
  });
  const questions = askedQuestions(entries, (_question, index) => answerOf(metadataOf(call), index));
  if (questions.length === 0) return OTHER_VIEW;
  const ended = result?.isError === true ? "declined" : "answered";
  return { kind: "questions", questions, state: result === null ? "waiting" : ended };
}

/** A sub-agent, which works on after its call was answered: how it ended is told later. */
function agentOf({ input, result }: ToolCall): ToolView {
  const task = nameOf(input.prompt)?.trim().split("\n", 1)[0];
  if (task === undefined) return OTHER_VIEW;
  return {
    kind: "agent",
    agentType: nameOf(input.label) ?? "agent",
    task,
    background: true,
    agentId: null,
    state: result?.isError === true ? "failed" : "running",
    toolUses: null,
    durationMs: null,
    summary: null,
  };
}

const readUrl = ({ input }: ToolCall): ToolView => readView(input.url, null);

const VIEWS: ReadonlyMap<string, (call: ToolCall) => ToolView> = new Map([
  ["bash", commandOf],
  ["write", writeOf],
  ["edit", editOf],
  ["multiedit", editOf],
  ["view", viewOf],
  ["ls", ({ input }) => readView(input.path ?? ".", null)],
  ["grep", searchBy("pattern", "number_of_matches", "match", "matches")],
  ["glob", searchBy("pattern", "number_of_files", "file")],
  ["sourcegraph", searchBy("query", "number_of_matches", "match", "matches")],
  ["web_search", searchBy("query", "", "")],
  ["fetch", readUrl],
  ["web_fetch", readUrl],
  ["agentic_fetch", readUrl],
  ["question", questionsOf],
  ["agent_dispatch", agentOf],
]);

/** The input that says what a call was about, by the names Crush's tools give it. */
const SUBJECTS = ["command", "file_path", "path", "pattern", "url", "query"];

/**
 * What a call did.
 *
 * @param {ToolCall} call - The call and what is told of it so far.
 * @returns {ToolView} The view; denied for a call the person did not allow, other for a tool not listed here. It never throws.
 */
export function toolViewOf(call: ToolCall): ToolView {
  const { name, input, outcome } = call;
  if (outcome.outcome !== "denied") return VIEWS.get(name)?.(call) ?? OTHER_VIEW;
  const subject = SUBJECTS.map((field) => nameOf(input[field])).find((value) => value !== undefined);
  return { kind: "denied", tool: name, subject: subject ?? "" };
}

/** A command the person ran, with how it ended. */
export const byHandView = ({ command, output, exit_code: code }: Fields): ToolView =>
  commandView(command, contentOf(output, () => undefined).body.flatMap(partLines), isWhole(code) ? code : null);
