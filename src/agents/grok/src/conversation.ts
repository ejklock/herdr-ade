// Grok's adapter of the conversation port: turns the lines of a session's file into the turns a chat view draws. `records.ts`
// knows what a line says. A line after the last one joins what is drawn at a cost that does not grow with the lines held; an
// earlier page, and the person going back to an earlier message, have the turns put together again from what was read.
import { AnsweredCalls, TurnDrafts, recordOfLine, type ItemPlace, type ParseLine } from "@herdr-ade/agent-kit";
import type { ConversationSource, FollowLine, PersonItem, ToolCallItem, Turn } from "@herdr-ade/agent-port";
import { entryOf, type Entry } from "./records.ts";
import { backgroundAgentOf, resultOf, toolViewOf, type Outcome } from "./tool-views.ts";

/** What the adapter can be given in place of its defaults. */
export type ConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: ParseLine;
};

type HeldCall = { call: ToolCallItem; place: ItemPlace; outcome: Outcome };

const STOPPED: Outcome = { stopped: true };

const readOutcome = (call: ToolCallItem, outcome: Outcome): ToolCallItem => {
  const result = resultOf(outcome);
  return { ...call, result, view: toolViewOf({ name: call.name, input: call.input, outcome, result }) };
};

/** The turns of the lines of a session, added in the order they were written. */
class DrawnTurns {
  private readonly answered: AnsweredCalls<Outcome>;
  private readonly drafts = new TurnDrafts(({ ended }) => ended);
  private readonly calls = new Map<string, HeldCall>();
  /** The calls not yet told to have ended. */
  private readonly open = new Set<string>();
  /** The call that started each sub-agent of the background, by the sub-agent's id. */
  private readonly agents = new Map<string, string>();
  /** The last message of the person, whose other parts may follow. */
  private said: { prompt: number | undefined; item: PersonItem; place: ItemPlace } | undefined;
  /** Whether the last turn was told to end. */
  private over = false;
  /** Whether what is told is of a command the person ran after the turn ended, which is no time the agent worked. */
  private aside = false;

  constructor(entries: readonly Entry[], answered: AnsweredCalls<Outcome>) {
    this.answered = answered;
    for (const entry of entries) this.add(entry);
  }

  turns(): readonly Turn[] {
    return this.drafts.turns();
  }

  add(entry: Entry): void {
    if (entry.byHand) this.aside = this.over;
    for (const item of entry.items) {
      if (item.kind === "person") this.say(item, entry);
      else this.hold(item, entry.at);
    }
    if (entry.told !== undefined) this.tell(entry.told.callId, entry.told.outcome);
    if (entry.agent !== undefined) this.tell(this.agents.get(entry.agent.agentId), entry.agent.outcome);
    if (entry.ends) this.stopOpen();
    this.time(entry);
  }

  /** Moves the end of the turn to the entry. How a sub-agent of the background went is told after it, and does not. */
  private time({ at, ends, items, told }: Entry): void {
    if (!ends && items.length === 0 && told === undefined) return;
    if (!this.aside) {
      this.drafts.touch(at, ends);
      this.over = ends;
    }
    if (ends) this.aside = false;
  }

  /** Adds what the person said, or the next part of it to what they said already. */
  private say(item: PersonItem, { at, prompt }: Entry): void {
    const { said } = this;
    if (said === undefined || prompt === undefined || said.prompt !== prompt) {
      this.said = { prompt, item, place: this.drafts.add(item, at) };
      this.aside = false;
      return;
    }
    said.item = {
      ...said.item,
      body: [...said.item.body, ...item.body],
      images: [...said.item.images, ...item.images],
    };
    this.drafts.replace(said.place, said.item);
  }

  private hold(item: Exclude<Entry["items"][number], PersonItem>, at: number | null): void {
    const place = this.drafts.add(item, at);
    if (item.kind !== "tool-call") return;
    this.calls.set(item.callId, { call: item, place, outcome: {} });
    this.open.add(item.callId);
  }

  private tell(callId: string | undefined, outcome: Outcome): void {
    const held = callId === undefined ? undefined : this.calls.get(callId);
    if (callId === undefined || held === undefined) return;
    held.outcome = { ...held.outcome, ...outcome };
    this.drafts.replace(held.place, this.answered.of(held.call, held.outcome));
    this.open.delete(callId);
    const agentId = outcome.ended && backgroundAgentOf(outcome.ended);
    if (agentId !== undefined) this.agents.set(agentId, callId);
  }

  /** What had not ended when its turn did never will. */
  private stopOpen(): void {
    for (const callId of this.open) this.tell(callId, STOPPED);
  }
}

/** Leaves out the message the person went back to and all after it; `messages` has where each one starts, by its number. */
function goBack(kept: Entry[], messages: Map<number, number>, backTo: number): void {
  // A message that is not held lies before everything that is.
  kept.length = messages.get(backTo) ?? 0;
  for (const number of messages.keys()) if (number >= backTo) messages.delete(number);
}

/** The entries that still stand after each time the person went back. */
function standing(entries: readonly Entry[]): Entry[] {
  const kept: Entry[] = [];
  const messages = new Map<number, number>();
  for (const entry of entries) {
    const { backTo, prompt } = entry;
    if (backTo !== undefined) goBack(kept, messages, backTo);
    else {
      if (prompt !== undefined && !messages.has(prompt)) messages.set(prompt, kept.length);
      kept.push(entry);
    }
  }
  return kept;
}

/**
 * Grok's conversation: holds what each line adds and draws it.
 *
 * Each line is read once, when it first arrives; one held already, by its place in the file, is skipped without being read.
 */
export class GrokConversation implements ConversationSource {
  private readonly parse: ParseLine;
  private readonly answered = new AnsweredCalls(readOutcome);
  private entries: Entry[] = [];
  /** The part of the file held, by byte offset. */
  private held = { from: 0, to: 0 };
  private drawn: DrawnTurns | undefined;
  private mode: { start: number; words: string | undefined } | undefined;
  /**
   * Grok shows an exclamation mark before a shell command. Typed into the empty prompt it opens its shell mode; pasted with
   * the command, as `hc send` does, it is part of a message to the model.
   */
  readonly shellPrefix = "!";

  /** @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`. */
  constructor(options: ConversationOptions = {}) {
    this.parse = options.parse ?? ((text) => JSON.parse(text));
  }

  reset(lines: readonly FollowLine[]): void {
    this.held = { from: lines[0]?.start ?? 0, to: lines.at(-1)?.end ?? 0 };
    this.mode = undefined;
    this.drawn = undefined;
    this.entries = this.read(lines);
  }

  append(lines: readonly FollowLine[]): void {
    const added = this.read(lines.filter((line) => line.start >= this.held.to));
    this.held.to = Math.max(this.held.to, lines.at(-1)?.end ?? 0);
    for (const entry of added) this.entries.push(entry);
    if (added.some((entry) => entry.backTo !== undefined)) this.drawn = undefined;
    else for (const entry of added) this.drawn?.add(entry);
  }

  prepend(lines: readonly FollowLine[]): void {
    const added = this.read(lines.filter((line) => line.start < this.held.from));
    this.held.from = Math.min(this.held.from, lines[0]?.start ?? this.held.from);
    if (added.length === 0) return;
    this.entries = [...added, ...this.entries];
    this.drawn = undefined;
  }

  turns(): readonly Turn[] {
    this.drawn ??= new DrawnTurns(standing(this.entries), this.answered);
    return this.drawn.turns();
  }

  /** The mode Grok works in, as `plan`; nothing for the one it starts in. */
  permissionLabel(): string | undefined {
    return this.mode?.words;
  }

  private read(lines: readonly FollowLine[]): Entry[] {
    return lines.flatMap(({ text, start }) => {
      const record = recordOfLine(text, this.parse);
      const entry = record && entryOf(record, start);
      if (entry === undefined) return [];
      if (entry.mode === undefined) return [entry];
      if (start >= (this.mode?.start ?? 0)) this.mode = { start, words: entry.mode.words };
      return [];
    });
  }
}
