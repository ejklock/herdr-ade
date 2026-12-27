// The calls of a follower: each runs on the follower's clock and ends at once when the follower is closed, and each exec of
// the reader helper waits out the pause that the failures of its kind before it call for.
import * as EffectClock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import type { ModClock } from "#effect/clock.ts";
import { runOnClock } from "#effect/run.ts";
import type { HelperRunner } from "@herdr-ade/agent-port";

/**
 * Why a call gave no lines. `failed` and `unsupported` may pass, and the caller may call again (each call waits out a
 * backoff first). `closed` and `refused` last: the follower was closed, or it was made for a transcript path or an
 * option it cannot follow, and every call answers the same; the caller stops calling it.
 */
export type Stopped =
  | { kind: "failed"; message: string }
  | { kind: "unsupported"; message: string }
  | { kind: "refused"; reason: string }
  | { kind: "closed" };

/** The kind of call an exec belongs to: reading the live end of the conversation, or paging back through its history. */
export type CallKind = "live" | "page";

/** What a follower's calls wait for: the pause after a failure, its longest, and the least time an empty wait takes. */
export type CallPauses = { backoffMs: number; maximumBackoffMs: number; minimumWaitMs: number };

export const CLOSED = { kind: "closed" } as const;
export const IDLE = { kind: "idle" } as const;

/** How much longer than the helper's own wait an exec may take. */
const EXEC_ALLOWANCE_SECONDS = 10;

/** The first line of a helper's complaint, ready to follow a message; empty when it said nothing. */
const complaintOf = (stderr: string): string => {
  const first = stderr.trim().split("\n")[0] ?? "";
  return first === "" ? "" : `: ${first}`;
};

/* oxlint-disable no-unused-private-class-members -- every member is read through `this` inside `Effect.gen({ self: this }, …)`, which the rule does not follow */
/** One follower's calls of the reader helper. */
export class HelperCalls {
  private readonly runner: HelperRunner;
  private readonly pauses: CallPauses;
  private readonly clock: ModClock | undefined;
  /** Failures in a row of each kind of call, so a failed page-back never delays the live follow. */
  private readonly failures: Record<CallKind, number> = { live: 0, page: 0 };
  /** Done by `close`: every running call races it, so a pending pause or exec ends at once. */
  private readonly stop = Deferred.makeUnsafe<typeof CLOSED>();

  /**
   * @param {HelperRunner} runner - The helper runner of the terminal's machine.
   * @param {CallPauses} pauses - The pauses after failures and after an empty wait.
   * @param {ModClock} [clock] - The time and the pause; Effect's own clock when absent.
   */
  constructor(runner: HelperRunner, pauses: CallPauses, clock: ModClock | undefined) {
    this.runner = runner;
    this.pauses = pauses;
    this.clock = clock;
  }

  /**
   * Runs a call on the follower's clock; `close` interrupts it and it answers `closed`.
   *
   * @param {Effect.Effect<A>} call - The call.
   * @returns {Promise<A | typeof CLOSED>} Its answer; rejects only when the clock's sleep rejects.
   */
  run<A>(call: Effect.Effect<A>): Promise<A | typeof CLOSED> {
    if (Deferred.isDoneUnsafe(this.stop)) return Promise.resolve(CLOSED);
    return runOnClock(this.clock, Effect.raceFirst(call, Deferred.await(this.stop)));
  }

  /** Ends every running call with `closed`; no later one runs anything. */
  close(): void {
    Deferred.doneUnsafe(this.stop, Effect.succeed(CLOSED));
  }

  /**
   * One helper exec, after the pause that the failures before it call for.
   *
   * @param {string[]} args - The helper's command and its arguments.
   * @param {number} seconds - How long the helper may wait, 0 for no wait.
   * @param {CallKind} call - The kind of call the exec belongs to, whose failures and pauses count apart from the other's.
   * @returns {Effect.Effect<{ kind: "ran"; stdout: string } | Stopped>} What the helper printed, or why it printed
   *   nothing of use, counted as a failure. The caller says `succeeded` once it could read the output.
   */
  exec(args: string[], seconds: number, call: CallKind): Effect.Effect<{ kind: "ran"; stdout: string } | Stopped> {
    return Effect.gen({ self: this }, function* () {
      if (this.failures[call] > 0)
        yield* Effect.sleep(
          Math.min(this.pauses.backoffMs * 2 ** (this.failures[call] - 1), this.pauses.maximumBackoffMs),
        );
      const timeout = (seconds + EXEC_ALLOWANCE_SECONDS) * 1000;
      const run = yield* Effect.promise(() => this.runner.run(args, { timeout }));
      if (run.kind !== "ran") return this.failure(run.message, call, run.kind);
      if (run.code !== 0)
        return this.failure(`the reader helper stopped with status ${run.code}${complaintOf(run.stderr)}`, call);
      return { kind: "ran", stdout: run.stdout } as const;
    });
  }

  /** @param {CallKind} call - The kind of call that got an answer it could read, whose failures in a row end. */
  succeeded(call: CallKind): void {
    this.failures[call] = 0;
  }

  /**
   * A failure of one kind of call, which the next exec of that kind pauses for.
   *
   * @param {string} message - What failed.
   * @param {CallKind} call - The kind of call.
   * @param {"failed" | "unsupported"} [kind] - `unsupported` for a machine with no helper binary.
   * @returns {Stopped} The answer to give the caller.
   */
  failure(message: string, call: CallKind, kind: "failed" | "unsupported" = "failed"): Stopped {
    this.failures[call] += 1;
    return { kind, message };
  }

  /**
   * Answers idle once a wait that found nothing has lasted the minimum, so an answer that comes back at once never spins.
   *
   * @param {number} started - When the wait began, by the follower's clock.
   * @returns {Effect.Effect<typeof IDLE>} Idle.
   */
  quiet(started: number): Effect.Effect<typeof IDLE> {
    return Effect.gen({ self: this }, function* () {
      yield* Effect.sleep(Math.max(this.pauses.minimumWaitMs - ((yield* EffectClock.currentTimeMillis) - started), 0));
      return IDLE;
    });
  }
}
/* oxlint-enable no-unused-private-class-members */
