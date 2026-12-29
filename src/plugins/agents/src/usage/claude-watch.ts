// The watch of one Claude Code terminal: it finds the terminal's session, follows the session's transcript for the model
// and the context its latest reply shows, counts the session's tokens when the transcript grows, asks the agent's own
// program for the account's rate limits every few minutes, and hands the usage snapshot of what it knows to its
// publisher. It asks for the terminal's session again every 30 s, so a `/clear`, a `/resume`, a fork or a restart of
// `claude` moves it to the new session's transcript. It is plain code over what it is given (Herdr's `hc`, the binder,
// the follower, the token totals, the limits and the clock), so every wait is the clock's.
import {
  projectsRootOf,
  SNAPSHOT_VERSION,
  type ContextUse,
  type FollowLine,
  type HelperTarget,
  type LimitWindow,
  type TokenTally,
  type UsageSnapshot,
  type Foreground,
} from "@herdr-ade/agent-port";
import {
  contextWindowOf,
  costOfSession,
  latestContextOf,
  type LatestContext,
  type LimitsTarget,
} from "@herdr-ade/agent-claude-code";
import { describeTerminal, type BindableTerminal, type Binding, type HcRun } from "#bind/bind.ts";
import type { Clock, EarlierAnswer, NextAnswer, OpenAnswer, TranscriptFollower } from "#follow/follow.ts";
import type { PublishUsage, ToldUsage, UsageWatch } from "#reader/read.ts";
import type { ClaudeUsageRead } from "./claude-usage.ts";
import type { AccountLimits } from "./shared-limits.ts";

/** What a watch reaches outside the process through. */
export type ClaudeWatchDeps = {
  /** Runs `hc`, which describes the terminal. */
  hc: HcRun;
  /** Which session and transcript the terminal's Claude Code is in; never rejects. */
  bind(terminal: BindableTerminal): Promise<Binding>;
  /** Follows the transcript on the terminal's machine, reading `options.window` bytes of its end first. */
  follow(target: HelperTarget, transcript: string, options: { window: number }): TranscriptFollower;
  /** Counts the tokens of the session's messages written at `since` or later, or of all of them without it; never rejects. */
  totals(target: HelperTarget, transcript: string, since?: number): Promise<ClaudeUsageRead>;
  /** The signed-in account's rate limits as shared by the account's watches, and when to read them again; never rejects. */
  limits(target: LimitsTarget): Promise<AccountLimits>;
  clock: Clock;
};

/** The terminal a watch is of: Herdr's id for it and the machine it runs on, null for this computer. */
export type WatchedTerminal = { terminal: string; machine: string | null };

/** The bytes of the transcript's end the follower reads first. */
const FIRST_WINDOW_BYTES = 256 * 1024;

/** How far back from the transcript's end, in bytes, a reply is looked for before the model and the context stay unknown. */
const LOOK_BACK_LIMIT_BYTES = 8 * 1024 * 1024;

/** How long the watch waits before it asks again which session the terminal is in, whether or not it found one. */
const ASK_AGAIN_MS = 30_000;

/** The least time between the end of one token read and the start of the next one that the transcript's growth asks for. */
const READ_GAP_MS = 2000;

/** How long the tokens go without a read when the transcript does not grow. */
const RECHECK_MS = 30_000;

/** The folder the limits are asked from when Herdr gives no working folder for the program. */
const ROOT_FOLDER = "/";

/** The least time one call of the follower takes when it answers idle, so a follower that answers at once cannot make a busy loop. */
const IDLE_FLOOR_MS = 100;

const BACKOFF_START_MS = 250;
const BACKOFF_MAX_MS = 10_000;

/** The wait after the `failures`th failed call in a row, doubling from 250 ms up to 10 s. */
const backoffAfter = (failures: number): number =>
  Math.min(BACKOFF_START_MS * 2 ** Math.max(0, failures - 1), BACKOFF_MAX_MS);

const bytesOf = (lines: readonly FollowLine[]): number => lines.reduce((sum, line) => sum + (line.end - line.start), 0);

/** The call the follower is asked: its first window, what the agent writes next, or the lines before those read. */
type Call = "open" | "next" | "page";

/** What the follower answers to any call. */
type Answer = OpenAnswer | NextAnswer | EarlierAnswer;

/** What a watch knows of the session; each part is null until it is read. */
type Known = {
  model: string | null;
  context: ContextUse | null;
  tokens: TokenTally | null;
  costUsd: number | null;
};

const NOTHING_KNOWN: Known = { model: null, context: null, tokens: null, costUsd: null };

/** The agent's name in the snapshots. */
const AGENT = "claude-code";

/** What a snapshot says, as text, without when it was taken. */
const saidBy = ({
  model,
  context,
  tokens,
  costUsd,
  windows,
  limitsNote,
}: Pick<UsageSnapshot, "model" | "context" | "tokens" | "costUsd" | "windows" | "limitsNote">): string =>
  JSON.stringify({ model, context, tokens, costUsd, windows, limitsNote });

/**
 * The session a watch follows now and when its `claude` was opened, where that is known: its tokens and cost count from
 * then, as Claude Code's own do. A loop of an earlier session ends when it sees another object here.
 */
type Session = { id: string; transcript: string; openedAt: number | undefined };

/** The session's name for a later watch: opened again it is another one, since its tokens and cost count from then. */
const nameOf = ({ id, openedAt }: Session): string => JSON.stringify([id, openedAt ?? null]);

/** A bound session and the foreground process Herdr named for its terminal. */
type Found = { binding: Extract<Binding, { kind: "bound" }>; foreground: Foreground };

/** Watches one Claude Code terminal and publishes the snapshot of its usage each time what it knows changes. */
export class ClaudeWatch implements UsageWatch {
  private readonly deps: ClaudeWatchDeps;
  private readonly terminal: WatchedTerminal;
  private readonly publish: PublishUsage;
  private closed = false;
  private session: Session | undefined;
  private follower: TranscriptFollower | undefined;
  /** Whether the follower answered that it can follow no transcript, so the next check builds another. */
  private refused = false;
  private known: Known = NOTHING_KNOWN;
  /** The name of the session what is known is of; undefined while nothing was told of any. */
  private knownOf: string | undefined;
  /** What was last published, as text, so that a state that did not change is not published again. */
  private lastPublished: string | undefined;
  /** Whether the transcript grew since the last token read began. */
  private grown = true;
  /** Ends the token loop's wait; replaced with each wait. */
  private wakeReader: (() => void) | undefined;
  /** Whether a reply is still looked for in lines before those read, and how many bytes from the end were read so far. */
  private paging = false;
  private looked = 0;
  /** Whether a window of the session was read: a follower whose first call failed answers the first one as a reset. */
  private windowRead = false;
  /** The follower's failed calls in a row. */
  private failures = 0;
  /** The account's windows last read; they belong to the config root they were read for. */
  private windows: readonly LimitWindow[] = [];
  /** Why the windows are not the account's now, as the snapshot's `limitsNote`. */
  private limitsNote: string | null = null;
  /** What the limits are asked of, and the projects root that tells the account; undefined until the terminal is bound. */
  private limitsTarget: LimitsTarget | undefined;
  private limitsRoot: string | undefined;
  /** Ends the limits loop's wait; replaced with each wait. */
  private wakeLimits: (() => void) | undefined;

  /**
   * Starts watching at once; `close` ends it.
   *
   * @param {ClaudeWatchDeps} deps - What the watch reaches outside the process through.
   * @param {WatchedTerminal} terminal - The terminal to watch.
   * @param {PublishUsage} publish - Receives each snapshot and its session, when what it holds changed.
   * @param {ToldUsage} [before] - What is on show of the terminal, whose values stand until each is read.
   */
  constructor(deps: ClaudeWatchDeps, terminal: WatchedTerminal, publish: PublishUsage, before?: ToldUsage) {
    this.deps = deps;
    this.terminal = terminal;
    this.publish = publish;
    if (before?.snapshot.agent === AGENT) this.goOnFrom(before);
    // The loops end on a throw only when the clock's own sleep rejects; the watch is over then, and ends as if closed.
    this.run().catch(() => this.close());
  }

  /** Takes the values of the snapshot on show as known, and as published. */
  private goOnFrom({ snapshot, session }: ToldUsage): void {
    const { model, context, tokens, costUsd, windows, limitsNote } = snapshot;
    this.known = { model, context, tokens, costUsd };
    this.knownOf = session;
    this.windows = windows;
    this.limitsNote = limitsNote;
    this.lastPublished = saidBy(snapshot);
  }

  /**
   * Ends every loop and closes the follower. A snapshot still on its way is dropped, and nothing is asked afterwards;
   * a loop that waits on the clock ends when its wait does.
   */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.follower?.close();
    this.wakeReader?.();
    this.wakeLimits?.();
  }

  /**
   * Asks which session the terminal is in, now and every 30 s, and follows the answer: the same session keeps its
   * follower unless that refused, another one replaces the old session's follower and token loop, and an answer that
   * cannot be had keeps what is followed.
   */
  private async run(): Promise<void> {
    const target: HelperTarget = { ...this.terminal, local: this.terminal.machine === null };
    while (!this.closed) {
      const found = await this.findBinding(target);
      if (this.closed) return;
      if (found !== undefined) {
        this.askLimitsOf(found);
        this.follow(target, found.binding);
      }
      await this.deps.clock.sleep(ASK_AGAIN_MS);
    }
  }

  /** The binding of the session the terminal is in and its foreground; undefined when it cannot be described or told, or the watch closed meanwhile. */
  private async findBinding(target: HelperTarget): Promise<Found | undefined> {
    const described = await describeTerminal(this.deps.hc, target.terminal, 0);
    if (this.closed || described.kind !== "described") return undefined;
    const { foreground } = described;
    const binding = await this.deps.bind({ ...target, foreground, turn: described.turn });
    if (this.closed) return undefined;
    if (binding.kind === "bound") return { binding, foreground };
    if (this.session === undefined && this.isAnother(binding.sessionId)) this.letGoOfTold();
    return undefined;
  }

  /** Whether an answer with no transcript names a session, and not the one what is known is of. */
  private isAnother(id: string | undefined): boolean {
    return id !== undefined && this.knownOf?.startsWith(`[${JSON.stringify(id)},`) !== true;
  }

  /**
   * Shows no usage in place of what an earlier watch told: the terminal is in a session with no message yet. The limits go
   * too, since none are asked for until the session is bound, and those told may be hours old.
   */
  private letGoOfTold(): void {
    this.known = NOTHING_KNOWN;
    this.knownOf = undefined;
    this.windows = [];
    this.limitsNote = null;
    this.emit();
  }

  /**
   * Points the limits at the bound session's program and config root, starting their loop at the first binding. A
   * session under another config root may run under another account: the windows read for the old one are dropped and
   * the new one's are asked for at once.
   */
  private askLimitsOf({ binding, foreground }: Found): void {
    const first = this.limitsTarget === undefined;
    this.limitsTarget = {
      on: this.terminal.machine,
      folder: foreground?.cwd ?? ROOT_FOLDER,
      foreground,
      transcript: binding.transcript,
    };
    const root = projectsRootOf(binding.transcript);
    if (first) {
      this.limitsRoot = root;
      this.keep(this.readLimits());
      return;
    }
    if (root === this.limitsRoot) return;
    this.limitsRoot = root;
    this.windows = [];
    this.limitsNote = null;
    this.emit();
    this.wakeLimits?.();
  }

  /**
   * Reads the account's limits now, then again at the time the shared read gives (3 minutes after an answer and 5 after
   * a failure, whichever watch of the account asked), never a fixed time after this watch's own read. The limits read
   * for a config root the watch has left are dropped, and the new root is read at once.
   */
  private async readLimits(): Promise<void> {
    while (!this.closed && this.limitsTarget !== undefined) {
      const root = this.limitsRoot;
      const limits = await this.deps.limits(this.limitsTarget);
      if (this.closed) return;
      if (root !== this.limitsRoot) continue;
      this.windows = limits.windows;
      this.limitsNote = limits.note;
      this.emit();
      const wait = Math.max(0, limits.nextAt - this.deps.clock.now());
      await Promise.race([this.deps.clock.sleep(wait), new Promise<void>((resolve) => (this.wakeLimits = resolve))]);
    }
  }

  /**
   * Follows the bound session: a new one, or the same one opened again, starts afresh; the one followed already is given
   * another follower only when its follower refused.
   */
  private follow(target: HelperTarget, binding: Extract<Binding, { kind: "bound" }>): void {
    if (this.session?.id === binding.sessionId && this.session.openedAt === binding.openedAt) {
      if (this.refused) this.startFollower(target, this.session);
      return;
    }
    const session: Session = {
      id: binding.sessionId,
      transcript: binding.transcript,
      openedAt: binding.openedAt,
    };
    if (this.knownOf !== nameOf(session)) this.known = NOTHING_KNOWN;
    this.knownOf = nameOf(session);
    this.session = session;
    this.wakeReader?.();
    this.wakeReader = undefined;
    this.paging = false;
    this.looked = 0;
    this.windowRead = false;
    this.failures = 0;
    this.grown = true;
    this.emit();
    this.startFollower(target, session);
    this.keep(this.countTokens(target, session));
  }

  private startFollower(target: HelperTarget, session: Session): void {
    this.follower?.close();
    const follower = this.deps.follow(target, session.transcript, { window: FIRST_WINDOW_BYTES });
    this.follower = follower;
    this.refused = false;
    this.keep(this.followTranscript(follower));
  }

  /** Lets a loop run on its own; it ends on a throw only when the clock's own sleep rejects, and the watch is over then. */
  private keep(loop: Promise<void>): void {
    loop.catch(() => this.close());
  }

  /** Reads the transcript's first window, then what the agent writes, until the follower says it will answer no more. */
  private async followTranscript(follower: TranscriptFollower): Promise<void> {
    for (let call: Call = "open"; this.follows(follower); call = this.paging ? "page" : "next") {
      const startedAt = this.deps.clock.now();
      const answer = await this.ask(follower, call);
      if (!this.follows(follower)) return;
      const pause = this.take(call, answer);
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
  private take(call: Call, answer: Answer): number | undefined {
    if (answer.kind === "failed" || answer.kind === "unsupported") {
      this.failures += 1;
      return backoffAfter(this.failures);
    }
    this.failures = 0;
    switch (answer.kind) {
      case "lines":
        this.takeLines(call, answer.lines, "reset" in answer && answer.reset);
        return 0;
      case "beginning":
        this.endWithNoReply();
        this.emit();
        return 0;
      case "idle":
        return IDLE_FLOOR_MS;
      case "refused":
      case "closed":
        return undefined;
    }
  }

  /**
   * Takes lines of the transcript. A window starts the search for a reply over: the first one leaves the model and the
   * context as they were until the search ends, one of a replaced file drops them. Lines the agent wrote since are
   * growth, which asks for a token read.
   */
  private takeLines(call: Call, lines: readonly FollowLine[], reset: boolean): void {
    const reading = latestContextOf(lines.map((line) => line.text));
    if (call === "page") {
      this.takePage(lines, reading);
      return;
    }
    if (call === "open" || reset) {
      if (reset && this.windowRead) this.forgetReply();
      this.windowRead = true;
      this.looked = bytesOf(lines);
      this.paging = reading === undefined && this.looked < LOOK_BACK_LIMIT_BYTES;
      if (reading === undefined && !this.paging) this.forgetReply();
    }
    this.learn(reading);
    // The first window is covered by the read the watch starts with.
    if (call === "next") this.markGrown();
    this.emit();
  }

  /** Takes lines before those read: they end the search when they hold a reply or a compaction, the limit is reached or none came. */
  private takePage(lines: readonly FollowLine[], reading: LatestContext): void {
    this.looked += bytesOf(lines);
    this.learn(reading);
    if (reading !== undefined) this.paging = false;
    else if (lines.length === 0 || this.looked >= LOOK_BACK_LIMIT_BYTES) this.endWithNoReply();
    this.emit();
  }

  /** Ends the search for a reply, which found none in the lines it may read. */
  private endWithNoReply(): void {
    this.paging = false;
    this.forgetReply();
  }

  /** Drops what a reply told: the model and the context. */
  private forgetReply(): void {
    this.known = { ...this.known, model: null, context: null };
  }

  /**
   * Keeps the model and the context of a reply; the window of a model the table does not list is unknown. A
   * compaction empties the context and takes the model of the reply before it, or leaves the model as it was when the
   * lines hold none.
   */
  private learn(reading: LatestContext): void {
    if (reading === undefined) return;
    if ("compacted" in reading) {
      this.known = { ...this.known, model: reading.model ?? this.known.model, context: null };
      return;
    }
    const size = contextWindowOf(reading.model, reading.used);
    this.known = {
      ...this.known,
      model: reading.model,
      context: size === undefined ? null : { used: reading.used, size },
    };
  }

  private markGrown(): void {
    const wasGrown = this.grown;
    this.grown = true;
    if (!wasGrown) this.wakeReader?.();
  }

  /**
   * Counts the session's tokens once, then again 2 s after the last read ended when the transcript grew, and every
   * 30 s when it did not. A read never starts while another runs.
   */
  private async countTokens(target: HelperTarget, session: Session): Promise<void> {
    let endedAt: number | undefined;
    while (!this.closed && this.session === session) {
      const due = endedAt === undefined ? 0 : endedAt + (this.grown ? READ_GAP_MS : RECHECK_MS);
      const wait = due - this.deps.clock.now();
      if (wait > 0) {
        await Promise.race([this.deps.clock.sleep(wait), new Promise<void>((resolve) => (this.wakeReader = resolve))]);
        continue;
      }
      this.grown = false;
      const read = await this.deps.totals(target, session.transcript, session.openedAt);
      endedAt = this.deps.clock.now();
      if (this.closed || this.session !== session) return;
      if (read.kind === "totals") {
        const { input, output, cacheRead, cacheWrite, priced } = read.totals;
        const tokens = { input, output, cacheRead, cacheWrite };
        this.known = { ...this.known, tokens, costUsd: costOfSession(priced) ?? null };
        this.emit();
      }
    }
  }

  /** Publishes the snapshot of what is known when it differs from the last one published; nothing while nothing is known. */
  private emit(): void {
    if (this.closed) return;
    const { model, context, tokens, costUsd } = this.known;
    const windows = [...this.windows];
    const limitsNote = this.limitsNote;
    const key = saidBy({ model, context, tokens, costUsd, windows, limitsNote });
    if (key === this.lastPublished) return;
    if (this.lastPublished === undefined && model === null && tokens === null && windows.length === 0) return;
    this.lastPublished = key;
    const snapshot: UsageSnapshot = {
      version: SNAPSHOT_VERSION,
      agent: AGENT,
      terminal: this.terminal.terminal,
      at: new Date(this.deps.clock.now()).toISOString(),
      model,
      context,
      tokens,
      costUsd,
      limitsNote,
      windows,
    };
    this.publish(snapshot, this.knownOf);
  }
}
