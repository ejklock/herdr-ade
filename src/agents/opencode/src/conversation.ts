// OpenCode's adapter of the conversation port: turns the rows of a session, as the reader helper's `opencode-rows` gives
// them, into the turns a chat view draws. This is the one file that knows the shapes of OpenCode's messages.
//
// Each line is one message, `{"id","type","seq","data","parts"}`, and starts at its `seq`, its position in the session. A
// `user` message starts a turn. An `assistant` message is one step of the model, its texts and tool calls being its parts. An
// `idle` message ends the turn and says how. A `synthetic` message is what OpenCode tells the model by itself; the one that
// tells a background sub-agent ended settles the call that started it. OpenCode writes a message again while its step
// runs, so a line of a position held already takes the place of the one before.
import {
  TurnDrafts,
  addValue,
  isFields,
  isName,
  isWhole,
  nameOf,
  reviveInput,
  textItem,
  type AgentView,
  type ConversationSource,
  type Fields,
  type FollowLine,
  type NoticeItem,
  type TextPart,
  type ToolCallItem,
  type Turn,
  type TurnItem,
} from "@herdr-ade/agent-port";
import { resultOf, toolViewOf } from "./tool-views.ts";

/** What the adapter can be given in place of its defaults. */
export type ConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: (text: string) => unknown;
};

/** The end of a sub-agent that worked in the background, as a `synthetic` message tells it. */
type AgentEnd = { agentId: string; state: "done" | "failed"; summary: string | null };

/** What one message adds to the conversation, read once when it arrives. */
type Row = {
  seq: number;
  at: number | null;
  startsTurn: boolean;
  /** True for the message that ends a turn, false for one that goes on with it, undefined for one that says neither. */
  ends: boolean | undefined;
  /** The agent the person works with ("build", "plan") when the message names it. */
  agent: string | undefined;
  items: readonly TurnItem[];
  agentEnd: AgentEnd | undefined;
};

const COMPACTION_TEXT = "Conversation compacted";
const INTERRUPTED_TEXT = "Interrupted";
/** The agent OpenCode starts with, which is its ordinary mode. */
const ORDINARY_AGENT = "build";
/** The tags OpenCode puts around what a background sub-agent said last. */
const BACKGROUND_RESULT = /^<background-result [^\n]*>\n([\s\S]*?)\n?<\/background-result>\s*$/;

const fieldsOf = (value: unknown): Fields => (isFields(value) ? value : {});

function callItem(id: string, part: Fields): ToolCallItem[] {
  if (!isName(part.id) || !isName(part.name)) return [];
  const state = fieldsOf(part.state);
  const input = fieldsOf(reviveInput(state.input));
  const result = resultOf(state);
  const view = toolViewOf({ name: part.name, input, metadata: fieldsOf(state.metadata), result });
  return [{ kind: "tool-call", id, callId: part.id, name: part.name, input, result, view }];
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
  if (error.type === "aborted")
    return [{ kind: "notice", id, reason: "interrupted", text: INTERRUPTED_TEXT } satisfies NoticeItem];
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
  data.status === "completed" ? [{ kind: "notice", id, reason: "compaction", text: COMPACTION_TEXT }] : [];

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

/** The index of the first of some positions in order that is not below one. */
function firstFrom<Entry>(entries: readonly Entry[], seq: number, seqOf: (entry: Entry) => number): number {
  let [low, high] = [0, entries.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    const entry = entries[middle];
    if (entry !== undefined && seqOf(entry) < seq) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Puts an entry in its place among entries in order, or in the place of the one with its position. */
function put<Entry>(entries: Entry[], entry: Entry, seqOf: (entry: Entry) => number): void {
  const index = firstFrom(entries, seqOf(entry), seqOf);
  const held = entries[index];
  entries.splice(index, held !== undefined && seqOf(held) === seqOf(entry) ? 1 : 0, entry);
}

const seqOfRow = ({ seq }: Row): number => seq;

/** The position of a message that says something of a sub-agent: its end, or undefined where a call starts it. */
type AgentMark = { seq: number; end: AgentEnd | undefined };

const seqOfMark = ({ seq }: AgentMark): number => seq;

/** A turn drawn and the position of its first message. */
type Drawn = { from: number; turn: Turn };

/**
 * OpenCode's conversation: holds what each message adds, in the order of their positions, and draws their turns.
 *
 * A message is read once each time it arrives. Drawing builds again only the turns that hold a message that arrived since
 * the last draw, found by a binary search; every other turn stays the same object. A message at the end, which is what a
 * running turn brings, costs that turn and no more, however long the conversation is.
 */
export class OpenCodeConversation implements ConversationSource {
  private readonly parse: (text: string) => unknown;
  private rows: Row[] = [];
  private drawn: Drawn[] = [];
  private given: readonly Turn[] = [];
  /** The positions the messages that arrived since the last draw lie between; undefined when none did. */
  private changed: { from: number; to: number } | undefined;
  /** The calls that started or took up again each sub-agent and the ends told of it, in order. */
  private readonly marks = new Map<string, AgentMark[]>();
  /** OpenCode runs a line the person starts with an exclamation mark as a shell command. */
  readonly shellPrefix = "!";

  /** @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`. */
  constructor(options: ConversationOptions = {}) {
    this.parse = options.parse ?? ((text) => JSON.parse(text));
  }

  reset(lines: readonly FollowLine[]): void {
    this.rows = [];
    this.drawn = [];
    this.marks.clear();
    this.changed = undefined;
    this.given = [];
    this.take(lines);
  }

  append(lines: readonly FollowLine[]): void {
    this.take(lines);
  }

  prepend(lines: readonly FollowLine[]): void {
    this.take(lines);
  }

  turns(): readonly Turn[] {
    if (this.changed === undefined) return this.given;
    this.redraw(this.changed);
    this.changed = undefined;
    this.given = this.drawn.map(({ turn }) => turn);
    return this.given;
  }

  /** The agent the person works with, when it is not the one OpenCode starts with. */
  permissionLabel(): string | undefined {
    for (let index = this.rows.length - 1; index >= 0; index -= 1) {
      const agent = this.rows[index]?.agent;
      if (agent !== undefined) return agent === ORDINARY_AGENT ? undefined : agent;
    }
    return undefined;
  }

  private take(lines: readonly FollowLine[]): void {
    const read = lines.flatMap((line) => this.read(line) ?? []);
    // A page that lies wholly before what is held goes in front in one step.
    if ((read.at(-1)?.seq ?? 0) < (this.rows[0]?.seq ?? 0)) this.rows = [...read, ...this.rows];
    else for (const row of read) put(this.rows, row, seqOfRow);
    for (const row of read) this.note(row);
  }

  private read(line: FollowLine): Row | undefined {
    try {
      const value = this.parse(line.text);
      return isFields(value) ? readRow(value, line.start) : undefined;
    } catch {
      return undefined;
    }
  }

  /** Marks what a message changes: its own turn and, for a sub-agent's end, the turn of the call it settles. */
  private note(row: Row): void {
    this.touch(row.seq);
    for (const agentId of row.items.flatMap((item) => agentViewOf(item)?.agentId ?? []))
      this.mark(agentId, { seq: row.seq, end: undefined });
    if (row.agentEnd !== undefined) this.mark(row.agentEnd.agentId, { seq: row.seq, end: row.agentEnd });
  }

  /** Holds what a message says of a sub-agent; the call before it is drawn again, for its end may be another one now. */
  private mark(agentId: string, mark: AgentMark): void {
    const marks = this.marks.get(agentId) ?? [];
    this.marks.set(agentId, marks);
    put(marks, mark, seqOfMark);
    for (let index = firstFrom(marks, mark.seq, seqOfMark) - 1; index >= 0; index -= 1) {
      const before = marks[index];
      if (before === undefined || before.end !== undefined) continue;
      this.touch(before.seq);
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

  private touch(seq: number): void {
    const { from, to } = this.changed ?? { from: seq, to: seq };
    this.changed = { from: Math.min(from, seq), to: Math.max(to, seq) };
  }

  /** Draws again the turns that hold a position of the range, or come to hold it; the others stay. */
  private redraw({ from, to }: { from: number; to: number }): void {
    const seqOf = ({ from: seq }: Drawn): number => seq;
    const first = firstFrom(this.drawn, from + 1, seqOf) - 1;
    let after = firstFrom(this.drawn, to + 1, seqOf);
    // A turn that has no message of the person's yet is joined by what comes in front of it.
    const next = this.drawn[after];
    if (first < 0 && next !== undefined && !this.startsTurn(next.from)) after += 1;
    const [begin, end] = [this.drawn[first], this.drawn[after]];
    const rows = this.rows.slice(
      begin === undefined ? 0 : this.indexOf(begin.from),
      end === undefined ? this.rows.length : this.indexOf(end.from),
    );
    const kept = Math.max(first, 0);
    this.drawn.splice(kept, after - kept, ...this.draw(rows, end === undefined));
  }

  private indexOf(seq: number): number {
    return firstFrom(this.rows, seq, seqOfRow);
  }

  private startsTurn(seq: number): boolean {
    return this.rows[this.indexOf(seq)]?.startsTurn === true;
  }

  /** The turns of some messages; `last` when nothing follows them, so the last turn may still run. */
  private draw(rows: readonly Row[], last: boolean): Drawn[] {
    const drafts = new TurnDrafts(({ ended }) => ended || !last);
    const starts: number[] = [];
    for (const row of rows) {
      for (const item of row.items) {
        if (starts.length === 0 || item.kind === "person") starts.push(row.seq);
        drafts.add(this.settled(item, row.seq), row.at);
      }
      drafts.touch(row.at, row.ends);
    }
    return drafts.turns().map((turn, index) => ({ from: starts[index] ?? 0, turn }));
  }

  /** A sub-agent's call with the end that was told after it; any other item as it is. */
  private settled(item: TurnItem, seq: number): TurnItem {
    const view = agentViewOf(item);
    if (item.kind !== "tool-call" || view?.agentId == null) return item;
    const end = this.endAfter(view.agentId, seq);
    return end === undefined ? item : { ...item, view: { ...view, state: end.state, summary: end.summary } };
  }
}
