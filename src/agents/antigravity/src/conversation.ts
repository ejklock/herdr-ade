// Antigravity CLI's adapter of the conversation port: turns the lines of a conversation's file into the turns a chat view
// draws. `records.ts` knows what a line says. A line after the last one joins what is drawn at a cost that does not grow with
// the lines held; an earlier page, and the person going back in the conversation, have the turns put together again from what
// was read.
import {
  AnsweredCalls,
  TurnDrafts,
  firstFrom,
  interruptedNotice,
  putInPlace,
  recordOfLine,
  type ItemPlace,
  type ParseLine,
} from "@herdr-ade/agent-kit";
import type { ConversationSource, FollowLine, ToolCallItem, Turn } from "@herdr-ade/agent-port";
import { entryOf, type Entry } from "./records.ts";
import { agentIdOf, resultOf, toolViewOf, type Outcome } from "./tool-views.ts";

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

const stepOf = ({ step }: Entry): number => step;

/** The turns of the steps of a conversation, added in their order. */
class DrawnTurns {
  private readonly answered: AnsweredCalls<Outcome>;
  private readonly drafts = new TurnDrafts(({ ended }) => ended);
  /** The calls, by the step that answers each. */
  private readonly calls = new Map<number, HeldCall>();
  /** The steps of the calls nothing answered yet. */
  private readonly open = new Set<number>();
  /** The step that started each sub-agent, by the sub-agent's id. */
  private readonly agents = new Map<string, number>();
  /** Whether the last turn was told to have been stopped. */
  private wasStopped = false;

  constructor(entries: readonly Entry[], answered: AnsweredCalls<Outcome>) {
    this.answered = answered;
    for (const entry of entries) this.add(entry);
  }

  turns(): readonly Turn[] {
    return this.drafts.turns();
  }

  add(entry: Entry): void {
    const { step, at, items, ends, answer, task, agent } = entry;
    this.hold(entry);
    if (answer !== undefined) this.tell(step, answer);
    if (task !== undefined) this.tell(task.step, task.outcome);
    if (agent !== undefined) this.tell(this.agents.get(agent.id), agent.outcome);
    if (answer?.stopped === true) this.stop(entry);
    else if (answer !== undefined || items.length > 0) this.drafts.touch(at, ends);
  }

  /** Holds what the step draws. The calls it makes are answered by the steps after it, in their order. */
  private hold({ step, at, items }: Entry): void {
    let answeredAt = step;
    for (const item of items) {
      if (item.kind === "person") this.begin();
      const place = this.drafts.add(item, at);
      if (item.kind !== "tool-call") continue;
      answeredAt += 1;
      this.calls.set(answeredAt, { call: item, place, outcome: {} });
      this.open.add(answeredAt);
    }
  }

  /** What was not answered before the person's next message never will be, as after agy was ended. */
  private begin(): void {
    for (const step of this.open) this.tell(step, STOPPED);
    this.wasStopped = false;
  }

  /** Ends the turn as stopped; of several calls stopped at once each is told, and the turn says it once. */
  private stop({ step, at }: Entry): void {
    if (!this.wasStopped) this.drafts.add(interruptedNotice(`stopped:${step}`), at);
    this.wasStopped = true;
    this.drafts.touch(at, true);
  }

  private tell(step: number | undefined, outcome: Outcome): void {
    const held = step === undefined ? undefined : this.calls.get(step);
    if (step === undefined || held === undefined) return;
    held.outcome = { ...held.outcome, ...outcome };
    this.drafts.replace(held.place, this.answered.of(held.call, held.outcome));
    this.open.delete(step);
    const agentId = agentIdOf(held.call.name, outcome);
    if (agentId !== undefined) this.agents.set(agentId, step);
  }
}

/**
 * Antigravity's conversation: holds what each line adds and draws it.
 *
 * Each line is read once, when it first arrives; one held already, by its place in the file, is skipped without being read.
 */
export class AntigravityConversation implements ConversationSource {
  private readonly parse: ParseLine;
  private readonly answered = new AnsweredCalls(readOutcome);
  /** The steps that stand, in their order. */
  private entries: Entry[] = [];
  /** The part of the file held, by byte offset. */
  private held = { from: 0, to: 0 };
  private drawn: DrawnTurns | undefined;
  /**
   * Antigravity takes a line as a shell command when an exclamation mark is typed in front of it. Pasted with the command, as
   * `hc send` does, it is part of a message to the model.
   */
  readonly shellPrefix = "!";

  /** @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`. */
  constructor(options: ConversationOptions = {}) {
    this.parse = options.parse ?? ((text) => JSON.parse(text));
  }

  reset(lines: readonly FollowLine[]): void {
    this.held = { from: lines[0]?.start ?? 0, to: lines.at(-1)?.end ?? 0 };
    this.entries = [];
    this.drawn = undefined;
    this.take(this.read(lines));
  }

  append(lines: readonly FollowLine[]): void {
    const added = this.read(lines.filter((line) => line.start >= this.held.to));
    this.held.to = Math.max(this.held.to, lines.at(-1)?.end ?? 0);
    this.take(added);
  }

  prepend(lines: readonly FollowLine[]): void {
    const added = this.read(lines.filter((line) => line.start < this.held.from));
    this.held.from = Math.min(this.held.from, lines[0]?.start ?? this.held.from);
    if (added.length === 0) return;
    const after = this.entries;
    this.entries = [];
    this.drawn = undefined;
    this.take([...added, ...after]);
  }

  turns(): readonly Turn[] {
    this.drawn ??= new DrawnTurns(this.entries, this.answered);
    return this.drawn.turns();
  }

  /** Antigravity writes its approval mode in no line. */
  permissionLabel(): string | undefined {
    return undefined;
  }

  private read(lines: readonly FollowLine[]): Entry[] {
    return lines.flatMap(({ text, start }) => {
      const record = recordOfLine(text, this.parse);
      return (record && entryOf(record, start)) ?? [];
    });
  }

  private take(entries: readonly Entry[]): void {
    for (const entry of entries) {
      if (entry.step > (this.entries.at(-1)?.step ?? -1)) {
        this.entries.push(entry);
        this.drawn?.add(entry);
      } else {
        this.takeAgain(entry);
        this.drawn = undefined;
      }
    }
  }

  /**
   * Takes a step whose number was passed already: the person went back in the conversation, which takes back the step that had
   * the number and all after it. Only what a call came to goes in its own place, as calls made at once may end in any order.
   */
  private takeAgain(entry: Entry): void {
    if (entry.answer === undefined || entry.items.length > 0) {
      this.entries.length = firstFrom(this.entries, entry.step, stepOf);
      this.entries.push(entry);
    } else putInPlace(this.entries, entry, stepOf);
  }
}
