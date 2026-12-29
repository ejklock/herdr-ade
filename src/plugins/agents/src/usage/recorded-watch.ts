// The watch of one terminal whose agent records the usage of each call in its transcript, as Pi does: it finds the
// terminal's session, reads the whole transcript once (its newest window, then every earlier page down to the
// beginning, or to where the harness says they can tell nothing more), then what the agent writes next, hands every line to the harness's tally and publishes the usage snapshot
// of what the tally holds. It asks for the terminal's session again every 30 s, so another session moves it to the new
// transcript. It names no agent: the harness's adapter gives the tally and the agent's name. It is plain code over what
// it is given (Herdr's `hc`, the binder, the follower, the tally and the clock), so every wait is the clock's.
import {
  SNAPSHOT_VERSION,
  type ContextUse,
  type FollowLine,
  type HelperTarget,
  type LimitWindow,
  type TokenTally,
  type UsageSnapshot,
} from "@herdr-ade/agent-port";
import { describeTerminal, type BindableTerminal, type Binding, type HcRun } from "#bind/bind.ts";
import type { Clock, EarlierAnswer, NextAnswer, OpenAnswer, TranscriptFollower } from "#follow/follow.ts";
import type { PublishUsage, ToldUsage, UsageWatch } from "#reader/read.ts";
import type { WatchedTerminal } from "./claude-watch.ts";

/** What a harness's transcript says of its usage so far; each part is null until a line tells it, and the last two are absent for a harness that records none. */
export type RecordedUsage = {
  model: string | null;
  tokens: TokenTally | null;
  costUsd: number | null;
  context?: ContextUse | null;
  /** The account's limits when the line was written; the watch leaves out a window that was reset since. */
  windows?: readonly LimitWindow[];
};

/** The sums a harness keeps of the usage its transcript's lines record; the lines come once each, in any order. */
export type UsageTally = {
  add(lines: readonly FollowLine[]): void;
  /** Forgets every line, as for a file that was replaced. */
  clear(): void;
  usage(): RecordedUsage;
  /**
   * Whether no line before those given can change the usage, so the earlier pages are not read; absent for a harness
   * whose usage is a sum over the whole file.
   */
  isWhole?(): boolean;
};

/** What a watch reaches outside the process through, and what the harness gives it. */
export type RecordedWatchDeps = {
  /** The agent's name in the snapshot, such as `pi`. */
  agent: string;
  /** Runs `hc`, which describes the terminal. */
  hc: HcRun;
  /** Which session and transcript the terminal's agent is in; never rejects. */
  bind(terminal: BindableTerminal): Promise<Binding>;
  /** Follows the transcript of the session on the terminal's machine. */
  follow(target: HelperTarget, transcript: string, session: string): TranscriptFollower;
  /** A new, empty tally of the harness; `windowSize` answers the size of the model's context last told with the session. */
  newTally(windowSize: () => number | undefined): UsageTally;
  clock: Clock;
};

/** What is shown of a terminal whose conversation has no message yet. */
const NO_USAGE: RecordedUsage = { model: null, tokens: null, costUsd: null };

/** What a snapshot says, as text, without when it was taken. */
const saidBy = ({
  model,
  tokens,
  costUsd,
  context,
  windows,
}: Pick<UsageSnapshot, "model" | "tokens" | "costUsd" | "context" | "windows">): string =>
  JSON.stringify({ model, tokens, costUsd, context, windows });

/** How long the watch waits before it asks again which session the terminal is in, whether or not it found one. */
const ASK_AGAIN_MS = 30_000;

/** The least time one call of the follower takes when it answers idle, so a follower that answers at once cannot make a busy loop. */
const IDLE_FLOOR_MS = 100;

const BACKOFF_START_MS = 250;
const BACKOFF_MAX_MS = 10_000;

/** The wait after the `failures`th failed call in a row, doubling from 250 ms up to 10 s. */
const backoffAfter = (failures: number): number =>
  Math.min(BACKOFF_START_MS * 2 ** Math.max(0, failures - 1), BACKOFF_MAX_MS);

/** The call the follower is asked: its first window, the lines before those read, or what the agent writes next. */
type Call = "open" | "page" | "next";

type Answer = OpenAnswer | NextAnswer | EarlierAnswer;

/** The failures a backoff counts apart: the newest window and what the agent writes, and the earlier pages. */
type FailureKind = "live" | "page";

const kindOf = (call: Call): FailureKind => (call === "page" ? "page" : "live");

/** The session a watch follows now, with the tally of its transcript. */
type Session = { id: string; transcript: string; windowSize: number | undefined; tally: UsageTally };

/** Watches one terminal and publishes the snapshot of the usage its agent recorded, each time it changes. */
export class RecordedUsageWatch implements UsageWatch {
  private readonly deps: RecordedWatchDeps;
  private readonly terminal: WatchedTerminal;
  private readonly publish: PublishUsage;
  private closed = false;
  private session: Session | undefined;
  private follower: TranscriptFollower | undefined;
  /** Whether the follower answered that it can follow no transcript, so the next check builds another. */
  private refused = false;
  /**
   * The call to make next: `open` first, again after a failed `open` (a follower that opened once keeps its old place
   * when a later `open` fails, so `next` would go on from there and the earlier pages would never be read), and after
   * a page the follower can read only once the file is read again (it was replaced or reset); `page` while earlier
   * lines are still to be read; `next` otherwise. After an ordinary failed page the watch takes what the agent wrote
   * meanwhile with one `next` and then asks for the same page again, as the follower keeps where it pages from. The
   * tally is never cleared but by a newest window, so a page that keeps failing publishes no smaller sum.
   */
  private upcoming: Call = "open";
  /** Whether lines before those read are still to be read. */
  private paging = false;
  /** The follower's failed calls in a row, the pages counted apart, so each kind backs off on its own. */
  private failures: Record<FailureKind, number> = { live: 0, page: 0 };
  /** What was last published, as text, so that a state that did not change is not published again. */
  private lastPublished: string | undefined;
  /**
   * What an earlier watch told of the session, until the whole file is read again: the sums of a part of it are smaller
   * than those on show.
   */
  private standing: ToldUsage | undefined;

  /**
   * Starts watching at once; `close` ends it.
   *
   * @param {RecordedWatchDeps} deps - What the watch reaches outside the process through.
   * @param {WatchedTerminal} terminal - The terminal to watch.
   * @param {PublishUsage} publish - Receives each snapshot and its session, when what it holds changed.
   * @param {ToldUsage} [before] - What is on show of the terminal, whose sums stand until the whole file is read.
   */
  constructor(deps: RecordedWatchDeps, terminal: WatchedTerminal, publish: PublishUsage, before?: ToldUsage) {
    this.deps = deps;
    this.terminal = terminal;
    this.publish = publish;
    if (before?.snapshot.agent === deps.agent) {
      this.standing = before;
      this.lastPublished = saidBy(before.snapshot);
    }
    // The loops end on a throw only when the clock's own sleep rejects; the watch is over then, and ends as if closed.
    this.run().catch(() => this.close());
  }

  /** Ends every loop and closes the follower; nothing is published or asked afterwards. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.follower?.close();
  }

  /** Asks which session the terminal is in, now and every 30 s, and follows the answer. */
  private async run(): Promise<void> {
    const { terminal, machine } = this.terminal;
    const target: HelperTarget = { terminal, machine, local: machine === null };
    while (!this.closed) {
      const binding = await this.findBinding(target);
      if (this.closed) return;
      if (binding?.kind === "bound") this.follow(target, binding);
      else if (binding !== undefined && this.hasLeft(binding)) this.letGo();
      // A window's reset passes with no line written.
      this.emit();
      await this.deps.clock.sleep(ASK_AGAIN_MS);
    }
  }

  /** What is told of the session the terminal is in; undefined when it cannot be described, or the watch closed meanwhile. */
  private async findBinding(target: HelperTarget): Promise<Binding | undefined> {
    const described = await describeTerminal(this.deps.hc, target.terminal, 0);
    if (this.closed || described.kind !== "described") return undefined;
    const binding = await this.deps.bind({
      ...target,
      foreground: described.foreground,
      turn: described.turn,
      ...(described.title === undefined ? {} : { title: described.title }),
    });
    return this.closed ? undefined : binding;
  }

  /**
   * Whether an answer that names no transcript still says the terminal is no longer in the session followed: it names
   * another session, or the helper looked and found none that is it. A failure to ask says neither. Before the watch
   * followed any, an agent that named no session yet has left the one an earlier watch told of: it is in one with no message.
   */
  private hasLeft({ sessionId, store, mayBeEmpty }: Extract<Binding, { kind: "cant-tell" }>): boolean {
    if (sessionId !== undefined) return sessionId !== this.followed();
    return store !== undefined || (this.session === undefined && mayBeEmpty === true);
  }

  /** The session what is shown is of: the one followed, or the one an earlier watch told of while none is. */
  private followed(): string | undefined {
    return this.session?.id ?? this.standing?.session;
  }

  /**
   * What is known of the usage. While what an earlier watch told stands, the sums are its own, and so is the model, the
   * context or the limits that no line read so far tells.
   */
  private usage(): RecordedUsage {
    const read = this.session?.tally.usage() ?? NO_USAGE;
    if (this.standing === undefined) return read;
    const { model, context, windows, tokens, costUsd } = this.standing.snapshot;
    // A reply tells the model and the tokens: once both are read, no context means that the newest one tells none.
    const replyRead = read.model !== null && read.tokens !== null;
    return {
      model: read.model ?? model,
      context: read.context ?? (replyRead ? null : context),
      windows: read.windows === undefined || read.windows.length === 0 ? windows : read.windows,
      tokens,
      costUsd,
    };
  }

  /** Ends the following and shows no usage, as for a conversation with no message yet. */
  private letGo(): void {
    this.follower?.close();
    this.follower = undefined;
    this.session = undefined;
    this.standing = undefined;
  }

  /** Follows the bound session: a new one starts afresh with a new tally, the one followed already is given another follower only when its follower refused. */
  private follow(target: HelperTarget, binding: Extract<Binding, { kind: "bound" }>): void {
    if (this.session?.id === binding.sessionId) {
      this.session.windowSize = binding.windowSize ?? this.session.windowSize;
      if (this.refused) this.startFollower(target, this.session);
      return;
    }
    const { sessionId: id, transcript, windowSize } = binding;
    const session: Session = { id, transcript, windowSize, tally: this.deps.newTally(() => session.windowSize) };
    if (this.standing?.session !== id) this.standing = undefined;
    this.session = session;
    this.emit();
    this.startFollower(target, session);
  }

  private startFollower(target: HelperTarget, session: Session): void {
    this.follower?.close();
    const follower = this.deps.follow(target, session.transcript, session.id);
    this.follower = follower;
    this.refused = false;
    this.upcoming = "open";
    this.paging = false;
    this.failures = { live: 0, page: 0 };
    this.followTranscript(follower, session).catch(() => this.close());
  }

  /** Reads the first window, the earlier pages down to the beginning, then what the agent writes, until the follower says it will answer no more. */
  private async followTranscript(follower: TranscriptFollower, session: Session): Promise<void> {
    while (this.follows(follower)) {
      const call = this.upcoming;
      const startedAt = this.deps.clock.now();
      const answer = await this.ask(follower, call);
      if (!this.follows(follower)) return;
      const pause = this.take(call, answer, session.tally);
      if (pause === undefined) {
        this.refused = answer.kind === "refused";
        return;
      }
      const wait = pause - (this.deps.clock.now() - startedAt);
      if (wait > 0) await this.deps.clock.sleep(wait);
    }
  }

  /** Whether the follower is the one the watch follows with, and the watch is open. */
  private follows(follower: TranscriptFollower): boolean {
    return !this.closed && this.follower === follower;
  }

  /** One call of the follower; a call that throws, which it should not, is a failed one. */
  private async ask(follower: TranscriptFollower, call: Call): Promise<Answer> {
    try {
      if (call === "open") return await follower.open();
      return call === "page" ? await follower.earlier() : await follower.next();
    } catch (error) {
      return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * Takes what the follower answered.
   *
   * @returns {number | undefined} The least time the call takes before the next one, in milliseconds; undefined when
   *   the follower will answer no more.
   */
  private take(call: Call, answer: Answer, tally: UsageTally): number | undefined {
    if (answer.kind === "failed" || answer.kind === "unsupported") return this.takeFailure(call, answer);
    this.failures[kindOf(call)] = 0;
    switch (answer.kind) {
      case "lines":
        this.takeLines(call, answer.lines, "reset" in answer && answer.reset, tally);
        return 0;
      case "beginning":
        this.paging = false;
        this.upcoming = "next";
        this.standing = undefined;
        this.emit();
        return 0;
      case "idle":
        this.upcoming = this.liveOrPage();
        return IDLE_FLOOR_MS;
      case "refused":
      case "closed":
        return undefined;
    }
  }

  /**
   * Counts a failed call and picks the call after it: `open` again after a failed `open` or a page that needs the file
   * read again; `next` after an ordinary failed page, so what the agent writes still counts; after a failed `next`, the
   * page still to read, if any.
   *
   * @returns {number} The wait before that call, doubling with the failures of its kind in a row.
   */
  private takeFailure(call: Call, answer: Answer): number {
    const kind = kindOf(call);
    this.failures[kind] += 1;
    if (call === "open" || (call === "page" && "readAgainFirst" in answer)) this.upcoming = "open";
    else this.upcoming = call === "page" ? "next" : this.liveOrPage();
    return backoffAfter(this.failures[kind]);
  }

  /** The call after what the agent wrote: the page still to read, if any, else what it writes next. */
  private liveOrPage(): Call {
    return this.paging ? "page" : "next";
  }

  /** Hands lines to the tally; a first window, or one of a replaced file, starts the sums over and reads its earlier pages. */
  private takeLines(call: Call, lines: readonly FollowLine[], reset: boolean, tally: UsageTally): void {
    if (call === "open" || reset) {
      tally.clear();
      this.paging = true;
    }
    tally.add(lines);
    if (tally.isWhole?.() === true) this.paging = false;
    this.upcoming = this.liveOrPage();
    if (!this.paging) this.standing = undefined;
    this.emit();
  }

  /** Publishes the snapshot of the session's usage when it differs from the last one published; nothing while nothing was ever known. */
  private emit(): void {
    if (this.closed) return;
    const now = this.deps.clock.now();
    const { model, tokens, costUsd, context = null, windows: recorded = [] } = this.usage();
    const windows = recorded.filter(({ resetsAt }) => resetsAt === null || Date.parse(resetsAt) > now);
    const key = saidBy({ model, tokens, costUsd, context, windows });
    if (key === this.lastPublished) return;
    if (this.lastPublished === undefined && model === null && tokens === null && costUsd === null) return;
    this.lastPublished = key;
    const snapshot: UsageSnapshot = {
      version: SNAPSHOT_VERSION,
      agent: this.deps.agent,
      terminal: this.terminal.terminal,
      at: new Date(now).toISOString(),
      model,
      context,
      tokens,
      costUsd,
      limitsNote: null,
      windows,
    };
    this.publish(snapshot, this.followed());
  }
}
