// What a message of a Crush session says, as the reader helper's `crush-rows` gives it: `{"id","role","at","model","summary",
// "session","parts"}`, each part being `{"type","data"}`. A message of the model's is written again while it grows, and says
// how it ended in its last part. Crush writes the reports of sub-agents and of commands in the background in the person's
// name. Shapes are those of 1.2.1.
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
  type ToldRow,
} from "@herdr-ade/agent-kit";
import type { TextPart, TurnItem } from "@herdr-ade/agent-port";
import { byHandView, toolViewOf, type Outcome } from "./tool-views.ts";

/** What a message adds to the conversation. */
type Entry = ToldRow<Outcome>;

type Added = Partial<Omit<Entry, "seq">>;

/** One part of a message: what it is, and what it holds. */
type Part = { readonly type: unknown; readonly data: Fields };

const partsOf = (parts: unknown): Part[] =>
  (Array.isArray(parts) ? parts : []).flatMap((part) =>
    isFields(part) && isFields(part.data) ? [{ type: part.type, data: part.data }] : [],
  );

const dataOf = (parts: readonly Part[], kind: string): Fields[] =>
  parts.flatMap(({ type, data }) => (type === kind ? [data] : []));

/** What stands for a file the person sent, whose bytes are not shown. */
const attached = ({ MIMEType: type }: Fields): string => (nameOf(type)?.startsWith("image/") ? "[image]" : "[file]");

/** What the person said. A text Crush wrote in their name to have the model go on is hidden from them. */
function saidIn(parts: readonly Part[]): TextPart[] {
  const body: TextPart[] = [];
  for (const { type, data } of parts) {
    if (type === "text" && data.hidden !== true) addValue(body, data.text);
    if (type === "binary") addValue(body, attached(data));
  }
  return body;
}

/** A command the person ran, over as soon as it is told. */
const ranByHand = (id: string, data: Fields): TurnItem[] =>
  callItems(id, { callId: `by-hand-${id}`, name: "bash", input: { command: data.command } }, () =>
    byHandView(data),
  ).map((call) => ({ ...call, result: { body: [], isError: false, images: [] } }));

/** The reports of sub-agents; one of a command in the background names its job. */
const agentEndsOf = (parts: readonly Part[]): Entry["agentEnds"] =>
  dataOf(parts, "sub_agent_report").flatMap(({ label, job, failed, output }) =>
    isName(label) && !isName(job)
      ? [{ agentId: label, end: { state: failed === true ? "failed" : "done", summary: nameOf(output) ?? null } }]
      : [],
  );

/** A message in the person's name: what they said, a command they ran, or a report that has the model go on. */
function personSays(id: string, parts: readonly Part[]): Added {
  const [ran] = dataOf(parts, "shell_command");
  if (ran !== undefined) return { items: ranByHand(id, ran), aside: true };
  const items = personItems(id, { body: saidIn(parts), images: [] });
  return { items, startsTurn: items.length > 0, ends: false, agentEnds: agentEndsOf(parts) };
}

/** How the model's message ended, when something is to be said of it. */
function endOf(id: string, { reason, message, details }: Fields): TurnItem[] {
  if (reason === "canceled") return [interruptedNotice(id)];
  if (reason !== "error") return [];
  return textItem(id, { text: [message, details].filter(isName).join(": ") });
}

/** A message of the model's: it goes on while it has no end, and after the tools it asks for. */
function agentSays(id: string, parts: readonly Part[]): Added {
  const items = parts.flatMap(({ type, data }, index): TurnItem[] => {
    const itemId = `${id}:${index}`;
    if (type === "text") return textItem(itemId, data);
    if (type === "finish") return endOf(itemId, data);
    if (type !== "tool_call") return [];
    return callItems(itemId, { callId: data.id, name: data.name, input: data.input }, (call) =>
      toolViewOf({ ...call, outcome: {}, result: null }),
    );
  });
  const [finish] = dataOf(parts, "finish");
  const time = isWhole(finish?.time) && finish.time > 0 ? { at: finish.time * 1000 } : {};
  return { items, ends: finish !== undefined && finish.reason !== "tool_use", ...time };
}

const toolsSay = (parts: readonly Part[]): Added => ({
  told: dataOf(parts, "tool_result").flatMap((outcome) =>
    isName(outcome.tool_call_id) ? [{ callId: outcome.tool_call_id, outcome }] : [],
  ),
});

function addedBy({ role, summary }: Fields, id: string, parts: readonly Part[]): Added {
  if (summary === true) return { items: [compactionNotice(id)], aside: true };
  if (role === "assistant") return agentSays(id, parts);
  return role === "tool" ? toolsSay(parts) : personSays(id, parts);
}

/**
 * Reads a message.
 *
 * @param {Fields} record - The line's record.
 * @param {number} seq - The number of the message's row, which orders them and names what it adds.
 * @returns {Entry} What it adds to the conversation, which may be nothing.
 */
export function entryOf(record: Fields, seq: number): Entry {
  const at = isWhole(record.at) ? record.at * 1000 : null;
  const added = addedBy(record, String(seq), partsOf(record.parts));
  return { seq, at, startsTurn: false, ends: undefined, items: [], told: [], agentEnds: [], ...added };
}
