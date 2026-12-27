// What a line of a Copilot CLI session says, as 1.0.129 writes it. Each line is an event, `{"type","data","id","timestamp",…}`,
// added at the end and never written again; going back to an earlier message cuts the file short and goes on from there, which
// the reader helper tells as a file that begins anew.
//
// An event of a sub-agent's own work has an `agentId`. It is no part of the conversation with the person, except for how the
// sub-agent went, which is told of the call that started it.
import {
  addValue,
  callItems,
  compactionNotice,
  interruptedNotice,
  isFields,
  isName,
  nameOf,
  personItems,
  timeOf,
  type Fields,
  type PlacedRow,
} from "@herdr-ade/agent-kit";
import type { TextPart, TurnItem } from "@herdr-ade/agent-port";
import { changesIn, resultOf, toolViewOf, type Outcome } from "./tool-views.ts";

/** A part of the mode Copilot shows below its input; absent words for the one it starts in. */
export type Mode = { part: "mode" | "permissions"; words: string | undefined };

/** What a line adds to the conversation. */
export type Entry = {
  /** What is drawn, and where a turn begins and ends; absent for a line that only tells more of a call. */
  row?: PlacedRow;
  /** What the line tells of a call written before. */
  told?: { callId: string; outcome: Outcome };
  /** The calls before it that have not ended never will. */
  stops?: true;
  mode?: Mode;
};

type Told = Partial<Pick<PlacedRow, "items" | "startsTurn" | "ends">>;
type Line = { data: Fields; id: string; row: (told: Told) => PlacedRow };
type Read = (line: Line) => Entry | undefined;

const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** What the person attached, by the names shown; Copilot keeps their data apart. */
const attachedNames = (attachments: unknown): string =>
  listOf(attachments)
    .flatMap((each) => (isFields(each) ? [`[${nameOf(each.displayName) ?? "Attachment"}]`] : []))
    .join(" ");

/** A message the person sent; one with a `source` was written by a skill, another agent or Copilot itself. */
const userMessage: Read = ({ data, id, row }) => {
  if (data.source !== undefined || data.isAutopilotContinuation === true) return undefined;
  const body: TextPart[] = [];
  addValue(body, data.content === "" ? attachedNames(data.attachments) : data.content);
  const items = personItems(id, { body, images: [] });
  return items.length === 0 ? undefined : { row: row({ items, startsTurn: true, ends: false }) };
};

/** A call with nothing told of it yet. The patch of `apply_patch` is a text of its own and not a record of fields. */
function callOf(id: string, callId: unknown, name: unknown, written: unknown): TurnItem[] {
  const input = typeof written === "string" ? { input: written } : written;
  return callItems(id, { callId, name, input }, (call) => toolViewOf({ ...call, outcome: {}, result: null }));
}

/** What the model said and the calls it made; it ends the turn when it asked for nothing more. */
const agentMessage: Read = ({ data, id, row }) => {
  const body: TextPart[] = [];
  addValue(body, data.content);
  const requests = listOf(data.toolRequests).filter(isFields);
  const calls = requests.flatMap((request, index) =>
    callOf(`${id}:${index}`, request.toolCallId, request.name, request.arguments),
  );
  const said: TurnItem[] = body.length === 0 ? [] : [{ kind: "agent-text", id, body }];
  return { row: row({ items: [...said, ...calls], ends: requests.length === 0 }) };
};

/** A command the person ran with `!`. */
const askedByHand: Read = ({ data, id, row }) => ({
  row: row({ items: callOf(id, data.toolCallId, data.toolName, data.arguments), ends: false }),
});

/** The other files a patch changed, each drawn as a call of its own after the first's. */
function otherChanges(id: string, callId: string, ended: Fields): TurnItem[] {
  const result = resultOf({ ended });
  return changesIn(ended)
    .slice(1)
    .map((view, index) => ({
      kind: "tool-call",
      id: `${id}:${index + 1}`,
      callId: `${callId}:${index + 1}`,
      name: "apply_patch",
      input: {},
      result,
      view,
    }));
}

const told = (data: Fields, outcome: Outcome): Entry | undefined =>
  isName(data.toolCallId) ? { told: { callId: data.toolCallId, outcome } } : undefined;

const callEnded: Read = ({ data, id, row }) => {
  if (!isName(data.toolCallId)) return undefined;
  const items = otherChanges(id, data.toolCallId, data);
  return {
    ...told(data, { ended: data }),
    row: row({ items, ends: data.isUserRequested === true ? true : undefined }),
  };
};

const permission: Read = ({ data }) => {
  const kind = isFields(data.result) ? nameOf(data.result.kind) : undefined;
  return kind === undefined ? undefined : told(data, { decision: kind });
};

const errored: Read = ({ data, id, row }) => {
  const body: TextPart[] = [];
  addValue(body, data.message);
  return { row: row({ items: body.length === 0 ? [] : [{ kind: "agent-text", id, body }], ends: true }) };
};

const permissions: Read = ({ data }) => {
  const mode = nameOf(data.allowAllPermissionMode) ?? nameOf(data.mode);
  return { mode: { part: "permissions", words: mode === "on" || mode === "allow-all" ? "allow all" : undefined } };
};

const READS: ReadonlyMap<unknown, Read> = new Map<unknown, Read>([
  ["user.message", userMessage],
  ["assistant.message", agentMessage],
  ["tool.user_requested", askedByHand],
  ["tool.execution_complete", callEnded],
  ["permission.completed", permission],
  [
    "human_response.recorded",
    ({ data }) => (isFields(data.response) ? told(data, { answer: data.response }) : undefined),
  ],
  ["abort", ({ id, row }) => ({ row: row({ items: [interruptedNotice(id)], ends: true }), stops: true })],
  ["session.error", errored],
  // What ran when Copilot was closed did not go on; the time it was opened again is not the time that turn ended.
  ["session.resume", ({ row }) => ({ row: { ...row({ ends: true }), at: null }, stops: true })],
  [
    "session.compaction_complete",
    ({ data, id, row }) => (data.success === true ? { row: row({ items: [compactionNotice(id)] }) } : undefined),
  ],
  [
    "session.mode_changed",
    ({ data }) => ({
      mode: { part: "mode", words: data.newMode === "interactive" ? undefined : nameOf(data.newMode) },
    }),
  ],
  ["session.permissions_changed", permissions],
]);

/** What is told of a sub-agent as it starts and ends, on lines of its own. */
const AGENT_READS: ReadonlyMap<unknown, Read> = new Map<unknown, Read>([
  ["subagent.started", ({ data }) => told(data, { agent: data })],
  ["subagent.completed", ({ data }) => told(data, { agentEnd: { ...data, failed: data.cancelled === true } })],
  ["subagent.failed", ({ data }) => told(data, { agentEnd: { ...data, failed: true } })],
]);

/**
 * Reads a line.
 *
 * @param {Fields} record - The line's record.
 * @param {number} start - Where the line starts in the file, which names what it adds and gives its place.
 * @returns {Entry | undefined} What it adds to the conversation; undefined for a line that adds nothing.
 */
export function entryOf(record: Fields, start: number): Entry | undefined {
  if (!isFields(record.data)) return undefined;
  const at = timeOf(record.timestamp);
  const row = ({ items = [], startsTurn = false, ends }: Told): PlacedRow => ({
    seq: start,
    at,
    items,
    startsTurn,
    ends,
  });
  const line: Line = { data: record.data, id: String(start), row };
  return AGENT_READS.get(record.type)?.(line) ?? (isName(record.agentId) ? undefined : READS.get(record.type)?.(line));
}
