// The turns of a conversation whose agent writes a message again while it grows: each message is held once, at its place, and
// what arrives for a place held already takes it. Drawing builds again only the turns that hold a message that arrived since
// the last draw, found by a binary search; every other turn stays the same object. A message at the end, which is what a
// running turn brings, costs that turn and no more, however long the conversation is.
import type { Turn, TurnItem } from "@herdr-ade/agent-port";
import { TurnDrafts } from "./turn-drafts.ts";

/** What one message adds to the conversation, read once when it arrives. */
export type PlacedRow = {
  /** Its place: messages are in the order of these numbers, and no two have the same. */
  readonly seq: number;
  /** When it was written, in milliseconds; null when it does not say. */
  readonly at: number | null;
  /** Whether it is what the person said, which starts a turn. */
  readonly startsTurn: boolean;
  /** True for the message that ends a turn, false for one that goes on with it, undefined for one that says neither. */
  readonly ends: boolean | undefined;
  readonly items: readonly TurnItem[];
  /** Whether it is something that happened beside the turn, which leaves its end as it is and is over by itself. */
  readonly aside?: boolean;
};

/** A turn drawn and the place of its first message. */
type Drawn = { from: number; turn: Turn };

/**
 * Where the first of some entries in order is that does not lie before a place.
 *
 * @param {readonly Entry[]} entries - The entries, in the order of their places.
 * @param {number} seq - The place.
 * @param {(entry: Entry) => number} seqOf - The place of an entry.
 * @returns {number} Its index; the length of the list when all lie before.
 */
export function firstFrom<Entry>(entries: readonly Entry[], seq: number, seqOf: (entry: Entry) => number): number {
  let [low, high] = [0, entries.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    const entry = entries[middle];
    if (entry !== undefined && seqOf(entry) < seq) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * Puts an entry in its place among entries in order, or in place of the one that lies there.
 *
 * @param {Entry[]} entries - The entries, in the order of their places; changed in place.
 * @param {Entry} entry - The entry.
 * @param {(entry: Entry) => number} seqOf - The place of an entry.
 * @returns {void}
 */
export function putInPlace<Entry>(entries: Entry[], entry: Entry, seqOf: (entry: Entry) => number): void {
  const index = firstFrom(entries, seqOf(entry), seqOf);
  const held = entries[index];
  entries.splice(index, held !== undefined && seqOf(held) === seqOf(entry) ? 1 : 0, entry);
}

const seqOfRow = ({ seq }: PlacedRow): number => seq;
const seqOfDrawn = ({ from }: Drawn): number => from;

/** Moves the end of the last turn to a message; one beside a turn is the end only where it stands alone. */
function touchBy(drafts: TurnDrafts, { at, ends, aside }: PlacedRow, isAlone: boolean): void {
  if (aside !== true) drafts.touch(at, ends);
  else if (isAlone) drafts.touch(at, true);
}

/** The messages of one conversation, by their places, and the turns they make. */
export class PlacedTurns<Row extends PlacedRow> {
  private readonly settled: (item: TurnItem, seq: number) => TurnItem;
  private held: Row[] = [];
  private drawn: Drawn[] = [];
  private given: readonly Turn[] = [];
  /** The places that changed since the last draw lie between these; undefined when none did. */
  private changed: { from: number; to: number } | undefined;

  /**
   * @param {(item: TurnItem, seq: number) => TurnItem} [settled] - Gives an item, when its turn is drawn, what other messages
   *   say of it; by default an item stays as its own message tells it.
   */
  constructor(settled: (item: TurnItem, seq: number) => TurnItem = (item) => item) {
    this.settled = settled;
  }

  /** The messages held, in the order of their places. */
  rows(): readonly Row[] {
    return this.held;
  }

  /** Holds these messages, given in the order of their places, and no other. */
  reset(rows: readonly Row[]): void {
    this.held = [...rows];
    this.drawn = [];
    this.given = [];
    this.changed = undefined;
    for (const row of rows) this.touch(row.seq);
  }

  /** Adds messages, given in the order of their places, each in its own or instead of the one that lies there. */
  put(rows: readonly Row[]): void {
    const last = rows.at(-1);
    if (last === undefined) return;
    // A page that lies wholly before what is held goes in front in one step.
    if (last.seq < (this.held[0]?.seq ?? 0)) this.held = [...rows, ...this.held];
    else for (const row of rows) putInPlace(this.held, row, seqOfRow);
    for (const row of rows) this.touch(row.seq);
  }

  /** Has the turn that holds a place drawn again. */
  touch(seq: number): void {
    const { from, to } = this.changed ?? { from: seq, to: seq };
    this.changed = { from: Math.min(from, seq), to: Math.max(to, seq) };
  }

  /**
   * The turns as they stand.
   *
   * @returns {readonly Turn[]} The same array as the last call's while nothing changed; else a new one, in which each turn
   *   that did not change is the same object.
   */
  turns(): readonly Turn[] {
    if (this.changed === undefined) return this.given;
    this.redraw(this.changed);
    this.changed = undefined;
    this.given = this.drawn.map(({ turn }) => turn);
    return this.given;
  }

  /** Draws again the turns that hold a place of the range, or come to hold it; the others stay. */
  private redraw({ from, to }: { from: number; to: number }): void {
    const first = firstFrom(this.drawn, from + 1, seqOfDrawn) - 1;
    let after = firstFrom(this.drawn, to + 1, seqOfDrawn);
    // A turn that has no message of the person's yet is joined by what comes in front of it.
    const next = this.drawn[after];
    if (first < 0 && next !== undefined && !this.startsTurn(next.from)) after += 1;
    const [begin, end] = [this.drawn[first], this.drawn[after]];
    const rows = this.held.slice(
      begin === undefined ? 0 : this.indexOf(begin.from),
      end === undefined ? this.held.length : this.indexOf(end.from),
    );
    const kept = Math.max(first, 0);
    this.drawn.splice(kept, after - kept, ...this.draw(rows, end === undefined));
  }

  private indexOf(seq: number): number {
    return firstFrom(this.held, seq, seqOfRow);
  }

  private startsTurn(seq: number): boolean {
    return this.held[this.indexOf(seq)]?.startsTurn === true;
  }

  /** The turns of some messages; `last` when nothing follows them, so the last turn may still run. */
  private draw(rows: readonly Row[], last: boolean): Drawn[] {
    const drafts = new TurnDrafts(({ ended }) => ended || !last);
    const starts: number[] = [];
    for (const row of rows) {
      const isAlone = starts.length === 0;
      for (const item of row.items) {
        if (starts.length === 0 || item.kind === "person") starts.push(row.seq);
        drafts.add(this.settled(item, row.seq), row.at);
      }
      touchBy(drafts, row, isAlone);
    }
    return drafts.turns().map((turn, index) => ({ from: starts[index] ?? 0, turn }));
  }
}
