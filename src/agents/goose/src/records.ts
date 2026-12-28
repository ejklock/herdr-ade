// What a message of a goose session says, as the reader helper's `goose-rows` gives it: `{"id","role","at","content",
// "metadata"}`, the content being a list of parts and the metadata goose's own notes on the message. A message is written
// once, whole. goose writes a tool's result, and much of what it tells the model by itself, in the person's name: the
// metadata says of each message whether the person sees it. Shapes are those of 1.64.0.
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
  textItem,
  type Fields,
  type PlacedRow,
} from "@herdr-ade/agent-kit";
import type { TextPart, TurnItem } from "@herdr-ade/agent-port";
import { toolViewOf, wasStopped, type Outcome } from "./tool-views.ts";

/** How a sub-agent ended, and what it said last. */
export type AgentEnd = { readonly state: "done" | "failed"; readonly summary: string | null };

/** What a message adds to the conversation. */
export type Entry = PlacedRow & {
  /** What it tells of the calls asked before it. */
  readonly told: readonly { readonly callId: string; readonly outcome: Outcome }[];
  readonly agentEnds: readonly { readonly agentId: string; readonly end: AgentEnd }[];
};

type Added = Partial<Omit<Entry, "seq" | "at">>;

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});
const partsOf = (content: unknown): Fields[] => (Array.isArray(content) ? content.filter(isFields) : []);

/** What goose says below a compaction, which has a notice of its own. */
const COMPACTED = "Compaction complete";

function textOf(parts: readonly Fields[]): TextPart[] {
  const body: TextPart[] = [];
  for (const { type, text } of parts) if (type === "text") addValue(body, text);
  return body;
}

function toldOf(parts: readonly Fields[]): Entry["told"] {
  return parts.flatMap(({ type, id, toolResult }) =>
    type === "toolResponse" && isName(id) ? [{ callId: id, outcome: fieldsOf(toolResult) }] : [],
  );
}

/** What stands for a picture of the person's, whose bytes are not shown. */
const pictured = (part: Fields): Fields => (part.type === "image" ? { type: "text", text: "[image]" } : part);

/** A message the person sees in their own name: what they said, or the results of tools. */
function personSays(id: string, parts: readonly Fields[]): Added {
  const told = toldOf(parts);
  const items = personItems(id, { body: textOf(parts.map(pictured)), images: [] });
  if (told.length === 0) return items.length === 0 ? {} : { items, startsTurn: true, ends: false };
  if (!told.some(({ outcome }) => wasStopped(outcome))) return { told, ends: false };
  return { told, items: [interruptedNotice(id)], ends: true };
}

function agentItem(id: string, part: Fields): TurnItem[] {
  if (part.type === "text") return part.text === COMPACTED ? [] : textItem(id, part);
  if (part.type === "error") return textItem(id, { text: part.message });
  if (part.type !== "toolRequest") return [];
  const { name, arguments: input } = fieldsOf(fieldsOf(part.toolCall).value);
  return callItems(id, { callId: part.id, name, input }, (call) => toolViewOf({ ...call, outcome: {}, result: null }));
}

/** A message of the model's: it goes on after the tools it asks for, and its turn is over with one that asks for none. */
function agentSays(id: string, parts: readonly Fields[]): Added {
  // The question whether a call may run repeats the call.
  if (parts.some(({ type }) => type === "actionRequired")) return {};
  const items = parts.flatMap((part, index) => agentItem(`${id}:${index}`, part));
  return { items, ends: !items.some(({ kind }) => kind === "tool-call") };
}

const COMPLETED = /^Subagent \S+ completed: /;

/** The words a sub-agent ended with: the `summary` it was asked for, or all it gave. */
function lastWordsOf(given: string): string {
  try {
    const output: unknown = JSON.parse(given);
    return (isFields(output) ? nameOf(output.summary) : undefined) ?? given;
  } catch {
    return given;
  }
}

/** The ends of sub-agents, which goose tells the model in the person's name and notes in the metadata. */
function agentEndsOf(parts: readonly Fields[], { delivered, cancelled }: Fields): Entry["agentEnds"] {
  const stopped = (Array.isArray(cancelled) ? cancelled : []).filter(isName);
  const failed: AgentEnd = { state: "failed", summary: null };
  const ends = stopped.map((agentId) => ({ agentId, end: failed }));
  if (!isName(delivered)) return ends;
  const said = nameOf(parts[0]?.text) ?? "";
  const given = COMPLETED.exec(said)?.[0];
  const end: AgentEnd =
    given === undefined ? failed : { state: "done", summary: lastWordsOf(said.slice(given.length)) || null };
  return [...ends, { agentId: delivered, end }];
}

function unseen(id: string, parts: readonly Fields[], metadata: Fields): Added {
  if (metadata.compactionSummary === true) return { items: [compactionNotice(id)] };
  return { agentEnds: agentEndsOf(parts, fieldsOf(fieldsOf(metadata.operations).foreground_subagent)) };
}

/**
 * Reads a message.
 *
 * @param {Fields} record - The line's record.
 * @param {number} seq - The number goose gave the message, which orders them and names what it adds.
 * @returns {Entry} What it adds to the conversation, which may be nothing.
 */
export function entryOf(record: Fields, seq: number): Entry {
  const [id, parts, metadata] = [String(seq), partsOf(record.content), fieldsOf(record.metadata)];
  const says = record.role === "assistant" ? agentSays : personSays;
  const added = metadata.userVisible === false ? unseen(id, parts, metadata) : says(id, parts);
  const at = isWhole(record.at) ? record.at * 1000 : null;
  return { seq, at, startsTurn: false, ends: undefined, items: [], told: [], agentEnds: [], ...added };
}
