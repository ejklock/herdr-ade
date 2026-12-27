// What a line of an Antigravity CLI conversation says, as 1.6.4 writes it: a step, `{"step_index","source","type","status",
// "created_at","content",…}`. Lines are added at the end and never written again. The steps count up, and going back in a
// conversation has their numbers given again.
//
// The results of the calls a step of the model made are the steps right after it, in the order of the calls; no line says
// which call it answers. A command left in the background and a sub-agent are told of again once they end, in a message to
// the model, which nobody said and which is not drawn.
import {
  addValue,
  callItems,
  compactionNotice,
  isFields,
  isWhole,
  nameOf,
  personItems,
  timeOf,
  type Fields,
} from "@herdr-ade/agent-kit";
import type { TextPart, TurnItem } from "@herdr-ade/agent-port";
import { toolViewOf, type Outcome } from "./tool-views.ts";

/** What a line adds to the conversation. */
export type Entry = {
  readonly step: number;
  readonly at: number | null;
  /** What it draws; the call at an index is answered by the step that many places after the next. */
  readonly items: readonly TurnItem[];
  /** Whether the model ends its turn here; undefined for a line that does not say. */
  readonly ends: boolean | undefined;
  /** What it tells of the call its own step answers. */
  readonly answer?: Outcome;
  /** How a command in the background ended, by the step that left it there. */
  readonly task?: { readonly step: number; readonly outcome: Outcome };
  /** How a sub-agent ended, by its conversation's id. */
  readonly agent?: { readonly id: string; readonly outcome: Outcome };
};

type Added = Partial<Omit<Entry, "step" | "at">>;

/** A call with no name, which still has a step that answers it. */
const UNNAMED = "tool";
const SAID_FROM = "<USER_REQUEST>\n";
const SAID_TO = "\n</USER_REQUEST>";
/** The message that has Antigravity make the conversation shorter, which no model answers. */
const COMPACT = /^\/compact(?:\s|$)/;
/** Why the model's answer ends where it does when the person stopped it. */
const BY_THE_PERSON = "context canceled by user";
const TASK_ENDED =
  /^\[Message\] [^\n]* content=Task id "[^"\n]*\/task-(\d+)" finished with result:\n([\s\S]*?)(?:\nLog: [^\n]*)?\n<\/SYSTEM_MESSAGE>\s*$/m;
const AGENT_ENDED =
  /^\[Message\] [^\n]* content=Subagent ([0-9a-f-]{36}) has gone idle\. This was the subagent's most recent response: ([\s\S]*)\n<\/SYSTEM_MESSAGE>\s*$/m;

/** What the person wrote, without what Antigravity adds for the model: the time, the files open, a setting that changed. */
function saidIn(content: unknown): unknown {
  if (typeof content !== "string" || !content.startsWith(SAID_FROM)) return content;
  const end = content.lastIndexOf(SAID_TO);
  return end === -1 ? content : content.slice(SAID_FROM.length, end);
}

function personSaid({ content }: Fields, id: string): Added {
  const said = saidIn(content);
  const body: TextPart[] = [];
  addValue(body, said);
  const answered = typeof said === "string" && COMPACT.test(said) ? { ends: true } : {};
  return { items: personItems(id, { body, images: [] }), ...answered };
}

/** What the model said and the calls it made; it ends the turn when it said something and asked for nothing more. */
function modelSaid({ content, tool_calls: asked, error }: Fields, id: string): Added {
  const wasStopped = error === BY_THE_PERSON;
  const body: TextPart[] = [];
  addValue(body, content);
  if (!wasStopped && body.length === 0) addValue(body, error);
  const calls: readonly unknown[] = Array.isArray(asked) ? asked : [];
  const items: TurnItem[] = body.length === 0 ? [] : [{ kind: "agent-text", id, body }];
  for (const [index, call] of calls.entries()) {
    const { name, args: input } = isFields(call) ? call : {};
    const callId = `${id}:${index}`;
    const recorded = { callId, name: nameOf(name) ?? UNNAMED, input };
    items.push(...callItems(callId, recorded, (made) => toolViewOf({ ...made, outcome: {}, result: null })));
  }
  if (wasStopped) return { items, answer: { stopped: true } };
  return { items, ends: calls.length === 0 && body.length > 0 };
}

const callAnswered = (step: Fields): Added =>
  step.status === "CANCELED" ? { answer: { stopped: true } } : { answer: { ended: step } };

function systemTold({ content }: Fields): Added | undefined {
  if (typeof content !== "string") return undefined;
  const [, step, printed] = TASK_ENDED.exec(content) ?? [];
  if (step !== undefined && printed !== undefined) return { task: { step: Number(step), outcome: { printed } } };
  const [, id, said] = AGENT_ENDED.exec(content) ?? [];
  return id === undefined || said === undefined ? undefined : { agent: { id, outcome: { agentSaid: said } } };
}

function failed({ content }: Fields, id: string): Added {
  const body: TextPart[] = [];
  addValue(body, content);
  return { items: body.length === 0 ? [] : [{ kind: "agent-text", id, body }], ends: true };
}

type Read = (step: Fields, id: string) => Added | undefined;

const READS: ReadonlyMap<unknown, Read> = new Map<unknown, Read>([
  ["USER_INPUT", personSaid],
  ["PLANNER_RESPONSE", modelSaid],
  ["SYSTEM_MESSAGE", systemTold],
  ["ERROR_MESSAGE", failed],
  ["CHECKPOINT", (_step, id) => ({ items: [compactionNotice(id)] })],
]);

/**
 * Reads a line.
 *
 * @param {Fields} record - The line's record.
 * @param {number} start - Where the line starts in the file, which names what it adds.
 * @returns {Entry | undefined} What it adds to the conversation; undefined for a line that adds nothing.
 */
export function entryOf(record: Fields, start: number): Entry | undefined {
  const { step_index: step, type, source, created_at: created } = record;
  if (!isWhole(step)) return undefined;
  const read = READS.get(type) ?? (source === "MODEL" ? callAnswered : undefined);
  const added = read?.(record, String(start));
  return added && { step, at: timeOf(created), items: [], ends: undefined, ...added };
}
