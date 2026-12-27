// Copilot CLI's adapter of the conversation port: turns the lines of a session's file into the turns a chat view draws.
// `records.ts` knows what a line says. What is told of a call after it was asked is kept by the call's id and joined to it when
// its turn is drawn, so a line that arrives costs its own turn and that of its call, however long the conversation is.
import { AnsweredCalls, PlacedTurns, recordOfLine, type ParseLine, type PlacedRow } from "@herdr-ade/agent-kit";
import type { ConversationSource, FollowLine, ToolCallItem, Turn, TurnItem } from "@herdr-ade/agent-port";
import { entryOf, type Entry, type Mode } from "./records.ts";
import { resultOf, toolViewOf, type Outcome } from "./tool-views.ts";

/** What the adapter can be given in place of its defaults. */
export type ConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: ParseLine;
};

const readOutcome = (call: ToolCallItem, outcome: Outcome): ToolCallItem => {
  const result = resultOf(outcome);
  return { ...call, result, view: toolViewOf({ name: call.name, input: call.input, outcome, result }) };
};

const STOPPED: Outcome = { stopped: true };

/**
 * Copilot's conversation: holds what each line adds and draws it.
 *
 * Each line is read once, when it first arrives; one held already, by its place in the file, is skipped without being read.
 */
export class CopilotConversation implements ConversationSource {
  private readonly parse: ParseLine;
  private readonly answered = new AnsweredCalls(readOutcome);
  private readonly placed = new PlacedTurns((item, seq) => this.settled(item, seq));
  /** What is told of each call, by its id. */
  private readonly outcomes = new Map<string, Outcome>();
  /** Where each call was asked, by its id. */
  private readonly calls = new Map<string, number>();
  /** The calls not yet told to have ended. */
  private readonly open = new Set<string>();
  /** The place of the last line that stopped what ran. */
  private lastStop = -1;
  private readonly modes = new Map<Mode["part"], { at: number; words: string | undefined }>();
  /** The part of the file held, by byte offset. */
  private held = { from: 0, to: 0 };
  /** Copilot runs a line the person starts with an exclamation mark as a shell command. */
  readonly shellPrefix = "!";

  /** @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`. */
  constructor(options: ConversationOptions = {}) {
    this.parse = options.parse ?? ((text) => JSON.parse(text));
  }

  reset(lines: readonly FollowLine[]): void {
    this.outcomes.clear();
    this.calls.clear();
    this.open.clear();
    this.modes.clear();
    this.lastStop = -1;
    this.held = { from: lines[0]?.start ?? 0, to: lines.at(-1)?.end ?? 0 };
    this.placed.reset(this.take(lines));
  }

  append(lines: readonly FollowLine[]): void {
    const rows = this.take(lines.filter((line) => line.start >= this.held.to));
    this.held.to = Math.max(this.held.to, lines.at(-1)?.end ?? 0);
    this.placed.put(rows);
  }

  prepend(lines: readonly FollowLine[]): void {
    const rows = this.take(lines.filter((line) => line.start < this.held.from).reverse(), true).reverse();
    this.held.from = Math.min(this.held.from, lines[0]?.start ?? this.held.from);
    this.placed.put(rows);
  }

  turns(): readonly Turn[] {
    return this.placed.turns();
  }

  /** The mode and what is allowed without asking, as Copilot shows them below its input. */
  permissionLabel(): string | undefined {
    const words = [this.modes.get("mode")?.words, this.modes.get("permissions")?.words];
    return words.filter((each) => each !== undefined).join(" · ") || undefined;
  }

  /** Reads lines and keeps what they tell; answers the rows they add. Ones `before` those held come last first. */
  private take(lines: readonly FollowLine[], before = false): PlacedRow[] {
    return lines.flatMap(({ text, start }) => {
      const record = recordOfLine(text, this.parse);
      const entry = record && entryOf(record, start);
      return entry === undefined ? [] : this.keep(entry, start, before);
    });
  }

  private keep({ row, told, stops, mode }: Entry, start: number, before: boolean): PlacedRow[] {
    if (told !== undefined) this.tell(told.callId, told.outcome, before);
    if (stops) this.stop(start, before);
    if (mode !== undefined && start >= (this.modes.get(mode.part)?.at ?? 0))
      this.modes.set(mode.part, { at: start, words: mode.words });
    for (const item of row?.items ?? []) if (item.kind === "tool-call") this.ask(item, start);
    return row === undefined ? [] : [row];
  }

  private ask({ callId, result }: ToolCallItem, start: number): void {
    this.calls.set(callId, start);
    if (result === null && this.outcomes.get(callId)?.ended === undefined) this.open.add(callId);
  }

  /** What had not ended never will: its turns are drawn again. The rows of an earlier page are not drawn yet. */
  private stop(start: number, before: boolean): void {
    this.lastStop = Math.max(this.lastStop, start);
    if (before) return;
    for (const callId of this.open) this.placed.touch(this.calls.get(callId) ?? start);
    this.open.clear();
  }

  /** Joins what a line tells of a call to what is known of it; of two lines of a kind, the one written last counts. */
  private tell(callId: string, outcome: Outcome, before: boolean): void {
    const known = this.outcomes.get(callId);
    this.outcomes.set(callId, before ? { ...outcome, ...known } : { ...known, ...outcome });
    if (outcome.ended !== undefined) this.open.delete(callId);
    const seq = this.calls.get(callId);
    if (seq !== undefined) this.placed.touch(seq);
  }

  /** A call with what is told of it; one that did not end before the last stop never will. */
  private settled(item: TurnItem, seq: number): TurnItem {
    if (item.kind !== "tool-call" || item.result !== null) return item;
    const outcome = this.outcomes.get(item.callId);
    if (outcome?.ended === undefined && seq < this.lastStop) {
      return outcome === undefined ? this.answered.of(item, STOPPED) : readOutcome(item, { ...outcome, stopped: true });
    }
    return outcome === undefined ? item : this.answered.of(item, outcome);
  }
}
