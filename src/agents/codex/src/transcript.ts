// Codex's adapter of the conversation port: turns the lines of a session file (a "rollout") into the turns a chat view
// draws. It only maps the lines it is given: it runs no command and reads no file. `records.ts` knows what a line says.
//
// The file is written in order and never rewritten, so the conversation is its lines from first to last, except for the
// turns a later line takes back when the person goes back to an earlier message.
import { AnsweredCalls, TurnDrafts, recordOfLine, type ItemPlace, type ParseLine } from "@herdr-ade/agent-kit";
import type { ConversationSource, FollowLine, ToolCallItem, Turn } from "@herdr-ade/agent-port";
import { entryOf, type Answer, type Entry } from "./records.ts";
import { callView } from "./tool-views.ts";

/** What the adapter can be given in place of its defaults. */
export type ConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: ParseLine;
};

/** A call drawn: where it lies, and whether an item of Codex's own has told what it did. */
type HeldCall = { call: ToolCallItem; place: ItemPlace; told: boolean };

const readAnswer = (call: ToolCallItem, { body, isError, view, told }: Answer): ToolCallItem => ({
  ...call,
  result: { body, isError, images: [] },
  view: view ?? callView(call, told),
});

/** The turns of the lines of a session, added in the order they were written. */
class DrawnTurns {
  private readonly answered: AnsweredCalls<Answer>;
  private readonly drafts = new TurnDrafts(({ ended }) => ended);
  private readonly calls = new Map<string, HeldCall>();
  /** Whether the agent has ended the last turn; what a command left in the background says later does not reopen it. */
  private ended = false;

  constructor(entries: readonly Entry[], answered: AnsweredCalls<Answer>) {
    this.answered = answered;
    for (const entry of entries) this.add(entry);
  }

  turns(): readonly Turn[] {
    return this.drafts.turns();
  }

  add({ items, answers, at, ends }: Entry): void {
    for (const item of items) {
      const place = this.drafts.add(item, at);
      if (item.kind === "tool-call") this.calls.set(item.callId, { call: item, place, told: false });
    }
    if (items.length > 0) this.ended = false;
    for (const answer of answers) this.settle(answer, at);
    if (ends) this.ended = true;
    else if (items.length + answers.length === 0 || this.ended) return;
    this.drafts.touch(at, this.ended);
  }

  /**
   * Gives a call what answered it. An item tells more than the output the model was given, so it takes the output's place
   * (a command that went on in the background ends long after its output) and no output takes its place.
   */
  private settle(answer: Answer, at: number | null): void {
    const held = this.calls.get(answer.callId) ?? this.callAlone(answer, at);
    if (held === undefined || (held.told && answer.alone === undefined)) return;
    held.told = answer.alone !== undefined;
    this.drafts.replace(held.place, this.answered.of(held.call, answer));
    for (const other of answer.others) this.drafts.add(other, at);
  }

  /** Draws the call of an item the model made no call for, as a command the person ran; undefined for an output. */
  private callAlone({ callId, alone }: Answer, at: number | null): HeldCall | undefined {
    if (alone === undefined) return undefined;
    this.ended = false;
    const held = { call: alone, place: this.drafts.add(alone, at), told: true };
    this.calls.set(callId, held);
    return held;
  }
}

/** The entries that still stand: a line that takes messages back leaves out those and all that followed them. */
function standing(entries: readonly Entry[]): Entry[] {
  const kept: Entry[] = [];
  const messages: number[] = [];
  for (const entry of entries) {
    if (entry.takesBack > 0) {
      const first = messages.length - entry.takesBack;
      kept.length = messages[first] ?? 0;
      messages.length = Math.max(first, 0);
      continue;
    }
    if (entry.items[0]?.kind === "person") messages.push(kept.length);
    kept.push(entry);
  }
  return kept;
}

/**
 * Codex's conversation: holds what each line adds and draws it.
 *
 * Each line is read once, when it first arrives; a line held already, by its place in the file, is skipped without being
 * read. A line after the last one joins what is drawn at a cost that does not grow with the lines held; an earlier page,
 * and a line that takes messages back, have the turns put together again from what was read.
 */
export class CodexConversation implements ConversationSource {
  private readonly parse: ParseLine;
  private readonly answered = new AnsweredCalls(readAnswer);
  private entries: Entry[] = [];
  /** The part of the file held, by byte offset. */
  private held = { from: 0, to: 0 };
  private drawn: DrawnTurns | undefined;
  private mode: { start: number; label: string | undefined } | undefined;
  /** Codex runs a line the person starts with an exclamation mark as a shell command. */
  readonly shellPrefix = "!";

  /**
   * @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`.
   */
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
    if (added.some((entry) => entry.takesBack > 0)) this.drawn = undefined;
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

  permissionLabel(): string | undefined {
    return this.mode?.label;
  }

  private read(lines: readonly FollowLine[]): Entry[] {
    return lines.flatMap((line) => {
      const record = recordOfLine(line.text, this.parse);
      const entry = record === undefined ? undefined : entryOf(record, line);
      if (entry === undefined) return [];
      if (entry.mode === undefined) return [entry];
      this.setMode(entry.start, entry.mode.label);
      return [];
    });
  }

  /** Keeps the mode of the line written last, whatever order the lines are read in. */
  private setMode(start: number, label: string | undefined): void {
    if (this.mode === undefined || start > this.mode.start) this.mode = { start, label };
  }
}
