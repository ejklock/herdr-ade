// goose's adapter of the conversation port: turns the messages of a session, as the reader helper's `goose-rows` gives them,
// into the turns a chat view draws. `records.ts` knows what a message says. A tool's result, and the end of a sub-agent, come
// in messages of their own; each is kept by the id of what it tells of and joined to the call when its turn is drawn, so
// a message that arrives costs its own turn and that of the call, however long the conversation is.
import {
  AgentEnds,
  AnsweredCalls,
  PlacedTurns,
  recordOfLine,
  type ParseLine,
  type PlacedRow,
} from "@herdr-ade/agent-kit";
import type { ConversationSource, FollowLine, ToolCallItem, Turn, TurnItem } from "@herdr-ade/agent-port";
import { entryOf, type AgentEnd, type Entry } from "./records.ts";
import { resultOf, startedBy, toolViewOf, type Outcome } from "./tool-views.ts";

/** What the adapter can be given in place of its defaults. */
export type ConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: ParseLine;
};

const readOutcome = (call: ToolCallItem, outcome: Outcome): ToolCallItem => {
  const result = resultOf(outcome);
  return { ...call, result, view: toolViewOf({ name: call.name, input: call.input, outcome, result }) };
};

/**
 * goose's conversation: holds what each message adds, in the order of their numbers, and draws their turns.
 *
 * A message is read once each time it arrives, and only the turns that changed are drawn again (see `PlacedTurns`).
 */
export class GooseConversation implements ConversationSource {
  private readonly parse: ParseLine;
  private readonly answered = new AnsweredCalls(readOutcome);
  private readonly placed = new PlacedTurns<PlacedRow>((item, seq) => this.settled(item, seq));
  private readonly agentEnds = new AgentEnds<AgentEnd>((seq) => this.placed.touch(seq));
  /** What is told of each call, by its id. */
  private readonly outcomes = new Map<string, Outcome>();
  /** Where each call was asked, by its id. */
  private readonly calls = new Map<string, number>();

  /** goose runs no command of the person's own, so its harness has the chat refuse one and nothing is put before it. */
  readonly shellPrefix = "!";

  /** @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`. */
  constructor(options: ConversationOptions = {}) {
    this.parse = options.parse ?? ((text) => JSON.parse(text));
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

  /** goose writes the mode it asks the person in nowhere a message is read from. */
  permissionLabel(): undefined {
    return undefined;
  }

  private take(lines: readonly FollowLine[]): void {
    const entries = lines.flatMap(({ text, start }) => {
      const record = recordOfLine(text, this.parse);
      return record === undefined ? [] : [entryOf(record, start)];
    });
    this.placed.put(entries);
    for (const entry of entries) this.note(entry);
  }

  /** Keeps what a message says of calls, its own and those before it, and of sub-agents. */
  private note({ seq, items, told, agentEnds }: Entry): void {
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

  /** Tells which sub-agent a call started, once both the call and what is told of it are held. */
  private join(callId: string, seq: number): void {
    const outcome = this.outcomes.get(callId);
    const agentId = outcome === undefined ? undefined : startedBy(outcome);
    if (agentId !== undefined) this.agentEnds.started(agentId, seq);
  }

  /** A call with what is told of it; a sub-agent's, with how it ended. */
  private settled(item: TurnItem, seq: number): TurnItem {
    const outcome = item.kind === "tool-call" ? this.outcomes.get(item.callId) : undefined;
    if (item.kind !== "tool-call" || outcome === undefined) return item;
    const call = this.answered.of(item, outcome);
    if (call.view.kind !== "agent" || call.view.agentId === null) return call;
    const end = this.agentEnds.after(call.view.agentId, seq);
    return end === undefined ? call : { ...call, view: { ...call.view, ...end } };
  }
}
