// Publishes the usage of the terminals whose chat is on screen: one watch per terminal, started when its chat comes on
// screen and closed when it leaves, each handing over the snapshot it computes, and one shared key holding them all.
import { BY_TERMINAL_KEY, type UsageSnapshot } from "@herdr-ade/agent-port";

/**
 * A terminal whose usage a consumer shows: Herdr's terminal id, the machine it runs on (null for this computer) and
 * the key of its program in Herdr's program table, which picks the agent whose usage is read.
 */
export type UsageTarget = { terminal: string; machine: string | null; program: string };

/** What a started watch of one terminal gives back: the way to end it. */
export type UsageWatch = { close(): void };

/**
 * What a watch told last, and the session it told it of, named as the harness's watch names its sessions; undefined for
 * a terminal that was in none.
 */
export type ToldUsage = { readonly snapshot: UsageSnapshot; readonly session: string | undefined };

/** Receives a terminal's snapshot and the session it tells of. */
export type PublishUsage = (snapshot: UsageSnapshot, session?: string) => void;

/**
 * Starts the watch of one terminal, which calls `publish` with its snapshot each time that changes. Given `before`, what
 * an earlier watch of the terminal told and is still on show, the watch goes on from it while the terminal is in that
 * session: no snapshot it publishes lacks a value only because it was not read yet.
 *
 * @returns {UsageWatch | undefined} The running watch; undefined for a program whose usage is not computed.
 */
export type StartWatch = (target: UsageTarget, publish: PublishUsage, before?: ToldUsage) => UsageWatch | undefined;

/** The chats the publisher keeps the usage of. */
export type ChatUsage = {
  /** The terminals whose usage is on screen, each once; a program that is empty is one Herdr does not name now. */
  readonly wanted: readonly UsageTarget[];
  /** Every terminal that is there, whether it shows a chat or not. */
  readonly listed: ReadonlySet<string>;
};

/** What the publisher reaches: Herdr's shared state, and the start of a watch. */
export type PublishHost = {
  shared: (key: string) => unknown;
  setShared: (key: string, value: unknown) => unknown;
  startWatch: StartWatch;
};

/** A terminal's running watch and the target it was started for. */
type Running = { target: UsageTarget; watch: UsageWatch };

/**
 * Keeps one watch per wanted terminal and publishes their snapshots under the by-terminal key. A watch is closed when its
 * terminal is not wanted any more; its last snapshot stays while the terminal is there and is given to the next watch, so
 * the bar of a chat that comes back on screen, or is opened again, says what it said until the new watch knows
 * better, or finds the terminal in another session. A chat that closes so writes nothing: each write has Herdr draw every
 * block of the window again.
 */
export class UsagePublisher {
  private readonly host: PublishHost;
  private readonly running = new Map<string, Running>();
  /** What was last told of each terminal that is there, and the target it was told of. */
  private readonly told = new Map<string, { readonly target: UsageTarget; readonly usage: ToldUsage }>();

  constructor(host: PublishHost) {
    this.host = host;
  }

  /**
   * Starts the watch of each terminal newly wanted (or wanted on another machine or as another program), closes the
   * watch of each that is not wanted, and publishes the snapshots when they changed. A terminal whose program Herdr does
   * not name now keeps the watch it has.
   *
   * @param {ChatUsage} chats - The terminals whose usage is on screen and every one that is there.
   */
  reconcile({ wanted, listed }: ChatUsage): void {
    const names = new Set(wanted.map((target) => target.terminal));
    for (const [terminal, running] of this.running) {
      if (!names.has(terminal)) this.stop(terminal, running);
    }
    for (const terminal of this.told.keys()) if (!listed.has(terminal)) this.told.delete(terminal);
    for (const target of wanted) this.watch(target);
    this.publish();
  }

  /** Sees to it that the terminal's watch is one of this target. */
  private watch(target: UsageTarget): void {
    const running = this.running.get(target.terminal);
    if (target.program === "" || (running !== undefined && sameTarget(running.target, target))) return;
    if (running !== undefined) this.stop(target.terminal, running);
    const told = this.told.get(target.terminal);
    if (told !== undefined && !sameTarget(told.target, target)) this.told.delete(target.terminal);
    this.start(target);
  }

  /** Closes every watch, for a window that is going away; what was published stays as it was. */
  close(): void {
    for (const [terminal, running] of this.running) this.stop(terminal, running);
  }

  private start(target: UsageTarget): void {
    const entry: { running: Running | undefined } = { running: undefined };
    const publish: PublishUsage = (snapshot, session) => {
      // A snapshot that arrives after its watch was closed or replaced is not published.
      if (entry.running === undefined || this.running.get(target.terminal) !== entry.running) return;
      this.told.set(target.terminal, { target, usage: { snapshot, session } });
      this.publish();
    };
    const watch = this.host.startWatch(target, publish, this.told.get(target.terminal)?.usage);
    if (watch === undefined) return;
    entry.running = { target, watch };
    this.running.set(target.terminal, entry.running);
  }

  private stop(terminal: string, running: Running): void {
    this.running.delete(terminal);
    running.watch.close();
  }

  /** Sets the shared key only when the snapshots changed, since every mod redraws on each set. */
  private publish(): void {
    const byTerminal = Object.fromEntries([...this.told].map(([terminal, { usage }]) => [terminal, usage.snapshot]));
    if (JSON.stringify(this.host.shared(BY_TERMINAL_KEY)) === JSON.stringify(byTerminal)) return;
    this.host.setShared(BY_TERMINAL_KEY, byTerminal);
  }
}

const sameTarget = (a: UsageTarget, b: UsageTarget): boolean => a.machine === b.machine && a.program === b.program;
