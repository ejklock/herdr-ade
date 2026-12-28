// What a message of a Hermes session says, as the reader helper's `hermes-rows` gives it: `{"role","at","finish","kind","note",
// "summary","session","callId","tool","calls","content"}`. Hermes writes in the person's name what it tells the model by
// itself, as the report of a sub-agent, and names the kind of each such message. Shapes are those of 1.1.2.
import {
  addValue,
  callItems,
  compactionNotice,
  interruptedNotice,
  isFields,
  isName,
  isWhole,
  nameOf,
  personItems,
  type Fields,
  type ToldRow,
} from "@herdr-ade/agent-kit";
import type { TextPart, TurnItem } from "@herdr-ade/agent-port";
import { typedIn } from "./said.ts";
import { calledOf, toolViewOf, type Outcome } from "./tool-views.ts";

/** What a message adds to the conversation. */
type Entry = ToldRow<Outcome>;

type Added = Partial<Omit<Entry, "seq">>;

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** The kinds of the messages that are the person's own words; one of any other kind is Hermes'. */
const PERSONS = new Set<unknown>([null, "steer", "skill_invocation", "content_refused"]);
const REPORT = "async_delegation_complete";

/** The text of a message; a picture, whose bytes are not shown, stands as a word. */
function textOf(content: unknown): TextPart[] {
  const body: TextPart[] = [];
  if (!Array.isArray(content)) addValue(body, content);
  for (const part of listOf(content)) {
    if (!isFields(part)) continue;
    addValue(body, part.type === "text" ? part.text : "[image]");
  }
  return body;
}

/** What stands before what each sub-agent said last, which tells how it ended. */
const TASK = /^--- \S+ TASK \d+\/\d+.*\(status=([^,)]+).*\) ---$/m;
const DONE = new Set(["completed", "success"]);
/** What Hermes puts below what a sub-agent said last, for the model alone. */
const FOOT = /^(?:Full live transcript|\[INTERNAL NOTIFICATION)/m;

/** How the sub-agents of a call ended, and what each said last, from the report Hermes gives the model of them. */
function endOf(report: string): Entry["agentEnds"][number]["end"] {
  // The status is captured, so the statuses and the words after each take turns.
  const [, ...told] = report.split(TASK);
  const statuses = told.filter((_part, index) => index % 2 === 0);
  const said = told.filter((_part, index) => index % 2 === 1).map((words) => words.split(FOOT, 1).join("").trim());
  const summary = said.filter(isName).join("\n\n");
  return { state: statuses.every((status) => DONE.has(status)) ? "done" : "failed", summary: nameOf(summary) ?? null };
}

/** The first text of a note Hermes keeps as a list, `["async_delegation","<id>",""]`. */
const DELEGATION = /^\["async_delegation","([^"]+)"/;

function agentEndsOf({ kind, note, content }: Fields): Entry["agentEnds"] {
  const noted = kind === REPORT && isFields(note) ? nameOf(note.submission_id) : undefined;
  const agentId = noted === undefined ? undefined : DELEGATION.exec(noted)?.[1];
  return agentId === undefined ? [] : [{ agentId, end: endOf(nameOf(content) ?? "") }];
}

/** A message in the person's name: what they said, or what Hermes tells the model. */
function personSays(id: string, record: Fields): Added {
  if (!PERSONS.has(record.kind)) return { agentEnds: agentEndsOf(record) };
  const { content } = record;
  const items = personItems(id, { body: textOf(isName(content) ? typedIn(content) : content), images: [] });
  return { items, startsTurn: items.length > 0, ends: false };
}

/** What a request that failed says of it. */
const failureOf = ({ note, content }: Fields): string =>
  [isFields(note) ? note.error : undefined, content].filter(isName).join("\n\n");

/** A message of the model's: it goes on after the tools it asks for. */
function agentSays(id: string, record: Fields): Added {
  const calls = listOf(record.calls);
  const said =
    record.kind === "failed_turn" ? [{ kind: "text", text: failureOf(record) } as const] : textOf(record.content);
  const items: TurnItem[] = said.length === 0 ? [] : [{ kind: "agent-text", id: `${id}:text`, body: said }];
  for (const [index, call] of calls.entries()) {
    if (!isFields(call)) continue;
    const { name, input } = calledOf(call);
    const view = (asked: { name: string; input: Fields }) => toolViewOf({ ...asked, outcome: {}, result: null });
    items.push(...callItems(`${id}:${index}`, { callId: call.id, name, input }, view));
  }
  if (record.finish === "interrupted") items.push(interruptedNotice(`${id}:end`));
  return { items, ends: calls.length === 0 };
}

function toolSays({ callId, content }: Fields): Added {
  return isName(callId) ? { told: [{ callId, outcome: { content } }] } : {};
}

function addedBy(record: Fields, id: string): Added {
  if (record.summary === true) return { items: [compactionNotice(id)], aside: true };
  if (record.role === "assistant") return agentSays(id, record);
  if (record.role === "tool") return toolSays(record);
  return record.role === "user" ? personSays(id, record) : {};
}

/**
 * Reads a message.
 *
 * @param {Fields} record - The line's record.
 * @param {number} seq - The message's number, which orders them and names what it adds.
 * @returns {Entry} What it adds to the conversation, which may be nothing.
 */
export function entryOf(record: Fields, seq: number): Entry {
  const at = isWhole(record.at) ? record.at : null;
  const added = addedBy(record, String(seq));
  return { seq, at, startsTurn: false, ends: undefined, items: [], told: [], agentEnds: [], ...added };
}
