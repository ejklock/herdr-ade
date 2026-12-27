// The items of a turn, built from what an adapter read of a record.
import type { NoticeItem, PersonItem, ToolCallItem, ToolView } from "@herdr-ade/agent-port";
import { reviveInput, type Content } from "./content-parts.ts";
import { isFields, isName, type Fields } from "./record-fields.ts";

const COMPACTED = "Conversation compacted";
const INTERRUPTED = "Interrupted";

/** A tool call as its record holds it, before anything of it is checked. */
type RecordedCall = { callId: unknown; name: unknown; input: unknown };

/**
 * A call that has no result yet.
 *
 * @param {string} id - The id the item gets.
 * @param {RecordedCall} recorded - The call's id, its tool's name and its input, as written.
 * @param {(call: { name: string; input: Fields }) => ToolView} viewOf - The view of the call, by its agent's tools.
 * @returns {ToolCallItem[]} One item, its input with the parts the helper left out in their places and empty when it is
 *   not a record; none for a call with no id or no name.
 */
export function callItems(
  id: string,
  { callId, name, input }: RecordedCall,
  viewOf: (call: { name: string; input: Fields }) => ToolView,
): ToolCallItem[] {
  if (!isName(callId) || !isName(name)) return [];
  const revived = reviveInput(input);
  const call = { name, input: isFields(revived) ? revived : {} };
  return [{ kind: "tool-call", id, callId, ...call, result: null, view: viewOf(call) }];
}

/**
 * What the person said.
 *
 * @param {string} id - The id the item gets.
 * @param {Content} content - The text and the images of the message.
 * @returns {PersonItem[]} One item; none for a message with neither text nor image.
 */
export const personItems = (id: string, { body, images }: Content): PersonItem[] =>
  body.length === 0 && images.length === 0 ? [] : [{ kind: "person", id, body, images }];

/**
 * The notice that the agent made its conversation shorter.
 *
 * @param {string} id - The id the item gets.
 * @param {string} [text] - What the agent says of it.
 * @returns {NoticeItem} The notice.
 */
export const compactionNotice = (id: string, text: string = COMPACTED): NoticeItem => ({
  kind: "notice",
  id,
  reason: "compaction",
  text,
});

/**
 * The notice that the person stopped the agent.
 *
 * @param {string} id - The id the item gets.
 * @param {string} [text] - What the agent says of it.
 * @returns {NoticeItem} The notice.
 */
export const interruptedNotice = (id: string, text: string = INTERRUPTED): NoticeItem => ({
  kind: "notice",
  id,
  reason: "interrupted",
  text,
});
