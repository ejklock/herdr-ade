// Follows one session an agent keeps in a database, on the machine it lies on, through the reader helper's command for it: one
// long-poll exec at a time waits there until a message is written or written again and brings back those messages whole.
import * as EffectClock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { FollowLine, HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { HelperCalls, IDLE, type CallKind, type Stopped } from "./calls.ts";
import type { Clock, EarlierAnswer, NextAnswer, OpenAnswer, ReadAgainFirst, TranscriptFollower } from "./follow.ts";

/** Which session to follow: the helper's command for the agent's database, its absolute path on the terminal's machine and the session's id. */
export type RowsSource = {
  command: "opencode-rows" | "goose-rows" | "crush-rows" | "hermes-rows";
  database: string;
  session: string;
};

/** How many messages the first window and a page hold at most, besides the bytes below. */
const PAGE_MESSAGES = 200;
/** Bytes of messages after which the first window stops, counting from the newest. */
const WINDOW_BYTES = 1 << 20;
/** The same for an earlier page. */
const PAGE_BYTES = 512 << 10;
/** The same bound handed to a wait, which brings only what changed. */
const WAIT_BYTES = 6 << 20;
const WAIT_SECONDS = 15;
const PAUSES = { backoffMs: 250, maximumBackoffMs: 10_000, minimumWaitMs: 100 };

const readAgainFirst = (message: string): ReadAgainFirst => ({ kind: "failed", message, readAgainFirst: true });

/**
 * What the helper answered: the messages, the position a wait goes on from (the first four values of its `C` line, as
 * they are handed back), the position of the first message and whether any lies before it; or that what was given no
 * longer holds.
 */
type Rows =
  | { kind: "rows"; lines: FollowLine[]; from: string; first: number | undefined; earlier: boolean }
  | { kind: "reset" };

const WHOLE_NUMBER = /^[0-9]{1,15}$/;
const MESSAGE = /^M\t([0-9]{1,15})\t/;
const CURSOR_FIELDS = 7;
const NO_POSITION = "-";

const isPosition = (text: string): boolean => text === NO_POSITION || WHOLE_NUMBER.test(text);

/** The `C` record: where to go on, the first message given and whether any lies before it; undefined for another shape. */
function cursorOf(record: string): Omit<Extract<Rows, { kind: "rows" }>, "kind" | "lines"> | undefined {
  const [name, counter = "", updated = "", last = "", revert = "", first = "", earlier = "", ...rest] =
    record.split("\t");
  if (name !== "C" || rest.length > 0 || record.split("\t").length !== CURSOR_FIELDS) return undefined;
  if (![counter, updated, last].every((value) => WHOLE_NUMBER.test(value))) return undefined;
  if (![revert, first].every(isPosition) || !/^[01]$/.test(earlier)) return undefined;
  return {
    from: [counter, updated, last, revert].join(":"),
    first: first === NO_POSITION ? undefined : Number(first),
    earlier: earlier === "1",
  };
}

function lineOf(record: string): FollowLine | undefined {
  const head = MESSAGE.exec(record);
  if (head === null) return undefined;
  const start = Number(head[1]);
  return { start, end: start + 1, text: record.slice(head[0].length) };
}

/** The helper's whole output, which ends with its `C` record or is `R` alone; undefined when it is neither. */
function rowsOf(stdout: string): Rows | undefined {
  if (stdout === "R\n") return { kind: "reset" };
  const records = stdout.endsWith("\n") ? stdout.slice(0, -1).split("\n") : [];
  const cursor = cursorOf(records.at(-1) ?? "");
  const lines = records.slice(0, -1).flatMap((record) => lineOf(record) ?? []);
  if (cursor === undefined || lines.length !== records.length - 1) return undefined;
  return { kind: "rows", lines, ...cursor };
}

/** Where the wait goes on from, the first message shown and whether any lies before it. */
type Place = { from: string; first: number | undefined; earlier: boolean };

/* oxlint-disable no-unused-private-class-members -- every member is read through `this` inside `Effect.gen({ self: this }, …)`, which the rule does not follow */
class RowsFollower implements TranscriptFollower {
  private readonly calls: HelperCalls;
  private readonly source: RowsSource;
  private place: Place | undefined;
  /** Goes up each time the newest messages are read, so an answer asked for before that is dropped. */
  private generation = 0;
  private waiting: Promise<NextAnswer> | undefined;

  constructor(calls: HelperCalls, source: RowsSource) {
    this.calls = calls;
    this.source = source;
  }

  open(): Promise<OpenAnswer> {
    this.generation += 1;
    return this.calls.run(this.readNewest());
  }

  next(): Promise<NextAnswer> {
    this.waiting ??= this.calls.run(this.wait()).finally(() => {
      this.waiting = undefined;
    });
    return this.waiting;
  }

  earlier(): Promise<EarlierAnswer> {
    return this.calls.run(this.pageBack());
  }

  close(): void {
    this.calls.close();
  }

  private readNewest(): Effect.Effect<OpenAnswer> {
    return Effect.gen({ self: this }, function* () {
      const got = yield* this.ask(`tail:${PAGE_MESSAGES}`, WINDOW_BYTES, "live");
      if (got.kind === "nothing" || got.kind === "reset") return this.malformed("live");
      if (got.kind !== "rows") return got;
      this.generation += 1;
      this.place = { from: got.from, first: got.first, earlier: got.earlier };
      return { kind: "lines", lines: got.lines } as const;
    });
  }

  /** Waits for a change, one exec after another until messages have come, some were taken back or a wait found nothing. */
  private wait(): Effect.Effect<NextAnswer> {
    return Effect.gen({ self: this }, function* () {
      for (const { generation } = this; ;) {
        const heard = yield* this.look(generation);
        if (heard !== undefined) return heard;
      }
    });
  }

  /** One exec of a wait; nothing when the session changed in a way that gives no message. */
  private look(generation: number): Effect.Effect<NextAnswer | undefined> {
    return Effect.gen({ self: this }, function* () {
      const { place } = this;
      if (place === undefined) return yield* this.reopened();
      const started = yield* EffectClock.currentTimeMillis;
      const got = yield* this.ask(`from:${place.from}`, WAIT_BYTES, "live", WAIT_SECONDS);
      if (this.generation !== generation) return IDLE;
      if (got.kind === "nothing") return yield* this.calls.quiet(started);
      if (got.kind === "reset") return yield* this.takenBack();
      if (got.kind !== "rows") return got;
      place.from = got.from;
      return got.lines.length > 0 ? ({ kind: "lines", lines: got.lines, reset: false } as const) : undefined;
    });
  }

  /** What was given holds no more: a page asked for before is dropped and the newest messages are read again. */
  private takenBack(): Effect.Effect<NextAnswer> {
    this.place = undefined;
    this.generation += 1;
    return this.reopened();
  }

  /** The newest messages of a session that was never read, or of which some were taken back, as a reset. */
  private reopened(): Effect.Effect<NextAnswer> {
    return Effect.map(this.readNewest(), (newest) =>
      newest.kind === "lines" ? { kind: "lines", lines: newest.lines, reset: true } : newest,
    );
  }

  private pageBack(): Effect.Effect<EarlierAnswer> {
    return Effect.gen({ self: this }, function* () {
      const { place, generation } = this;
      if (place === undefined) return readAgainFirst("the conversation is not open");
      if (!place.earlier || place.first === undefined) return { kind: "beginning" } as const;
      const got = yield* this.ask(`before:${place.first}:${PAGE_MESSAGES}`, PAGE_BYTES, "page");
      if (this.generation !== generation)
        return readAgainFirst("the conversation was read again while earlier messages were read");
      if (got.kind === "nothing" || got.kind === "reset") return this.malformed("page");
      if (got.kind !== "rows") return got;
      place.first = got.first ?? place.first;
      place.earlier = got.earlier;
      return { kind: "lines", lines: got.lines } as const;
    });
  }

  /** One exec for this session; `nothing` is a wait's empty answer, which no other call is given. */
  private ask(
    where: string,
    budget: number,
    call: CallKind,
    seconds = 0,
  ): Effect.Effect<Rows | { kind: "nothing" } | Stopped> {
    return Effect.gen({ self: this }, function* () {
      const { command, database, session } = this.source;
      const args = [command, database, session, String(seconds), String(budget), where];
      const run = yield* this.calls.exec(args, seconds, call);
      if (run.kind !== "ran") return run;
      const rows = run.stdout === "" && seconds > 0 ? ({ kind: "nothing" } as const) : rowsOf(run.stdout);
      if (rows === undefined) return this.malformed(call);
      this.calls.succeeded(call);
      return rows;
    });
  }

  private malformed(call: CallKind): Stopped {
    return this.calls.failure("the reader helper's answer is malformed: it does not say where to go on", call);
  }
}
/* oxlint-enable no-unused-private-class-members */

/**
 * Follows a session on its machine. A line's `start` is the message's position in the session; a message the agent
 * writes again comes again with the position it had.
 *
 * @param {HelperRunners} runners - The helper runners; the follower uses the one of `target`.
 * @param {HelperTarget} target - The terminal the agent runs in, its machine and whether that is this computer.
 * @param {RowsSource} source - The helper's command, and the database and the session, as the binder told them.
 * @param {{ clock?: Clock }} [options] - The time and the pause; Effect's own clock when absent.
 * @returns {TranscriptFollower} The follower.
 */
export function createRowsFollower(
  runners: HelperRunners,
  target: HelperTarget,
  source: RowsSource,
  options: { clock?: Clock } = {},
): TranscriptFollower {
  return new RowsFollower(new HelperCalls(runners.runnerFor(target), PAUSES, options.clock), source);
}
