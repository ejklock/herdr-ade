// Kimi Code's adapter of the conversation port: turns the lines of a session's file into the turns a chat view draws.
// `records.ts` knows what a line says. A line after the last one joins what is drawn at a cost that does not grow with the
// lines held; an earlier page, and a turn taken back, have the turns put together again from what was read.
import { AnsweredCalls, TurnDrafts, recordOfLine, type ItemPlace, type ParseLine } from "@herdr-ade/agent-kit";
import type { ConversationSource, FollowLine, ToolCallItem, Turn, TurnItem } from "@herdr-ade/agent-port";
import { entryOf, isToRead, type Entry, type Mode } from "./records.ts";
import { resultOf, toolViewOf, type Outcome } from "./tool-views.ts";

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
  /** The call that started each sub-agent, by the sub-agent's id. */
  private readonly agents = new Map<string, string>();
  /** The command the person ran last. */
  private byHand: string | undefined;
  private isEmpty = true;

  constructor(entries: readonly Entry[], answered: AnsweredCalls<Outcome>) {
    this.answered = answered;
    for (const entry of entries) this.add(entry);
  }

  turns(): readonly Turn[] {
    return this.drafts.turns();
  }

  add(entry: Entry): void {
    const { items, at, told, ends, aside = false } = entry;
    // One before anything was said is a turn of its own, over as soon as it is told.
    const isOver = ends || (aside && this.isEmpty);
    for (const item of items) this.hold(item, at, aside);
    this.tellCalls(entry);
    if (ends) this.stopOpen();
    // How a sub-agent of the background went is told after the turn, and does not move its end.
    const isOfTheTurn = !aside && (items.length > 0 || told !== undefined);
    if (isOver || isOfTheTurn) this.drafts.touch(at, isOver);
  }

  /** What an entry says of a call held already, or of the sub-agent it started. */
  private tellCalls({ told, started, agent }: Entry): void {
    if (told !== undefined) this.tell(told.callId ?? this.byHand, told.outcome);
    if (started !== undefined) this.agents.set(started.agentId, started.callId);
    if (agent !== undefined) this.tell(this.agents.get(agent.agentId), agent.outcome);
  }

  /** Adds an item; a call the person was asked to allow takes the place it had while they were asked. */
  private hold(item: TurnItem, at: number | null, aside: boolean): void {
    const asked = item.kind === "tool-call" ? this.calls.get(item.callId) : undefined;
    if (item.kind === "tool-call" && asked !== undefined) {
      asked.call = { ...item, id: asked.call.id };
      this.draw(asked);
      return;
    }
    const place = this.drafts.add(item, at);
    if (!aside) this.isEmpty = false;
    if (item.kind !== "tool-call") return;
    this.calls.set(item.callId, { call: item, place, outcome: {} });
    if (aside) this.byHand = item.callId;
    else this.open.add(item.callId);
  }

  private draw({ call, place, outcome }: HeldCall): void {
    this.drafts.replace(place, this.answered.of(call, outcome));
  }

  private tell(callId: string | undefined, outcome: Outcome): void {
    const held = callId === undefined ? undefined : this.calls.get(callId);
    if (callId === undefined || held === undefined) return;
    held.outcome = { ...held.outcome, ...outcome };
    this.draw(held);
    if (outcome.ended !== undefined || outcome.stopped === true) this.open.delete(callId);
  }

  /** What had not ended when its turn did never will. */
  private stopOpen(): void {
    for (const callId of this.open) this.tell(callId, STOPPED);
  }
}

/** Leaves out the last `count` messages of the person and all after the first of them, or everything when fewer are held. */
function takeBack(kept: Entry[], count: number): void {
  let left = count;
  let at = kept.length;
  while (left > 0 && at > 0) {
    at -= 1;
    if (kept[at]?.asks === true) left -= 1;
  }
  kept.length = at;
}

/** The entries that still stand after each time the person took turns back; each entry is looked at twice at most. */
function standing(entries: readonly Entry[]): Entry[] {
  const kept: Entry[] = [];
  for (const entry of entries) {
    if (entry.takesBack === undefined) kept.push(entry);
    else takeBack(kept, entry.takesBack);
  }
  return kept;
}

/**
 * Kimi Code's conversation: holds what each line adds and draws it.
 *
 * Each line is read once, when it first arrives; one held already, by its place in the file, is skipped without being read.
 */
export class KimiConversation implements ConversationSource {
  private readonly parse: ParseLine;
  private readonly answered = new AnsweredCalls(readOutcome);
  private entries: Entry[] = [];
  /** The part of the file held, by byte offset. */
  private held = { from: 0, to: 0 };
  private drawn: DrawnTurns | undefined;
  private modes = new Map<Mode["of"], { start: number; words: string | undefined }>();
  /** An exclamation mark before a command, typed or pasted, has Kimi run it as the person's own. Measured on 2.11.1. */
  readonly shellPrefix = "!";

  /** @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`. */
  constructor(options: ConversationOptions = {}) {
    this.parse = options.parse ?? ((text) => JSON.parse(text));
  }

  reset(lines: readonly FollowLine[]): void {
    this.held = { from: lines[0]?.start ?? 0, to: lines.at(-1)?.end ?? 0 };
    this.modes = new Map();
    this.drawn = undefined;
    this.entries = this.read(lines);
  }

  append(lines: readonly FollowLine[]): void {
    const added = this.read(lines.filter((line) => line.start >= this.held.to));
    this.held.to = Math.max(this.held.to, lines.at(-1)?.end ?? 0);
    for (const entry of added) this.entries.push(entry);
    if (added.some((entry) => entry.takesBack !== undefined)) this.drawn = undefined;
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

  /** That Kimi only plans, else what it shows of the mode it runs tools in; nothing for the one it starts in. */
  permissionLabel(): string | undefined {
    return this.modes.get("plan")?.words ?? this.modes.get("permission")?.words;
  }

  private read(lines: readonly FollowLine[]): Entry[] {
    return lines.flatMap(({ text, start }) => {
      const record = isToRead(text) ? recordOfLine(text, this.parse) : undefined;
      const entry = record && entryOf(record, start);
      if (entry?.mode === undefined) return entry === undefined ? [] : [entry];
      const { of, words } = entry.mode;
      if (start >= (this.modes.get(of)?.start ?? 0)) this.modes.set(of, { start, words });
      return [];
    });
  }
}
