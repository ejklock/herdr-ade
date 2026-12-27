// What a line of a Grok session says, as 1.0.116 writes it: an update of the Agent Client Protocol, or one of Grok's own in the
// same envelope, `{"timestamp_us","method","params":{"update":{"sessionUpdate",…}}}`. Lines are added at the end and never written
// again; going back to an earlier message adds a line that says which.
import {
  addValue,
  callItems,
  compactionNotice,
  imageReferenceOf,
  interruptedNotice,
  isFields,
  isName,
  isWhole,
  nameOf,
  personItems,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { ImageReference, TextPart, TurnItem } from "@herdr-ade/agent-port";
import { toolViewOf, type Outcome } from "./tool-views.ts";

/** What a line adds to the conversation. */
export type Entry = {
  /** Where its line starts in the file. */
  readonly start: number;
  readonly at: number | null;
  readonly items: readonly TurnItem[];
  /** Whether the agent ends its turn here. */
  readonly ends: boolean;
  /** What it tells of a call written before. */
  readonly told?: { readonly callId: string; readonly outcome: Outcome };
  /** How a sub-agent went, by its own id. */
  readonly agent?: { readonly agentId: string; readonly outcome: Outcome };
  /** The number of the message that asked for the turn; a message of several parts is written in a line for each. */
  readonly prompt?: number;
  /** Whether the person runs a shell command of their own from here until the turn is told to end. */
  readonly byHand?: true;
  /** The number of the message the person went back to: it and all after it are taken back. */
  readonly backTo?: number;
  readonly mode?: { readonly words: string | undefined };
};

type Added = Partial<Omit<Entry, "start" | "at">>;
type Read = (update: Fields, id: string) => Added | undefined;

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});

/** The mode Grok starts in, which it shows no name for. */
const FIRST_MODE = "default";
const ENDED: ReadonlySet<unknown> = new Set(["completed", "failed"]);

/**
 * A part of what the person said. One Grok wrote in their name, as when a command in the background ended, is not drawn, nor is
 * a shell command they ran, which the call after it shows.
 */
const said: Read = ({ content, _meta }, id) => {
  const { promptIndex, syntheticPrompt, hideFromScrollback } = fieldsOf(_meta);
  const prompt = isWhole(promptIndex) ? { prompt: promptIndex } : {};
  const isCommand = fieldsOf(fieldsOf(content)._meta).bash_command !== undefined;
  if (isCommand) return { ...prompt, byHand: true };
  if (syntheticPrompt === true || hideFromScrollback === true) return prompt;
  const body: TextPart[] = [];
  addValue(body, fieldsOf(content).text);
  const image: ImageReference | undefined = imageReferenceOf(content);
  return { ...prompt, items: personItems(id, { body, images: image === undefined ? [] : [image] }) };
};

const answered: Read = ({ content }, id) => {
  const body: TextPart[] = [];
  addValue(body, fieldsOf(content).text);
  return body.length === 0 ? undefined : { items: [{ kind: "agent-text", id, body }] };
};

const called: Read = ({ toolCallId: callId, title, rawInput: input, _meta }, id) => {
  const name = nameOf(fieldsOf(fieldsOf(_meta)["x.ai/tool"]).name) ?? title;
  return {
    items: callItems(id, { callId, name, input }, (call) => toolViewOf({ ...call, outcome: {}, result: null })),
  };
};

/** The end of a call. The line before it, which gives the call a title once it is allowed, tells nothing the first did not. */
const callTold: Read = (update) =>
  isName(update.toolCallId) && ENDED.has(update.status)
    ? { told: { callId: update.toolCallId, outcome: { ended: update } } }
    : undefined;

const turnEnded: Read = ({ stop_reason: reason, agent_result: failure }, id) => {
  if (reason === "cancelled") return { items: [interruptedNotice(id)], ends: true };
  const body: TextPart[] = [];
  if (reason === "error") addValue(body, failure);
  return { items: body.length === 0 ? [] : [{ kind: "agent-text", id, body }], ends: true };
};

const agentEnded: Read = (update) =>
  isName(update.subagent_id) ? { agent: { agentId: update.subagent_id, outcome: { agentEnd: update } } } : undefined;

const READS: ReadonlyMap<unknown, Read> = new Map<unknown, Read>([
  ["user_message_chunk", said],
  ["agent_message_chunk", answered],
  ["tool_call", called],
  ["tool_call_update", callTold],
  ["turn_completed", turnEnded],
  ["subagent_finished", agentEnded],
  // Named so by the program; the fake model's summaries were refused, so no session it wrote holds one.
  ["auto_compact_completed", (_update, id) => ({ items: [compactionNotice(id)] })],
  [
    "current_mode_update",
    ({ currentModeId: mode }) => ({ mode: { words: mode === FIRST_MODE ? undefined : nameOf(mode) } }),
  ],
  ["rewind_marker", ({ target_prompt_index: prompt }) => (isWhole(prompt) ? { backTo: prompt } : undefined)],
]);

/**
 * @param {Fields | undefined} record - A line's record.
 * @returns {Fields | undefined} The update in its envelope; undefined for a line that holds none.
 */
export function updateOf(record: Fields | undefined): Fields | undefined {
  const { update } = fieldsOf(record?.params);
  return isFields(update) ? update : undefined;
}

/**
 * Reads a line.
 *
 * @param {Fields} record - The line's record.
 * @param {number} start - Where the line starts in the file, which names what it adds.
 * @returns {Entry | undefined} What it adds to the conversation; undefined for a line that adds nothing.
 */
export function entryOf(record: Fields, start: number): Entry | undefined {
  const update = updateOf(record);
  const added = update && READS.get(update.sessionUpdate)?.(update, String(start));
  if (added === undefined) return undefined;
  const at = isWhole(record.timestamp_us) ? Math.floor(record.timestamp_us / 1000) : null;
  return { start, at, items: [], ends: false, ...added };
}
