// The questions Pi asks through the extension `@juicesharp/rpiv-ask-user-question`, read off its screen, and the keys that
// answer them. The open call in the transcript holds every word of the questions, whole; the screen tells which one is
// shown and what the person did to it. So the dialog is read by matching it with the call, word by word and with the
// spaces left out, which a narrow terminal's wrapping does not change. A dialog that holds anything else (its notes
// open, rows cut by a small terminal, a preview beside the options, another language) matches no question and is left
// to the terminal.
import type {
  AgentRequest,
  KeyStep,
  RequestAnswer,
  RequestOption,
  RequestTab,
  ToolCallItem,
  Turn,
} from "@herdr-ade/agent-port";

const ASK_TOOL = "ask_user_question";
/** The rule over and under the dialog's body. */
const RULE = /^─{20,}$/;
/** The start of the dialog's hint line, whose end a narrow terminal cuts. */
const HINTS = /^\s*Enter to select · ↑\/↓ to navigate/;
/** What is left of the dialog while it is folded. */
const FOLDED = /to expand · Esc to cancel$/;
/** The line of tabs over a set of questions, and the box each question has on it: filled once answered. */
const TABS = /^\s*←/;
const TAB_BOX = /[■□]/g;
/** The start of a row, its spaces left out: the arrow, the number and the tick box of a question of several options. */
const ROW = /^(❯?)(\d+)\.(\[✔?\])?/;
const TICKED = "[✔]";
const CHOSEN = "✔";
const OWN_ROW = "Typesomething.";
/** The end of a question of several options: its own words, then the row that confirms the ticks. */
const CONFIRM_ROW = /^(.*?)❯?(?:Next|Submit)$/;
const REVIEW = "Reviewyouranswers";
/** The arrow drawn over a row of a dialog that a small terminal cuts. */
const CUT = /^\s*[↑↓↕]$/;
const REVIEW_LABEL = /^\s*● (.*)$/;
const REVIEW_OPTIONS = ["Submit answers", "Cancel"];

type AskedOption = { label: string; description: string | undefined };
/** A question of the call; `previews` when an option carries one, which the card has no place for. */
type AskedQuestion = {
  text: string;
  header: string;
  multiple: boolean;
  options: readonly AskedOption[];
  previews: boolean;
};
/** The open call: its id, which tells it from another that asks the same, and its questions. */
type Asked = { callId: string; questions: readonly AskedQuestion[] };
/** The dialog as drawn, its empty lines left out: what is between its rules, and between the lower one and its hints. */
type Dialog = { body: readonly string[]; foot: readonly string[] };

const squeezed = (text: string): string => text.replace(/\s+/g, "");

/** What follows the part in the text; undefined when the text does not start with it. */
const after = (text: string, part: string): string | undefined =>
  text.startsWith(part) ? text.slice(part.length) : undefined;

/**
 * A line that starts at the left of its own words: the extension indents what a row goes on with by the row's number, and
 * draws what is not a row (a preview, a note, an arrow over cut rows) further to the left.
 */
const ROW_GOES_ON = /^ {5}/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function askedOption(value: unknown): AskedOption | undefined {
  if (!isRecord(value) || typeof value["label"] !== "string") return undefined;
  const description = value["description"];
  return {
    label: value["label"],
    description: typeof description === "string" && description !== "" ? description : undefined,
  };
}

function askedQuestion(value: unknown, index: number): AskedQuestion | undefined {
  if (!isRecord(value) || typeof value["question"] !== "string" || !Array.isArray(value["options"])) return undefined;
  const options = value["options"].map(askedOption).filter((option) => option !== undefined);
  if (options.length === 0 || options.length !== value["options"].length) return undefined;
  const header = value["header"];
  return {
    text: value["question"],
    header: typeof header === "string" && header !== "" ? header : `Q${index + 1}`,
    multiple: value["multiSelect"] === true,
    options,
    previews: value["options"].some((option) => isRecord(option) && Boolean(option["preview"])),
  };
}

/** The questions of a call of the tool; undefined when its arguments are not the tool's. */
function askedBy(call: ToolCallItem): Asked | undefined {
  const given = call.input["questions"];
  if (!Array.isArray(given)) return undefined;
  const questions = given.map(askedQuestion).filter((question) => question !== undefined);
  return questions.length > 0 && questions.length === given.length ? { callId: call.callId, questions } : undefined;
}

/** The open calls of the question tool in the newest turn, the newest first: Pi runs the calls of one message at once. */
const openCalls = (turns: readonly Turn[]): Asked[] =>
  (turns.at(-1)?.items ?? [])
    .filter((item) => item.kind === "tool-call" && item.name === ASK_TOOL && item.result === null)
    .map((item) => askedBy(item as ToolCallItem))
    .filter((asked) => asked !== undefined)
    .reverse();

/** The index of the last line before the end that matches; -1 when none does. */
function lastLine(lines: readonly string[], pattern: RegExp, end: number): number {
  let index = end - 1;
  while (index >= 0 && !pattern.test(lines[index] ?? "")) index -= 1;
  return index;
}

/** The dialog on the screen; undefined when none is open. */
function dialogOn(screen: string): Dialog | undefined {
  const lines = screen.split("\n").map((line) => line.trimEnd());
  const hints = lastLine(lines, HINTS, lines.length);
  if (lines.slice(hints + 1).some((line) => RULE.test(line) || FOLDED.test(line))) return undefined;
  const bottom = lastLine(lines, RULE, hints);
  const top = lastLine(lines, RULE, bottom);
  if (top < 0) return undefined;
  const between = (start: number, end: number): string[] =>
    lines.slice(start + 1, end).filter((line) => line.trim() !== "");
  return { body: between(top, bottom), foot: between(bottom, hints) };
}

/** The questions' names and which are answered; undefined when the line of tabs does not hold each of them. */
function tabsOf(questions: readonly AskedQuestion[], line: string | undefined): RequestTab[] | undefined {
  if (questions.length === 1) return [{ label: questions[0]?.header ?? "", answered: false }];
  if (line === undefined || !TABS.test(line)) return undefined;
  const boxes = line.match(TAB_BOX) ?? [];
  if (boxes.length !== questions.length) return undefined;
  return questions.map((question, index) => ({ label: question.header, answered: boxes[index] === "■" }));
}

/** A row's arrow and tick, and the text after them. */
type RowStart = { highlighted: boolean; ticked: boolean; rest: string };

/** The start of the row of that number, with a tick box only on a question of several options; undefined when it is not there. */
function rowStart(text: string, number: number, multiple: boolean): RowStart | undefined {
  const match = ROW.exec(text);
  if (match === null || Number(match[2]) !== number || (match[3] !== undefined) !== multiple) return undefined;
  return { highlighted: match[1] !== "", ticked: match[3] === TICKED, rest: text.slice(match[0].length) };
}

/** What follows an option's label, which a question of several options cuts at the terminal's width. */
function afterLabel(text: string, label: string, multiple: boolean): string | undefined {
  const whole = after(text, label);
  if (whole !== undefined || !multiple) return whole;
  const end = text.indexOf("…");
  return end >= 0 && label.startsWith(text.slice(0, end)) ? text.slice(end + 1) : undefined;
}

type ReadOption = { option: RequestOption; highlighted: boolean; rest: string };

/** The option of that number at the start of the text; undefined when the text starts with another. */
function optionAt(text: string, number: number, asked: AskedOption, multiple: boolean): ReadOption | undefined {
  const row = rowStart(text, number, multiple);
  const labelled = row === undefined ? undefined : afterLabel(row.rest, squeezed(asked.label), multiple);
  if (row === undefined || labelled === undefined) return undefined;
  const description = squeezed(asked.description ?? "");
  const checked = multiple ? undefined : after(labelled, CHOSEN + description);
  const rest = checked ?? after(labelled, description);
  if (rest === undefined) return undefined;
  const option = { ...asked, ticked: multiple ? row.ticked : undefined, chosen: checked !== undefined };
  return { option, highlighted: row.highlighted, rest };
}

/**
 * Whether the arrow is on the row for own words, which ends the options; undefined when that row is not there. On a
 * question of several options it is not read either once it holds words: confirming the ticks sends them too, and the
 * card shows none.
 */
function ownRowOpen(text: string, number: number, multiple: boolean): boolean | undefined {
  const row = rowStart(text, number, multiple);
  if (row === undefined) return undefined;
  if (!multiple) return row.highlighted;
  const words = CONFIRM_ROW.exec(row.rest)?.[1];
  return words === (row.highlighted ? "" : OWN_ROW) ? row.highlighted : undefined;
}

/** What the screen adds to a question: its options as they stand, the one the arrow is on and whether own words are open. */
type Drawn = { options: RequestOption[]; cursor: number | undefined; ownOpen: boolean };

/** The question as the text draws it; undefined when the text draws another. */
function drawnQuestion(text: string, question: AskedQuestion): Drawn | undefined {
  let rest = after(text, squeezed(question.text));
  let cursor: number | undefined;
  const options: RequestOption[] = [];
  for (const [index, asked] of question.options.entries()) {
    const read = rest === undefined ? undefined : optionAt(rest, index + 1, asked, question.multiple);
    if (read === undefined) return undefined;
    if (read.highlighted) cursor = index;
    options.push(read.option);
    rest = read.rest;
  }
  const ownOpen = rest === undefined ? undefined : ownRowOpen(rest, options.length + 1, question.multiple);
  return ownOpen === undefined ? undefined : { options, cursor, ownOpen };
}

/**
 * Whether the row for own words is the last thing the body of a question of one option draws. The words matched before say
 * nothing of what comes after them, which would be taken for the person's.
 */
function endsInOwnRow(body: readonly string[], number: number): boolean {
  const last = body.filter((line) => !ROW_GOES_ON.test(line)).at(-1) ?? "";
  return rowStart(squeezed(last), number, false) !== undefined;
}

/** The body's text under its line of tabs, or under the name of a question asked alone. */
function textUnder({ questions }: Asked, body: readonly string[]): string {
  const text = squeezed(body.slice(questions.length > 1 ? 1 : 0).join(""));
  return questions.length > 1 ? text : (after(text, squeezed(questions[0]?.header ?? "")) ?? text);
}

const identity = (parts: readonly unknown[]): string => JSON.stringify(parts);

function questionOn(asked: Asked, tabs: readonly RequestTab[], body: readonly string[]): AgentRequest | undefined {
  const text = textUnder(asked, body);
  for (const [tab, question] of asked.questions.entries()) {
    const drawn = question.previews ? undefined : drawnQuestion(text, question);
    if (drawn === undefined) continue;
    if (!question.multiple && !endsInOwnRow(body, question.options.length + 1)) return undefined;
    return {
      kind: "question",
      tabs,
      tab,
      text: question.text,
      multiple: question.multiple,
      ownAnswer: !question.multiple,
      ...drawn,
      same: identity(["question", asked.callId, tab]),
    };
  }
  return undefined;
}

/** The answers the review sums up; undefined when a small terminal cuts them. */
function reviewAnswers(lines: readonly string[]): { label: string; answer: string }[] | undefined {
  const answers: { label: string; answer: string }[] = [];
  for (const line of lines) {
    if (CUT.test(line)) return undefined;
    const label = REVIEW_LABEL.exec(line)?.[1];
    const last = answers.at(-1);
    if (label !== undefined) answers.push({ label, answer: "" });
    else if (last !== undefined) last.answer = `${last.answer} ${line.trim()}`.trim().replace(/^→\s*/, "");
  }
  return answers;
}

function reviewOn(asked: Asked, tabs: readonly RequestTab[], { body, foot }: Dialog): AgentRequest | undefined {
  const rows = foot.slice(-REVIEW_OPTIONS.length).map((line) => squeezed(line));
  const cursor = rows.findIndex((row) => row.startsWith("❯"));
  if (REVIEW_OPTIONS.some((label, index) => rows[index]?.replace("❯", "") !== `${index + 1}.${squeezed(label)}`))
    return undefined;
  const answers = squeezed(body[1] ?? "") === REVIEW ? reviewAnswers(body.slice(2)) : undefined;
  if (answers === undefined || answers.length < tabs.filter((tab) => tab.answered).length) return undefined;
  return {
    kind: "review",
    tabs,
    answers,
    options: REVIEW_OPTIONS.map((label) => ({ label, description: undefined, ticked: undefined, chosen: false })),
    cursor: cursor < 0 ? undefined : cursor,
    same: identity(["review", asked.callId, answers]),
  };
}

/** What the dialog shows of the call; undefined when it is another's. */
function requestOf(asked: Asked, dialog: Dialog): AgentRequest | undefined {
  const tabs = tabsOf(asked.questions, dialog.body[0]);
  if (tabs === undefined) return undefined;
  return dialog.foot.length === 0 ? questionOn(asked, tabs, dialog.body) : reviewOn(asked, tabs, dialog);
}

/**
 * Reads what Pi asks the person through its question tool.
 *
 * @param {string} screen - The terminal's screen as text, as `hc read` prints it.
 * @param {readonly Turn[]} turns - The conversation's turns, whose open call holds the questions.
 * @returns {AgentRequest | undefined} The question shown, or the review of the answers to several; undefined when the
 *   tool has no open call, or the screen does not show that call's dialog whole and with only what the card can show.
 */
export function readPiRequest(screen: string, turns: readonly Turn[]): AgentRequest | undefined {
  const calls = openCalls(turns);
  const dialog = calls.length === 0 ? undefined : dialogOn(screen);
  if (dialog === undefined) return undefined;
  for (const asked of calls) {
    const request = requestOf(asked, dialog);
    if (request !== undefined) return request;
  }
  return undefined;
}

type Question = Extract<AgentRequest, { kind: "question" }>;

const oneStep = (keys: readonly string[] | undefined): readonly KeyStep[] | undefined =>
  keys === undefined ? undefined : [{ keys }];

const times = (count: number, key: string): string[] => Array<string>(count).fill(key);

/**
 * The keys that leave the row for own words, where a digit or an arrow to the side would type or move in the words:
 * they are emptied, since ↑ moves within words of several lines, and ↑ then goes to the last option.
 */
const leaveOwn = (request: AgentRequest): readonly string[] =>
  request.kind === "question" && request.ownOpen ? ["ctrl+u", "up"] : [];

const isOption = (request: AgentRequest, option: number): boolean => request.options[option] !== undefined;

/** An option's number, which answers at once; on the review, whose rows take no number, the arrows and Enter. */
function chooseKeys(request: AgentRequest, option: number): readonly string[] | undefined {
  if (!isOption(request, option)) return undefined;
  if (request.kind === "question") return request.multiple ? undefined : [...leaveOwn(request), String(option + 1)];
  const steps = option - (request.cursor ?? 0);
  return [...times(Math.abs(steps), steps > 0 ? "down" : "up"), "enter"];
}

/**
 * How many times ↑ is pressed to reach the row that confirms the ticks: it is the last one, which ↑ reaches from the
 * first option without crossing the row for own words. A tick leaves the arrow where it is.
 */
function upsToConfirm(request: Question): number {
  if (request.ownOpen) return request.options.length;
  return request.cursor === undefined ? 0 : request.cursor + 1;
}

/** The numbers of the options whose tick changes, then Enter on the row that confirms them. */
function tickKeys(request: AgentRequest, options: readonly number[]): readonly string[] | undefined {
  if (request.kind !== "question" || !request.multiple) return undefined;
  if (options.some((option) => !isOption(request, option))) return undefined;
  const changed = request.options.flatMap((row, index) =>
    (row.ticked === true) === options.includes(index) ? [] : [String(index + 1)],
  );
  return [...leaveOwn(request), ...changed, ...times(upsToConfirm(request), "up"), "enter"];
}

/** ← or → between the questions of a set; ← from the first would go round to the review. */
function moveKeys(request: AgentRequest, key: "left" | "right"): readonly string[] | undefined {
  if (request.kind === "review") return key === "left" ? [key] : undefined;
  if (request.kind !== "question" || request.tabs.length < 2 || (key === "left" && request.tab === 0)) return undefined;
  return [...leaveOwn(request), key];
}

/**
 * The number of the row for own words, then, once the screen shows it open on the same question, the keys that empty it
 * (the pair after which `hc send` no longer waits for a draft typed there) and the words, pasted: `hc keys` knows no name for an accented letter or a question mark (Herdr 0.1.21).
 */
function ownSteps(request: AgentRequest, text: string): readonly KeyStep[] | undefined {
  // oxlint-disable-next-line no-control-regex -- the control characters are what the pattern rejects
  if (text.trim() === "" || /[\u0000-\u0009\u000b-\u001f\u007f]/.test(text)) return undefined;
  if (request.kind !== "question" || !request.ownAnswer) return undefined;
  const when = (now: AgentRequest): boolean => now.kind === "question" && now.same === request.same && now.ownOpen;
  return [{ keys: [String(request.options.length + 1)] }, { keys: ["ctrl+e", "ctrl+u"], when }, { text, when }];
}

/**
 * The keys that give Pi the answer to the request read just before.
 *
 * @param {AgentRequest} request - The request as `readPiRequest` read it.
 * @param {RequestAnswer} answer - The person's answer.
 * @returns {readonly KeyStep[] | undefined} The steps in order: one, but for own words, whose field is opened and emptied
 *   before they are pasted; undefined when the answer does not fit the request: a choice on a question of several
 *   options or ticks on one of one, an option that does not exist, own words that are empty, hold a control character
 *   other than a line break or go to a question that takes none, or a move where there is no question to go to.
 */
export function piRequestKeys(request: AgentRequest, answer: RequestAnswer): readonly KeyStep[] | undefined {
  switch (answer.kind) {
    case "dismiss":
      return oneStep(["escape"]);
    case "back":
      return oneStep(moveKeys(request, "left"));
    case "skip":
      return oneStep(moveKeys(request, "right"));
    case "choose":
      return oneStep(chooseKeys(request, answer.option));
    case "tick":
      return oneStep(tickKeys(request, answer.options));
    case "own":
      return ownSteps(request, answer.text);
  }
}
