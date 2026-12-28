// What a line of a Kimi Code session says, as 2.11.1 writes it: `{"type",…,"time"}`, the steps of a turn being events in a line
// of type `context.append_loop_event`. Lines are added at the end and never written again; taking a turn back adds a line that
// says how many. A few lines hold every tool's description and take tens of thousands of bytes, so the kind is read off a
// line's start and only the lines that say something of the conversation are parsed.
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
} from "@herdr-ade/agent-kit";
import type { TextPart, TurnItem } from "@herdr-ade/agent-port";
import { inputOf, toolViewOf, type Outcome } from "./tool-views.ts";

/** The way Kimi works that a line tells: whether it only plans, or what it asks the person. */
export type Mode = { readonly of: "plan" | "permission"; readonly words: string | undefined };

/** What a line adds to the conversation. */
export type Entry = {
  /** Where its line starts in the file. */
  readonly start: number;
  readonly at: number | null;
  readonly items: readonly TurnItem[];
  /** Whether the agent ends its turn here. */
  readonly ends: boolean;
  /** Whether it is a message the person can take back. */
  readonly asks?: true;
  /** How many of those messages are taken back here, each with all after it. */
  readonly takesBack?: number;
  /** Whether it is of a command the person ran or of a compaction, which is no time the agent worked on its turn. */
  readonly aside?: true;
  /** What it tells of a call; with no id, of the command the person ran last. */
  readonly told?: { readonly callId: string | undefined; readonly outcome: Outcome };
  /** The sub-agent a call started. */
  readonly started?: { readonly callId: string; readonly agentId: string };
  /** How a sub-agent went, by its own id. */
  readonly agent?: { readonly agentId: string; readonly outcome: Outcome };
  readonly mode?: Mode;
};

type Added = Partial<Omit<Entry, "start" | "at">>;
type Read = (record: Fields, id: string) => Added | undefined;

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

const callsOf = (id: string, call: { callId: unknown; name: unknown; input: unknown }): TurnItem[] =>
  callItems(id, call, (read) => toolViewOf({ ...read, outcome: {}, result: null }));

/** What stands for a part of a message that is no text; Kimi keeps its bytes in a file of its own. */
const MEDIA: ReadonlyMap<unknown, string> = new Map([
  ["image_url", "[image]"],
  ["video_url", "[video]"],
  ["audio_url", "[audio]"],
]);

function bodyOf(content: unknown): TextPart[] {
  const body: TextPart[] = [];
  for (const part of listOf(content)) {
    const { type, text } = fieldsOf(part);
    addValue(body, type === "text" ? text : MEDIA.get(type));
  }
  return body;
}

const says = (id: string, body: TextPart[]): Added => ({ items: personItems(id, { body, images: [] }), asks: true });

/** A command by the name the person typed, whose message to the model is the text it stands for. */
const command = (id: string, typed: string, args: unknown): Added => {
  const text = [`/${typed}`, nameOf(args) ?? ""].join(" ").trim();
  return says(id, [{ kind: "text", text }]);
};

const ESCAPED: ReadonlyMap<string, string> = new Map([
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&amp;", "&"],
]);

/** The text Kimi put between two marks of a name, as it was before that. */
function between(name: string, text: string): string {
  const [open, close] = [`<${name}>`, `</${name}>`];
  const [from, to] = [text.indexOf(open), text.lastIndexOf(close)];
  if (from === -1 || to < from) return "";
  return text.slice(from + open.length, to).replace(/&(?:lt|gt|quot|amp);/g, (mark) => ESCAPED.get(mark) ?? mark);
}

/** A command the person ran, in two lines: what they typed, and what it printed. */
const ranByHand = (id: string, content: unknown, { phase, isError }: Fields): Added => {
  const [part] = bodyOf(content);
  const text = part?.kind === "text" ? part.text : "";
  if (phase === "input") {
    const typed = between("bash-input", text).trim();
    return { items: callsOf(id, { callId: `by-hand-${id}`, name: "Bash", input: { command: typed } }), aside: true };
  }
  const output = between("bash-stdout", text) + between("bash-stderr", text);
  return { told: { callId: undefined, outcome: { ended: { output, isError: isError === true } } }, aside: true };
};

/** A message in the person's name: their own, a command they typed, a shell command, or one Kimi wrote, which is not drawn. */
const messaged: Read = ({ message }, id) => {
  const { role, content, origin: told } = fieldsOf(message);
  if (role !== "user") return undefined;
  const origin = fieldsOf(told);
  if (told === undefined || origin.kind === "user") return says(id, bodyOf(content));
  if (origin.kind === "shell_command") return ranByHand(id, content, origin);
  if (origin.trigger !== "user-slash") return undefined;
  const { skillName, skillArgs, pluginId, commandName, commandArgs } = origin;
  return isName(skillName) ? command(id, skillName, skillArgs) : command(id, `${pluginId}:${commandName}`, commandArgs);
};

const EVENTS: ReadonlyMap<unknown, Read> = new Map<unknown, Read>([
  // Its thoughts are parts of another type.
  [
    "content.part",
    ({ part }, id) => (fieldsOf(part).type === "text" ? { items: textItem(id, fieldsOf(part)) } : undefined),
  ],
  [
    "tool.call",
    ({ toolCallId: callId, name, args, display }, id) => ({
      items: callsOf(id, { callId, name, input: inputOf(args, display) }),
    }),
  ],
  [
    "tool.result",
    ({ toolCallId: callId, result }) =>
      isName(callId) && isFields(result) ? { told: { callId, outcome: { ended: result } } } : undefined,
  ],
]);

/** A call the person is asked to allow, which Kimi writes as a call only once they answered. */
const requested: Read = ({ kind, toolCallId: callId, request }, id) => {
  const { toolName: name, display } = fieldsOf(request);
  return kind === "approval" ? { items: callsOf(id, { callId, name, input: inputOf(undefined, display) }) } : undefined;
};

const permitted: Read = ({ toolCallId: callId, result }) =>
  isName(callId) && fieldsOf(result).decision !== "approved"
    ? { told: { callId, outcome: { refused: true } } }
    : undefined;

const turnEnded: Read = ({ reason, error }, id) => {
  if (reason === "cancelled") return { items: [interruptedNotice(id)], ends: true };
  return { items: textItem(id, { text: fieldsOf(error).message }), ends: true };
};

const agentStarted: Read = ({ subagentId: agentId, parentToolCallId: callId }) =>
  isName(agentId) && isName(callId) ? { started: { callId, agentId } } : undefined;

const agentEnded: Read = (record) =>
  isName(record.subagentId) ? { agent: { agentId: record.subagentId, outcome: { agentEnd: record } } } : undefined;

/** What Kimi shows of the mode it runs tools in; it shows nothing of the one it starts in. */
const PERMISSION_WORDS: ReadonlyMap<unknown, string | undefined> = new Map([
  ["manual", undefined],
  ["yolo", "Ask When Needed"],
  ["auto", "Never Ask"],
]);

const planning =
  (words: string | undefined): Read =>
  () => ({ mode: { of: "plan", words } });

const READS: ReadonlyMap<unknown, Read> = new Map<unknown, Read>([
  ["context.append_message", messaged],
  ["context.append_loop_event", ({ event }, id) => EVENTS.get(fieldsOf(event).type)?.(fieldsOf(event), id)],
  ["interaction.request", requested],
  ["permission.record_approval_result", permitted],
  ["turn.ended", turnEnded],
  ["context.undo", ({ count }) => (isWhole(count) ? { takesBack: count } : undefined)],
  ["context.clear", () => ({ takesBack: Infinity })],
  ["context.apply_compaction", (_record, id) => ({ items: [compactionNotice(id)], aside: true })],
  ["subagent.spawned", agentStarted],
  ["subagent.completed", agentEnded],
  ["subagent.failed", agentEnded],
  ["subagent.cancelled", agentEnded],
  ["plan_mode.enter", planning("plan")],
  ["plan_mode.exit", planning(undefined)],
  ["plan_mode.cancel", planning(undefined)],
  [
    "permission.set_mode",
    ({ mode }) => ({
      mode: { of: "permission", words: PERMISSION_WORDS.has(mode) ? PERMISSION_WORDS.get(mode) : nameOf(mode) },
    }),
  ],
]);

/** How Kimi starts each line. */
const KIND = /^\{"type":"([\w.]+)"/;

/**
 * @param {string} text - A line.
 * @returns {string | undefined} What the line is of, read off its start; undefined for a line that starts another way.
 */
export const kindOf = (text: string): string | undefined => KIND.exec(text)?.[1];

/**
 * @param {string} text - A line.
 * @returns {boolean} Whether the line may say something of the conversation, by its start alone.
 */
export const isToRead = (text: string): boolean => READS.has(kindOf(text));

/**
 * Reads a line.
 *
 * @param {Fields} record - The line's record.
 * @param {number} start - Where the line starts in the file, which names what it adds.
 * @returns {Entry | undefined} What it adds to the conversation; undefined for a line that adds nothing.
 */
export function entryOf(record: Fields, start: number): Entry | undefined {
  const added = READS.get(record.type)?.(record, String(start));
  if (added === undefined) return undefined;
  return { start, at: isWhole(record.time) ? record.time : null, items: [], ends: false, ...added };
}
