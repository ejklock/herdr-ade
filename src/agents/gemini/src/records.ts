// What a line of Gemini CLI's conversation file says, as 0.74.1 writes it (`core/src/services/chatRecordingService.ts`). The
// lines are changes to a conversation Gemini holds in memory, not the conversation itself:
//
// - a message, `{"id","timestamp","type","content",…}`, written again with the same id as its calls go on;
// - `{"$set":{…}}`, facts of the conversation; one with `lastUpdated` follows each message that was said;
// - `{"$rewindTo":"<id>"}`, which takes back that message and all after it;
// - `{"$patch":{…}}`, which shortens or takes out what the model is given, not what was said, so it changes nothing here.
//   Making the conversation shorter first writes the messages kept once more, with new ids, and then such a line. They
//   are told from messages that were said by no `lastUpdated` between them and it.
//
// Gemini also writes messages nobody said: the person's with what the tools answered or the context of the session, and the
// model's as a list of parts, where what it did say is a text.
import {
  addValue,
  callItems,
  compactionNotice,
  contentOf,
  interruptedNotice,
  isFields,
  isName,
  personItems,
  timeOf,
  type Fields,
  type PlacedRow,
} from "@herdr-ade/agent-kit";
import type { TextPart, TurnItem } from "@herdr-ade/agent-port";
import { endOf, toolViewOf } from "./tool-views.ts";

/** What a line does to the conversation. */
export type Entry =
  | { kind: "message"; id: string; row: PlacedRow }
  /** The messages before it were said. */
  | { kind: "said" }
  /** The messages since the last one that was said are copies. */
  | { kind: "copied" }
  | { kind: "rewind"; id: string };

type Told = Pick<PlacedRow, "items" | "startsTurn" | "ends">;

const NOTHING: Told = { items: [], startsTurn: false, ends: undefined };

/** How the messages begin that Gemini writes in the person's name (`core/src/utils/sessionUtils.ts`). */
const NOT_SAID = ["<session_context>", "<hook_context>", "<state_snapshot>"];
/** What Gemini writes when the person stops it. */
const STOPPED = "Request cancelled.";

/** The text of a message: a string, a string the helper left out, or a list of parts. */
function bodyOf(content: unknown): TextPart[] {
  if (!Array.isArray(content)) return contentOf(content, () => undefined).body;
  const texts = content.flatMap((part) => (isFields(part) && part.text !== undefined ? [part.text] : []));
  return contentOf(
    texts.map((text) => ({ type: "text", text })),
    () => undefined,
  ).body;
}

const startsLike = (body: readonly TextPart[], starts: readonly string[]): boolean => {
  const first = body[0];
  return first?.kind === "text" && starts.some((start) => first.text.trimStart().startsWith(start));
};

function personRow(id: string, { content, displayContent }: Fields): Told {
  const body = bodyOf(displayContent ?? content);
  if (startsLike(body, NOT_SAID)) return NOTHING;
  const items = personItems(id, { body, images: [] });
  return items.length === 0 ? NOTHING : { items, startsTurn: true, ends: false };
}

function callItemsOf(id: string, call: unknown): TurnItem[] {
  if (!isFields(call)) return [];
  const end = endOf(call);
  const recorded = { callId: call.id, name: call.name, input: call.args };
  const viewOf = ({ name, input }: { name: string; input: Fields }) =>
    toolViewOf({ name, input, ...end, shown: call.resultDisplay });
  return callItems(id, recorded, viewOf).map((item) => ({ ...item, result: end.result }));
}

/** What the model said and the calls it made; it ends the turn when it said something and asked for nothing more. */
function agentRow(id: string, { content, toolCalls }: Fields): Told {
  const body: TextPart[] = [];
  addValue(body, content);
  const calls: readonly unknown[] = Array.isArray(toolCalls) ? toolCalls : [];
  const wasStopped = calls.length > 0 && calls.every((call) => isFields(call) && call.status === "cancelled");
  const said: TurnItem[] = body.length === 0 ? [] : [{ kind: "agent-text", id, body }];
  const items = [...said, ...calls.flatMap((call, index) => callItemsOf(`${id}:${index}`, call))];
  return { items, startsTurn: false, ends: wasStopped || (calls.length === 0 && body.length > 0) };
}

/** What Gemini told the person itself: that it stopped, or, with no text, that it made the conversation shorter. */
function infoRow(id: string, { content }: Fields): Told {
  if (content === STOPPED) return { items: [interruptedNotice(id)], startsTurn: false, ends: true };
  return content === "" ? { ...NOTHING, items: [compactionNotice(id)] } : NOTHING;
}

function errorRow(id: string, { content }: Fields): Told {
  const body = bodyOf(content);
  return { items: body.length === 0 ? [] : [{ kind: "agent-text", id, body }], startsTurn: false, ends: true };
}

const ROWS: ReadonlyMap<unknown, (id: string, record: Fields) => Told> = new Map([
  ["user", personRow],
  ["gemini", agentRow],
  ["info", infoRow],
  ["error", errorRow],
]);

/**
 * Reads a line.
 *
 * @param {Fields} record - The line's record.
 * @param {number} start - Where the line starts in the file, which is the place of a message first written there.
 * @returns {Entry | undefined} What it does to the conversation; undefined for a line that does nothing to it.
 */
export function entryOf(record: Fields, start: number): Entry | undefined {
  if (isName(record.$rewindTo)) return { kind: "rewind", id: record.$rewindTo };
  if (isFields(record.$patch)) return { kind: "copied" };
  if (isFields(record.$set)) return isName(record.$set.lastUpdated) ? { kind: "said" } : undefined;
  if (!isName(record.id)) return undefined;
  const told = ROWS.get(record.type)?.(record.id, record) ?? NOTHING;
  return { kind: "message", id: record.id, row: { seq: start, at: timeOf(record.timestamp), ...told } };
}
