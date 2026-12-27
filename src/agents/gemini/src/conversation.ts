// Gemini CLI's adapter of the conversation port: turns the lines of a conversation file into the turns a chat view draws.
// `records.ts` knows what a line says. A message keeps the place it was first written at, and what is written of it later
// takes that place; so a line that arrives costs its own turn, however long the conversation is.
import { PlacedTurns, recordOfLine, type ParseLine, type PlacedRow } from "@herdr-ade/agent-kit";
import type { ConversationSource, FollowLine, Turn } from "@herdr-ade/agent-port";
import { entryOf, type Entry } from "./records.ts";

/** What the adapter can be given in place of its defaults. */
export type ConversationOptions = {
  /** Reads one line's text as JSON, throwing when it is not; defaults to `JSON.parse`. */
  parse?: ParseLine;
};

type Message = Extract<Entry, { kind: "message" }>;

/** The messages that stand after some lines, by their ids in the order they were first written. */
class Standing {
  readonly messages = new Map<string, PlacedRow>();
  /** The ids written since the last line that says they were said. */
  private unsaid = new Set<string>();
  /** Whether a line said that the messages before it were said. */
  private hasSaid = false;
  /** The lines that also change messages written before these lines, in their order. */
  private readonly reaching: Entry[] = [];

  /**
   * Takes a line.
   *
   * @returns {PlacedRow | undefined} The message to draw, at its place; undefined when it took messages back.
   */
  take(entry: Entry): PlacedRow | undefined {
    switch (entry.kind) {
      case "message":
        return this.hold(entry);
      case "said":
        this.unsaid.clear();
        this.hasSaid = true;
        return undefined;
      case "copied":
        if (!this.hasSaid) this.reaching.push(entry);
        for (const id of this.unsaid) this.messages.delete(id);
        this.unsaid.clear();
        return undefined;
      case "rewind":
        this.rewind(entry);
        return undefined;
    }
  }

  /** The same messages as lines, with those that change what was written before them, to be taken after an earlier page. */
  asEntries(): Entry[] {
    const messages = [...this.messages].map(([id, row]): Message => ({ kind: "message", id, row }));
    const said = messages.filter(({ id }) => !this.unsaid.has(id));
    const unsaid = messages.filter(({ id }) => this.unsaid.has(id));
    return [...this.reaching, ...said, ...(this.hasSaid ? [{ kind: "said" } as const] : []), ...unsaid];
  }

  private hold({ id, row }: Message): PlacedRow {
    const held = this.messages.get(id);
    const placed = held === undefined ? row : { ...row, seq: held.seq };
    if (held === undefined) this.unsaid.add(id);
    this.messages.set(id, placed);
    return placed;
  }

  /** Takes back a message and all after it; all there is when the message is not here, as Gemini does. */
  private rewind(entry: Extract<Entry, { kind: "rewind" }>): void {
    const ids = [...this.messages.keys()];
    const first = ids.indexOf(entry.id);
    if (first === -1) this.reaching.push(entry);
    for (const id of ids.slice(Math.max(first, 0))) this.messages.delete(id);
  }
}

/**
 * Gemini's conversation: holds what each message adds and draws their turns.
 *
 * Each line is read once, when it first arrives; one held already, by its place in the file, is skipped without being read.
 * A message after the last one, or written again, has its own turn drawn again. An earlier page, and a line that takes
 * messages back, have what stands put together again from what was read.
 */
export class GeminiConversation implements ConversationSource {
  private readonly parse: ParseLine;
  private readonly placed = new PlacedTurns();
  private standing = new Standing();
  /** The part of the file held, by byte offset. */
  private held = { from: 0, to: 0 };
  /** Gemini takes a line as a shell command while its shell mode is on, which this mark turns on in an empty prompt. */
  readonly shellPrefix = "!";

  /** @param {ConversationOptions} [options] - The JSON reader to use in place of `JSON.parse`. */
  constructor(options: ConversationOptions = {}) {
    this.parse = options.parse ?? ((text) => JSON.parse(text));
  }

  reset(lines: readonly FollowLine[]): void {
    this.held = { from: lines[0]?.start ?? 0, to: lines.at(-1)?.end ?? 0 };
    this.standFrom(this.read(lines));
  }

  append(lines: readonly FollowLine[]): void {
    const added = this.read(lines.filter((line) => line.start >= this.held.to));
    this.held.to = Math.max(this.held.to, lines.at(-1)?.end ?? 0);
    let takesBack = false;
    const rows: PlacedRow[] = [];
    for (const entry of added) {
      const row = this.standing.take(entry);
      if (row !== undefined) rows.push(row);
      takesBack ||= entry.kind === "copied" || entry.kind === "rewind";
    }
    if (takesBack) this.placed.reset([...this.standing.messages.values()]);
    else for (const row of rows) this.placed.put([row]);
  }

  prepend(lines: readonly FollowLine[]): void {
    const added = this.read(lines.filter((line) => line.start < this.held.from));
    this.held.from = Math.min(this.held.from, lines[0]?.start ?? this.held.from);
    if (added.length > 0) this.standFrom([...added, ...this.standing.asEntries()]);
  }

  turns(): readonly Turn[] {
    return this.placed.turns();
  }

  /** Gemini writes its approval mode in no line. */
  permissionLabel(): string | undefined {
    return undefined;
  }

  private read(lines: readonly FollowLine[]): Entry[] {
    return lines.flatMap(({ text, start }) => {
      const record = recordOfLine(text, this.parse);
      return (record && entryOf(record, start)) ?? [];
    });
  }

  private standFrom(entries: readonly Entry[]): void {
    this.standing = new Standing();
    for (const entry of entries) this.standing.take(entry);
    this.placed.reset([...this.standing.messages.values()]);
  }
}
