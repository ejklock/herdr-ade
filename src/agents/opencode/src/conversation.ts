// OpenCode's adapter of the conversation port: turns the rows of a session, as the reader helper's `opencode-rows` gives
// them, into the turns a chat view draws. This is the one file that knows the shapes of OpenCode's messages.
//
// Each line is one message, `{"id","type","seq","data","parts"}`, and starts at its `seq`, its position in the session. A
// `user` message starts a turn. An `assistant` message is one step of the model, its texts and tool calls being its parts. An
// `idle` message ends the turn and says how. A `synthetic` message is what OpenCode tells the model by itself; the one that
// tells a background sub-agent ended settles the call that started it. OpenCode writes a message again while its step
// runs, so a line of a position held already takes the place of the one before.
import {
  PlacedTurns,
  addValue,
  callItems,
  compactionNotice,
  firstFrom,
  interruptedNotice,
  isFields,
  isName,
  isWhole,
  nameOf,
  putInPlace,
  recordOfLine,
  textItem,
  type Fields,
  type ParseLine,
  type PlacedRow,
} from "@herdr-ade/agent-kit";
import type {
  AgentView,
  ConversationSource,
  FollowLine,
  TextPart,
  ToolCallItem,
  Turn,
  TurnItem,
} from "@herdr-ade/agent-port";
import { resultOf, toolViewOf } from "./tool-views.ts";

/** What the adapter can be given in place of its defaults. */
export type ConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: ParseLine;
};

/** The end of a sub-agent that worked in the background, as a `synthetic` message tells it. */
type AgentEnd = { agentId: string; state: "done" | "failed"; summary: string | null };

/** What one message adds to the conversation, read once when it arrives. */
type Row = PlacedRow & {
  /** The agent the person works with ("build", "plan") when the message names it. */
  readonly agent: string | undefined;
  readonly agentEnd: AgentEnd | undefined;
};

/** The agent OpenCode starts with, which is its ordinary mode. */
const ORDINARY_AGENT = "build";
/** The tags OpenCode puts around what a background sub-agent said last. */
const BACKGROUND_RESULT = /^<background-result [^\n]*>\n([\s\S]*?)\n?<\/background-result>\s*$/;

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});

function callItem(id: string, part: Fields): ToolCallItem[] {
  const state = fieldsOf(part.state);
  const [metadata, result] = [fieldsOf(state.metadata), resultOf(state)];
  const recorded = { callId: part.id, name: part.name, input: state.input };
  return callItems(id, recorded, (call) => toolViewOf({ ...call, metadata, result })).map((call) => ({
    ...call,
    result,
  }));
}

function partItems(messageId: string, part: unknown): TurnItem[] {
  if (!isFields(part) || !isFields(part.data)) return [];
  const id = `${messageId}:${String(part.ordinal)}`;
  if (part.data.type === "text") return textItem(id, part.data);
  return part.data.type === "tool" ? callItem(id, part.data) : [];
}

/** What a step that ended in an error leaves: a notice when the person stopped it, else what went wrong, as the agent's words. */
function errorItems(messageId: string, error: unknown): TurnItem[] {
  if (!isFields(error)) return [];
  const id = `${messageId}:error`;
  if (error.type === "aborted") return [interruptedNotice(id)];
  const message = nameOf(error.message);
  return message === undefined ? [] : [{ kind: "agent-text", id, body: [{ kind: "text", text: message }] }];
}

function personItems(id: string, data: Fields): TurnItem[] {
  const body: TextPart[] = [];
  addValue(body, data.text);
  return [{ kind: "person", id, body, images: [] }];
}

function agentEndOf(data: Fields): AgentEnd | undefined {
  const { source, childID, state } = fieldsOf(data.metadata);
  if (source !== "subagent" || !isName(childID)) return undefined;
  const said = typeof data.text === "string" ? BACKGROUND_RESULT.exec(data.text)?.[1] : undefined;
  return { agentId: childID, state: state === "completed" ? "done" : "failed", summary: nameOf(said) ?? null };
}

const compactionItems = (id: string, data: Fields): TurnItem[] =>
  data.status === "completed" ? [compactionNotice(id)] : [];

type Added = Partial<Pick<Row, "startsTurn" | "ends" | "agent" | "items" | "agentEnd">>;

function addedBy(id: string, type: unknown, data: Fields, parts: readonly unknown[]): Added {
  switch (type) {
    case "user":
      return { items: personItems(id, data), startsTurn: true, ends: false };
    case "assistant": {
      const items = [...parts.flatMap((part) => partItems(id, part)), ...errorItems(id, data.error)];
      return { items, ends: false, agent: nameOf(data.agent) };
    }
    case "idle":
      return { ends: true };
    case "compaction":
      return { items: compactionItems(id, data) };
    case "synthetic":
      return { agentEnd: agentEndOf(data) };
    default:
      return {};
  }
}

/** Reads a message; undefined for a line that names none. */
function readRow(line: Fields, seq: number): Row | undefined {
  if (!isName(line.id)) return undefined;
  const data = fieldsOf(line.data);
  const { created } = fieldsOf(data.time);
  const parts: readonly unknown[] = Array.isArray(line.parts) ? line.parts : [];
  const nothing = { startsTurn: false, ends: undefined, agent: undefined, items: [], agentEnd: undefined };
  return { seq, at: isWhole(created) ? created : null, ...nothing, ...addedBy(line.id, line.type, data, parts) };
}

const agentViewOf = (item: TurnItem): AgentView | undefined =>
  item.kind === "tool-call" && item.view.kind === "agent" ? item.view : undefined;

/** The position of a message that says something of a sub-agent: its end, or undefined where a call starts it. */
type AgentMark = { seq: number; end: AgentEnd | undefined };

const seqOfMark = ({ seq }: AgentMark): number => seq;

/**
 * OpenCode's conversation: holds what each message adds, in the order of their positions, and draws their turns.
 *
 * A message is read once each time it arrives, and only the turns that changed are drawn again (see `PlacedTurns`).
 */
export class OpenCodeConversation implements ConversationSource {
  private readonly parse: ParseLine;
  private readonly placed = new PlacedTurns<Row>((item, seq) => this.settled(item, seq));
  /** The calls that started or took up again each sub-agent and the ends told of it, in order. */
  private readonly marks = new Map<string, AgentMark[]>();
  /** OpenCode runs a line the person starts with an exclamation mark as a shell command. */
  readonly shellPrefix = "!";

  /** @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`. */
  constructor(options: ConversationOptions = {}) {
    this.parse = options.parse ?? ((text) => JSON.parse(text));
  }

  reset(lines: readonly FollowLine[]): void {
    this.placed.reset([]);
    this.marks.clear();
    this.take(lines);
  }

  append(lines: readonly FollowLine[]): void {
    this.take(lines);
  }

  prepend(lines: readonly FollowLine[]): void {
    this.take(lines);
  }

  turns(): readonly Turn[] {
    return this.placed.turns();
  }

  /** The agent the person works with, when it is not the one OpenCode starts with. */
  permissionLabel(): string | undefined {
    const rows = this.placed.rows();
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const agent = rows[index]?.agent;
      if (agent !== undefined) return agent === ORDINARY_AGENT ? undefined : agent;
    }
    return undefined;
  }

  private take(lines: readonly FollowLine[]): void {
    const read = lines.flatMap((line) => this.read(line) ?? []);
    this.placed.put(read);
    for (const row of read) this.note(row);
  }

  private read(line: FollowLine): Row | undefined {
    const record = recordOfLine(line.text, this.parse);
    return record === undefined ? undefined : readRow(record, line.start);
  }

  /** Marks what a message says of a sub-agent: that a call starts it, or its end, which settles that call. */
  private note(row: Row): void {
    for (const agentId of row.items.flatMap((item) => agentViewOf(item)?.agentId ?? []))
      this.mark(agentId, { seq: row.seq, end: undefined });
    if (row.agentEnd !== undefined) this.mark(row.agentEnd.agentId, { seq: row.seq, end: row.agentEnd });
  }

  /** Holds what a message says of a sub-agent; the call before it is drawn again, for its end may be another one now. */
  private mark(agentId: string, mark: AgentMark): void {
    const marks = this.marks.get(agentId) ?? [];
    this.marks.set(agentId, marks);
    putInPlace(marks, mark, seqOfMark);
    for (let index = firstFrom(marks, mark.seq, seqOfMark) - 1; index >= 0; index -= 1) {
      const before = marks[index];
      if (before === undefined || before.end !== undefined) continue;
      this.placed.touch(before.seq);
      return;
    }
  }

  /** The end told last of a sub-agent after the call at a position, before another call took it up again. */
  private endAfter(agentId: string, seq: number): AgentEnd | undefined {
    const marks = this.marks.get(agentId) ?? [];
    let end: AgentEnd | undefined;
    for (let index = firstFrom(marks, seq + 1, seqOfMark); index < marks.length; index += 1) {
      const mark = marks[index];
      if (mark?.end === undefined) break;
      end = mark.end;
    }
    return end;
  }

  /** A sub-agent's call with the end that was told after it; any other item as it is. */
  private settled(item: TurnItem, seq: number): TurnItem {
    const view = agentViewOf(item);
    if (item.kind !== "tool-call" || view?.agentId == null) return item;
    const end = this.endAfter(view.agentId, seq);
    return end === undefined ? item : { ...item, view: { ...view, state: end.state, summary: end.summary } };
  }
}
