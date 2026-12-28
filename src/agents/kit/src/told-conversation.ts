// The conversation of an agent that keeps each message at a numbered place, and tells what a call came to, and how a
// sub-agent ended, in messages of their own. Each is kept by the id of what it tells of and joined to the call when its turn
// is drawn, so a message that arrives costs its own turn and that of the call, however long the conversation is.
import type {
  ConversationSource,
  FollowLine,
  SubAgentState,
  ToolCallItem,
  Turn,
  TurnItem,
} from "@herdr-ade/agent-port";
import { AgentEnds } from "./agent-ends.ts";
import { AnsweredCalls } from "./answered-calls.ts";
import { PlacedTurns, type PlacedRow } from "./placed-turns.ts";
import { recordOfLine, type Fields, type ParseLine } from "./record-fields.ts";

/** How a sub-agent ended, and what it said last. */
export type AgentEnd = { readonly state: Exclude<SubAgentState, "running">; readonly summary: string | null };

/** What a message adds to the conversation. */
export type ToldRow<Outcome extends object> = PlacedRow & {
  /** What it tells of the calls asked before it. */
  readonly told: readonly { readonly callId: string; readonly outcome: Outcome }[];
  readonly agentEnds: readonly { readonly agentId: string; readonly end: AgentEnd }[];
};

/** How an agent's messages are read. */
export type MessageReader<Outcome extends object> = {
  /** What a message adds, by its record and its place. */
  entryOf(record: Fields, seq: number): ToldRow<Outcome>;
  /** A call with what is told of it. */
  settle(call: ToolCallItem, outcome: Outcome): ToolCallItem;
  /** The sub-agent a call started, by the name its end is told with; undefined for a call that started none. */
  startedBy(outcome: Outcome): string | undefined;
};

/** What such a conversation can be given in place of its defaults. */
export type ToldConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: ParseLine;
};

/**
 * Holds what each message adds, in the order of their places, and draws their turns.
 *
 * A message is read once each time it arrives, and only the turns that changed are drawn again (see `PlacedTurns`).
 */
export class ToldConversation<Outcome extends object> implements ConversationSource {
  private readonly reader: MessageReader<Outcome>;
  private readonly parse: ParseLine;
  private readonly answered: AnsweredCalls<Outcome>;
  private readonly placed = new PlacedTurns<PlacedRow>((item, seq) => this.settled(item, seq));
  private readonly agentEnds = new AgentEnds<AgentEnd>((seq) => this.placed.touch(seq));
  /** What is told of each call, by its id. */
  private readonly outcomes = new Map<string, Outcome>();
  /** Where each call was asked, by its id. */
  private readonly calls = new Map<string, number>();

  readonly shellPrefix = "!";

  /**
   * @param {MessageReader<Outcome>} reader - Reads the agent's messages.
   * @param {ToldConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`.
   */
  constructor(reader: MessageReader<Outcome>, options: ToldConversationOptions = {}) {
    this.reader = reader;
    this.parse = options.parse ?? ((text) => JSON.parse(text));
    this.answered = new AnsweredCalls((call, outcome) => reader.settle(call, outcome));
  }

  reset(lines: readonly FollowLine[]): void {
    this.placed.reset([]);
    this.agentEnds.clear();
    this.outcomes.clear();
    this.calls.clear();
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

  /** No message says which mode the agent asks the person in. */
  permissionLabel(): undefined {
    return undefined;
  }

  private take(lines: readonly FollowLine[]): void {
    const entries = lines.flatMap(({ text, start }) => {
      const record = recordOfLine(text, this.parse);
      return record === undefined ? [] : [this.reader.entryOf(record, start)];
    });
    this.placed.put(entries);
    for (const entry of entries) this.note(entry);
  }

  /** Keeps what a message says of calls, its own and those before it, and of sub-agents. */
  private note({ seq, items, told, agentEnds }: ToldRow<Outcome>): void {
    for (const item of items) if (item.kind === "tool-call") this.asked(item.callId, seq);
    for (const { callId, outcome } of told) this.tell(callId, outcome);
    for (const { agentId, end } of agentEnds) this.agentEnds.ended(agentId, seq, end);
  }

  private asked(callId: string, seq: number): void {
    this.calls.set(callId, seq);
    this.join(callId, seq);
  }

  private tell(callId: string, outcome: Outcome): void {
    this.outcomes.set(callId, outcome);
    const seq = this.calls.get(callId);
    if (seq === undefined) return;
    this.placed.touch(seq);
    this.join(callId, seq);
  }

  private startedBy(outcome: Outcome | undefined): string | undefined {
    return outcome === undefined ? undefined : this.reader.startedBy(outcome);
  }

  /** Tells which sub-agent a call started, once both the call and what is told of it are held. */
  private join(callId: string, seq: number): void {
    const agentId = this.startedBy(this.outcomes.get(callId));
    if (agentId !== undefined) this.agentEnds.started(agentId, seq);
  }

  /** A call with what is told of it; a sub-agent's, with how it ended. */
  private settled(item: TurnItem, seq: number): TurnItem {
    const outcome = item.kind === "tool-call" ? this.outcomes.get(item.callId) : undefined;
    if (item.kind !== "tool-call" || outcome === undefined) return item;
    const call = this.answered.of(item, outcome);
    const agentId = this.startedBy(outcome);
    if (call.view.kind !== "agent" || agentId === undefined) return call;
    const end = this.agentEnds.after(agentId, seq);
    return end === undefined ? call : { ...call, view: { ...call.view, ...end } };
  }
}
