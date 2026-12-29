import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseSnapshot,
  type FollowLine,
  type HelperRun,
  type HelperRunners,
  type HelperTarget,
  type UsageSnapshot,
} from "@herdr-ade/agent-port";
import type { BindableTerminal, Binding, HcRun } from "../../src/bind/bind.ts";
import { createFollowerBelow, type NextAnswer } from "../../src/follow/follow.ts";
import type { ToldUsage } from "../../src/reader/read.ts";
import { RecordedUsageWatch, type RecordedWatchDeps, type UsageTally } from "../../src/usage/recorded-watch.ts";
import { FakeFollower, ManualClock, START } from "./watch-fakes.ts";

// One watch of a terminal whose agent records its usage in its transcript, driven through fakes of everything outside
// the process: Herdr's `hc`, the binder, the follower, the harness's tally and the clock. The fake tally counts the
// lines it was given, so what is published says which lines reached it.

const SESSION = "01a28c06-bb9a-77ca-a9f1-abfbdb4cb532";
const TRANSCRIPT = `/home/me/.pi/agent/sessions/--work--/${SESSION}.jsonl`;
const OTHER_SESSION = "99999999-8888-4777-8666-555555555555";
const OTHER_TRANSCRIPT = `/home/me/.pi/agent/sessions/--work--/${OTHER_SESSION}.jsonl`;

/** A tally that keeps the text of each line it was given; its usage counts them as input tokens. */
class CountingTally implements UsageTally {
  readonly texts: string[] = [];
  cleared = 0;
  add(lines: readonly FollowLine[]): void {
    for (const line of lines) this.texts.push(line.text);
  }
  clear(): void {
    this.cleared += 1;
    this.texts.length = 0;
  }
  usage() {
    return this.sums();
  }
  sums() {
    return this.texts.length === 0
      ? { model: null, tokens: null, costUsd: null }
      : {
          model: "fake-model",
          tokens: { input: this.texts.length, output: 0, cacheRead: 0, cacheWrite: 0 },
          costUsd: this.texts.length / 2,
        };
  }
}

let offset = 1_000_000;
const line = (text: string): FollowLine => {
  offset -= 100;
  return { start: offset, end: offset + text.length + 1, text };
};

const window = (...texts: string[]) => ({ kind: "lines" as const, lines: texts.map(line) });
const more = (...texts: string[]): NextAnswer => ({ kind: "lines", lines: texts.map(line), reset: false });
const replaced = (...texts: string[]): NextAnswer => ({ kind: "lines", lines: texts.map(line), reset: true });

const FOREGROUND = { pid: 1304, name: "pi", argv: ["pi"], cwd: "/work" };
const bound: Binding = { kind: "bound", agent: "pi", sessionId: SESSION, transcript: TRANSCRIPT };
const boundToOther: Binding = { kind: "bound", agent: "pi", sessionId: OTHER_SESSION, transcript: OTHER_TRANSCRIPT };

/** The helper's answer over `text`: the lines that start from `from` (a line start, or inside the line before one) to `until`. */
function answerOver(text: string, from: number, until: number, first: boolean): HelperRun {
  let start = from === 0 ? 0 : text.indexOf("\n", from - 1) + 1;
  const at = start;
  let out = "";
  while (start < until) {
    const end = text.indexOf("\n", start) + 1;
    out += `L\t0\t${start}\t${end}\t${text.slice(start, end - 1)}\n`;
    start = end;
  }
  const record = `F\t0\t${start}\t${text.length}\t0\t${first ? at : ""}\t801:1a2b3c\n`;
  return { kind: "ran", code: 0, stderr: "", stdout: out + record };
}

/** The helper's answer over `text` for a position: a `tail:W` or `before:E:W` window, or an offset to read on from. */
function answerAt(text: string, where: string): HelperRun {
  if (where.startsWith("tail:"))
    return answerOver(text, Math.max(0, text.length - Number(where.slice(5))), text.length, true);
  if (where.startsWith("before:")) {
    const [, end = 0, width = 0] = where.split(":").map(Number);
    return answerOver(text, Math.max(0, end - width), end, true);
  }
  const from = Number(where.split("@")[0]);
  return from < text.length
    ? answerOver(text, from, text.length, false)
    : { kind: "ran", code: 0, stdout: "", stderr: "" };
}

const lineOf = (n: number): string => `{"n":${String(n).padStart(4, "0")}}\n`;

/**
 * A file of `count` whole lines behind the helper's `follow` protocol, answered as the real helper answers: a window
 * gets the lines that start in it, an offset at the end gets nothing. `fails` says which calls fail, by their number
 * from 1 and their position argument; `append` writes more lines at the file's end, as the agent does.
 */
function helperOverFile(
  count: number,
  fails: (call: number, where: string) => boolean,
): HelperRunners & { append(lines: number): void } {
  const file = { text: Array.from({ length: count }, (_, n) => lineOf(n)).join(""), lines: count };
  let calls = 0;
  return {
    runnerFor: () => ({
      run: (args) => {
        const where = args[5] ?? "";
        calls += 1;
        return Promise.resolve(
          fails(calls, where) ? { kind: "failed", message: "ssh: connection lost" } : answerAt(file.text, where),
        );
      },
    }),
    append: (lines) => {
      for (let n = 0; n < lines; n += 1) file.text += lineOf((file.lines += 1));
    },
  };
}

/** Everything a watch reaches, with what it was asked of each. */
class Rig {
  readonly clock = new ManualClock();
  readonly published: UsageSnapshot[] = [];
  /** The session each published snapshot was said to be of. */
  readonly sessions: (string | undefined)[] = [];
  readonly binds: BindableTerminal[] = [];
  readonly follows: { target: HelperTarget; transcript: string; session: string }[] = [];
  readonly tallies: CountingTally[] = [];
  /** What tells each tally the size of the model's context. */
  readonly windowSizes: (() => number | undefined)[] = [];
  hc: HcRun = () =>
    Promise.resolve({
      code: 0,
      stdout: JSON.stringify({ foreground: FOREGROUND, status: null, turn: 0 }),
      stderr: "",
    });
  /** What the next binds answer, each used once; the last one is used again. */
  bindings: Binding[] = [bound];
  /** The followers the next follows get, each used once; the last one is used again. */
  followers: FakeFollower[] = [new FakeFollower([window("c")], [window("b"), window("a")])];
  tally: () => CountingTally & UsageTally = () => new CountingTally();
  watch: RecordedUsageWatch | undefined;

  get follower(): FakeFollower | undefined {
    return this.followers[0];
  }

  get last(): UsageSnapshot | undefined {
    return this.published.at(-1);
  }

  deps(): RecordedWatchDeps {
    return {
      agent: "pi",
      hc: (args) => this.hc(args),
      bind: (terminal) => {
        this.binds.push(terminal);
        return Promise.resolve((this.bindings.length > 1 ? this.bindings.shift() : this.bindings[0]) ?? bound);
      },
      follow: (target, transcript, session) => {
        this.follows.push({ target, transcript, session });
        const follower = this.followers.length > 1 ? this.followers.shift() : this.followers[0];
        if (follower === undefined) throw new Error("no follower scripted");
        return follower;
      },
      newTally: (windowSize) => {
        this.windowSizes.push(windowSize);
        const tally = this.tally();
        this.tallies.push(tally);
        return tally;
      },
      clock: this.clock,
    };
  }

  start(machine: string | null = "box", before?: ToldUsage): RecordedUsageWatch {
    const publish = (snapshot: UsageSnapshot, session?: string): void => {
      this.published.push(snapshot);
      this.sessions.push(session);
    };
    this.watch = new RecordedUsageWatch(this.deps(), { terminal: "box/t4", machine }, publish, before);
    return this.watch;
  }
}

describe("the usage watch of an agent that records its usage in its transcript", () => {
  it("sums the whole file: the newest window, then every earlier page down to the beginning", async () => {
    const rig = new Rig();
    rig.start();
    await rig.clock.advance(0);
    assert.deepEqual(rig.tallies[0]?.texts, ["c", "b", "a"]);
    assert.equal(rig.follower?.earliers, 3);
    assert.deepEqual(rig.last?.tokens, { input: 3, output: 0, cacheRead: 0, cacheWrite: 0 });
    assert.equal(rig.last?.costUsd, 1.5);
    rig.watch?.close();
  });

  describe("going on from what an earlier watch of the terminal told", () => {
    const toldBefore = async (): Promise<ToldUsage> => {
      const rig = new Rig();
      rig.start();
      await rig.clock.advance(0);
      rig.watch?.close();
      const session = rig.sessions.at(-1);
      assert.ok(rig.last);
      assert.notEqual(session, undefined);
      return { snapshot: rig.last, session };
    };
    const inputs = (rig: Rig) => rig.published.map(({ tokens }) => tokens?.input);

    it("publishes no sum of a part of the file, only the whole one", async () => {
      const before = await toldBefore();
      const rig = new Rig();
      rig.followers = [new FakeFollower([window("d")], [window("c"), window("b"), window("a")])];
      rig.start("box", before);
      await rig.clock.advance(0);
      assert.deepEqual(
        rig.published.map(({ tokens }) => tokens?.input),
        [4],
      );
      rig.watch?.close();
    });

    it("publishes nothing when the file sums to what it did", async () => {
      const before = await toldBefore();
      const rig = new Rig();
      rig.start("box", before);
      await rig.clock.advance(0);
      assert.deepEqual(rig.published, []);
      rig.watch?.close();
    });

    it("publishes each sum as it is read when the earlier watch was of another agent", async () => {
      const before = await toldBefore();
      const rig = new Rig();
      rig.start("box", { ...before, snapshot: { ...before.snapshot, agent: "codex" } });
      await rig.clock.advance(0);
      assert.deepEqual(
        rig.published.map(({ tokens }) => tokens?.input),
        [1, 2, 3],
      );
      rig.watch?.close();
    });

    it("shows nothing of the session before, then each sum, in another session", async () => {
      const before = await toldBefore();
      const rig = new Rig();
      rig.bindings = [boundToOther];
      rig.start("box", before);
      await rig.clock.advance(0);
      assert.deepEqual(inputs(rig), [undefined, 1, 2, 3]);
      rig.watch?.close();
    });

    it("tells the context and the limits of the newest window at once, with the sums as they were while a page fails", async () => {
      const before = await toldBefore();
      const five = { id: "primary", label: "5h", usedPercent: 40, resetsAt: null, minutes: 300 };
      const rig = new Rig();
      rig.tally = () => {
        const tally = new CountingTally();
        const usage = () =>
          tally.texts.length === 0
            ? tally.sums()
            : { ...tally.sums(), context: { used: tally.texts.length, size: 100 }, windows: [five] };
        return Object.assign(tally, { usage });
      };
      rig.followers = [new FakeFollower([window("c")], [{ kind: "failed", message: "ssh: connection lost" }])];
      rig.start("box", before);
      await rig.clock.advance(0);
      assert.deepEqual(
        rig.published.map(({ tokens, costUsd, context, windows }) => ({
          input: tokens?.input,
          costUsd,
          context,
          windows,
        })),
        [{ input: 3, costUsd: 1.5, context: { used: 1, size: 100 }, windows: [five] }],
      );
      rig.watch?.close();
    });

    /** What the newest window of a file says, whose earlier pages cannot be read, over a context told before. */
    const contextAfter = async (told: Partial<ReturnType<CountingTally["sums"]>>) => {
      const before = await toldBefore();
      const rig = new Rig();
      rig.tally = () => {
        const tally = new CountingTally();
        const usage = () => (tally.texts.length === 0 ? tally.sums() : { ...tally.sums(), context: null, ...told });
        return Object.assign(tally, { usage });
      };
      rig.followers = [new FakeFollower([window("c")], [{ kind: "failed", message: "ssh: connection lost" }])];
      rig.start("box", { ...before, snapshot: { ...before.snapshot, context: { used: 90, size: 100 } } });
      await rig.clock.advance(0);
      rig.watch?.close();
      return rig.published.map(({ context }) => context);
    };

    it("drops the context when the newest reply tells none, as after the conversation was made shorter", async () => {
      assert.deepEqual(await contextAfter({}), [null]);
    });

    it("keeps the context while the lines read tell the model and no reply", async () => {
      assert.deepEqual(await contextAfter({ tokens: null, costUsd: null }), []);
    });

    it("drops a limit once its reset passed, while the snapshot told before stands", async () => {
      const before = await toldBefore();
      const resetsAt = new Date(START + 15_000).toISOString();
      const five = { id: "primary", label: "5h", usedPercent: 40, resetsAt, minutes: 300 };
      const rig = new Rig();
      rig.followers = [new FakeFollower([])];
      rig.start("box", { ...before, snapshot: { ...before.snapshot, windows: [five] } });
      await rig.clock.advance(14_000);
      assert.equal(rig.published.length, 0);
      await rig.clock.advance(16_000);
      assert.deepEqual(
        rig.published.map(({ tokens, windows }) => ({ input: tokens?.input, windows })),
        [{ input: 3, windows: [] }],
      );
      rig.watch?.close();
    });

    it("shows no usage once the helper finds the terminal in no session, and keeps it while the session is only not found", async () => {
      const before = await toldBefore();
      const left = new Rig();
      left.bindings = [{ kind: "cant-tell", reason: "no session is it", store: "/home/me/.pi/agent/sessions" }];
      left.start("box", before);
      await left.clock.advance(0);
      assert.deepEqual(inputs(left), [undefined]);
      left.watch?.close();
      const empty = new Rig();
      empty.bindings = [{ kind: "cant-tell", reason: "no message yet", mayBeEmpty: true }];
      empty.start("box", before);
      await empty.clock.advance(0);
      assert.deepEqual(inputs(empty), [undefined]);
      empty.watch?.close();
      const same = new Rig();
      same.bindings = [{ kind: "cant-tell", reason: "no transcript yet", sessionId: SESSION }];
      same.start("box", before);
      await same.clock.advance(0);
      assert.deepEqual(same.published, []);
      same.watch?.close();
    });
  });

  it("tells the tally the size of the context last told with its own session", async () => {
    const rig = new Rig();
    const sized = (windowSize: number): Binding => ({ ...bound, windowSize });
    rig.bindings = [bound, sized(1000), bound, sized(2000)];
    rig.start();
    const sizes: (number | undefined)[] = [];
    for (let asks = 0; asks < 4; asks += 1) {
      await rig.clock.advance(asks === 0 ? 0 : 30_000);
      sizes.push(rig.windowSizes[0]?.());
    }
    assert.deepEqual([sizes, rig.windowSizes.length], [[undefined, 1000, 1000, 2000], 1]);
    rig.watch?.close();
  });

  it("publishes a snapshot of the schema, for the agent and the terminal, at the clock's time, with no context or limit", async () => {
    const rig = new Rig();
    rig.start();
    await rig.clock.advance(0);
    const snapshot = rig.last;
    assert.notEqual(snapshot, undefined);
    assert.deepEqual(parseSnapshot(JSON.stringify(snapshot)), snapshot);
    assert.equal(snapshot?.agent, "pi");
    assert.equal(snapshot?.terminal, "box/t4");
    assert.equal(snapshot?.at, new Date(START).toISOString());
    assert.equal(snapshot?.model, "fake-model");
    assert.equal(snapshot?.context, null);
    assert.deepEqual(snapshot?.windows, []);
    assert.equal(snapshot?.limitsNote, null);
    rig.watch?.close();
  });

  it("publishes the context and the limits a harness records, and drops a window once its reset passed", async () => {
    const rig = new Rig();
    const resetsAt = new Date(START + 45_000).toISOString();
    const five = { id: "primary", label: "5h", usedPercent: 40, resetsAt, minutes: 300 };
    const open = { id: "secondary", label: "7d", usedPercent: 10, resetsAt: null, minutes: 10_080 };
    rig.tally = () =>
      Object.assign(new CountingTally(), {
        usage: () => ({
          model: "m",
          tokens: null,
          costUsd: null,
          context: { used: 10, size: 100 },
          windows: [five, open],
        }),
      });
    rig.start();
    await rig.clock.advance(0);
    assert.deepEqual([rig.last?.context, rig.last?.windows], [{ used: 10, size: 100 }, [five, open]]);
    await rig.clock.advance(60_000);
    assert.deepEqual(rig.last?.windows, [open]);
    rig.watch?.close();
  });

  it("reads no page before the one that told all there is to tell", async () => {
    const rig = new Rig();
    rig.tally = () => {
      const tally = new CountingTally();
      return Object.assign(tally, { isWhole: () => tally.texts.includes("b") });
    };
    rig.start();
    await rig.clock.advance(0);
    assert.deepEqual(rig.tallies[0]?.texts, ["c", "b"]);
    assert.equal(rig.follower?.earliers, 1);
    rig.follower?.say(more("d"));
    await rig.clock.advance(0);
    assert.deepEqual(rig.tallies[0]?.texts, ["c", "b", "d"]);
    rig.watch?.close();
  });

  it("binds through the terminal's description on its machine, and follows the bound file there", async () => {
    const rig = new Rig();
    rig.start("box");
    await rig.clock.advance(0);
    assert.deepEqual(rig.binds[0], {
      terminal: "box/t4",
      machine: "box",
      local: false,
      foreground: FOREGROUND,
      turn: 0,
    });
    assert.deepEqual(rig.follows, [
      { target: { terminal: "box/t4", machine: "box", local: false }, transcript: TRANSCRIPT, session: SESSION },
    ]);
    rig.watch?.close();
  });

  it("binds with the title the terminal has, which tells some agents' sessions", async () => {
    const rig = new Rig();
    const stdout = JSON.stringify({ foreground: FOREGROUND, status: null, turn: 0, title: "⠙ Fix it | work" });
    rig.hc = () => Promise.resolve({ code: 0, stdout, stderr: "" });
    rig.start("box");
    await rig.clock.advance(0);
    assert.equal(rig.binds[0]?.title, "Fix it | work");
    rig.watch?.close();
  });

  it("adds what the agent writes next, and publishes again only when the usage changed", async () => {
    const rig = new Rig();
    rig.start();
    await rig.clock.advance(0);
    const before = rig.published.length;
    rig.follower?.say(more("d"));
    await rig.clock.advance(0);
    assert.deepEqual(rig.last?.tokens?.input, 4);
    assert.equal(rig.published.length, before + 1);
    rig.follower?.say({ kind: "idle" });
    await rig.clock.advance(200);
    assert.equal(rig.published.length, before + 1);
    rig.watch?.close();
  });

  it("starts the sums over when the file was replaced, and reads the new file's earlier pages again", async () => {
    const rig = new Rig();
    rig.start();
    await rig.clock.advance(0);
    const earliers = rig.follower?.earliers ?? 0;
    const cleared = rig.tallies[0]?.cleared ?? 0;
    rig.follower?.say(replaced("x"));
    await rig.clock.advance(0);
    assert.equal(rig.tallies[0]?.cleared, cleared + 1);
    assert.deepEqual(rig.tallies[0]?.texts, ["x"]);
    assert.equal(rig.follower?.earliers, earliers + 1);
    assert.equal(rig.last?.tokens?.input, 1);
    rig.watch?.close();
  });

  it("publishes nothing while the terminal's session cannot be told, and asks again every 30 s", async () => {
    const rig = new Rig();
    rig.bindings = [{ kind: "cant-tell", reason: "no --session" }];
    rig.start();
    await rig.clock.advance(0);
    assert.deepEqual(rig.published, []);
    assert.equal(rig.binds.length, 1);
    await rig.clock.advance(30_000);
    assert.equal(rig.binds.length, 2);
    assert.deepEqual(rig.follows, []);
    rig.watch?.close();
  });

  it("moves to another session with a new tally, and publishes an empty snapshot until the new file answers", async () => {
    const rig = new Rig();
    const first = new FakeFollower([window("c")], [window("b"), window("a")]);
    rig.followers = [first, new FakeFollower([])];
    rig.bindings = [bound, boundToOther];
    rig.start();
    await rig.clock.advance(0);
    await rig.clock.advance(30_000);
    assert.equal(first.closed, true);
    assert.equal(rig.follows.at(-1)?.transcript, OTHER_TRANSCRIPT);
    assert.equal(rig.tallies.length, 2);
    assert.deepEqual(
      { model: rig.last?.model, tokens: rig.last?.tokens, costUsd: rig.last?.costUsd },
      { model: null, tokens: null, costUsd: null },
    );
    rig.watch?.close();
  });

  it("lets go of a session the terminal is known to have left, and keeps one while nothing is known", async () => {
    const said = (more: object): Binding => ({ kind: "cant-tell", reason: "none", ...more });
    for (const [answer, leaves] of [
      [said({ sessionId: OTHER_SESSION }), true],
      [said({ store: "/home/me/.codex/sessions" }), true],
      [said({ sessionId: SESSION }), false],
      [said({ mayBeEmpty: true }), false],
      [said({}), false],
    ] as const) {
      const rig = new Rig();
      rig.bindings = [bound, answer];
      rig.start();
      await rig.clock.advance(0);
      assert.notEqual(rig.last?.tokens, null);
      await rig.clock.advance(30_000);
      assert.deepEqual([rig.last?.tokens === null, rig.follower?.closed], [leaves, leaves], JSON.stringify(answer));
      rig.watch?.close();
    }
  });

  it("keeps the same session's follower when the terminal is asked about again", async () => {
    const rig = new Rig();
    rig.start();
    await rig.clock.advance(0);
    await rig.clock.advance(30_000);
    assert.equal(rig.follows.length, 1);
    assert.equal(rig.tallies.length, 1);
    rig.watch?.close();
  });

  it("waits longer after each failed call, from 250 ms, and goes on after a call that answers", async () => {
    const rig = new Rig();
    rig.followers = [
      new FakeFollower(
        [
          { kind: "failed", message: "the helper is busy" },
          { kind: "failed", message: "the helper is busy" },
          window("c"),
        ],
        [],
      ),
    ];
    rig.start();
    await rig.clock.advance(0);
    assert.deepEqual(rig.follower?.calls, ["open"]);
    await rig.clock.advance(250);
    assert.deepEqual(rig.follower?.calls, ["open", "open"]);
    await rig.clock.advance(400);
    assert.deepEqual(rig.follower?.calls, ["open", "open"]);
    await rig.clock.advance(100);
    assert.deepEqual(rig.follower?.calls.slice(0, 4), ["open", "open", "open", "earlier"]);
    assert.equal(rig.last?.tokens?.input, 1);
    rig.watch?.close();
  });

  it("reads the new file again when it was replaced while earlier pages were read, with the real follower", async () => {
    const rig = new Rig();
    const identity = "801:1a2b3c";
    const other = "801:9f9f9f";
    const record = (start: number, end: number, text: string, size: number, first: number, of: string): HelperRun => ({
      kind: "ran",
      code: 0,
      stdout: `L\t0\t${start}\t${end}\t${text}\n` + `F\t0\t${end}\t${size}\t0\t${first}\t${of}\n`,
      stderr: "",
    });
    const asked: string[] = [];
    let tails = 0;
    const runners: HelperRunners = {
      runnerFor: () => ({
        run: (args) => {
          const where = args[5] ?? "";
          asked.push(where);
          if (where.startsWith("tail:")) {
            tails += 1;
            return Promise.resolve(
              tails === 1 ? record(300, 360, "a", 360, 300, identity) : record(0, 40, "new", 40, 0, other),
            );
          }
          if (where.startsWith("before:")) return Promise.resolve(record(260, 300, "other", 360, 260, other));
          return new Promise<HelperRun>(() => undefined);
        },
      }),
    };
    const root = "/home/me/.pi/agent/sessions";
    const watch = new RecordedUsageWatch(
      {
        ...rig.deps(),
        follow: (target, transcript) => createFollowerBelow(runners, target, root, transcript, { clock: rig.clock }),
      },
      { terminal: "box/t4", machine: "box" },
      (snapshot) => rig.published.push(snapshot),
    );
    await rig.clock.advance(0);
    await rig.clock.advance(1000);
    watch.close();
    assert.deepEqual(rig.tallies[0]?.texts, ["new"]);
    assert.deepEqual(
      asked.filter((where) => !/^[0-9]/.test(where)).map((where) => where.split(":")[0]),
      ["tail", "before", "tail"],
    );
  });

  /** A watch of the rig's terminal that follows through the real follower over `runners`, with windows of 100 bytes. */
  const followingFile = (rig: Rig, runners: HelperRunners): RecordedUsageWatch =>
    new RecordedUsageWatch(
      {
        ...rig.deps(),
        follow: (target, transcript) =>
          createFollowerBelow(runners, target, "/home/me/.pi/agent/sessions", transcript, {
            clock: rig.clock,
            window: 100,
            earlierWindow: 100,
          }),
      },
      { terminal: "box/t4", machine: "box" },
      (snapshot) => rig.published.push(snapshot),
    );

  it("sums the whole file after a page and the call after it both failed", async () => {
    const rig = new Rig();
    const watch = followingFile(
      rig,
      helperOverFile(40, (call) => call === 2 || call === 3),
    );
    for (let step = 0; step < 120; step += 1) await rig.clock.advance(1000);
    watch.close();
    assert.equal(rig.last?.tokens?.input, 40);
  });

  it("counts what the agent writes while an earlier page keeps failing, and publishes no smaller sum", async () => {
    const rig = new Rig();
    const helper = helperOverFile(
      40,
      (_call, where) => where.startsWith("before:") && Number(where.split(":")[1]) < 250,
    );
    const watch = followingFile(rig, helper);
    for (let step = 0; step < 60; step += 1) await rig.clock.advance(1000);
    const before = rig.last?.tokens?.input ?? 0;
    helper.append(1);
    for (let step = 0; step < 60; step += 1) await rig.clock.advance(1000);
    watch.close();
    assert.equal(rig.last?.tokens?.input, before + 1);
    const sums = rig.published.map((snapshot) => snapshot.tokens?.input ?? 0);
    assert.ok(sums.length > 0);
    assert.deepEqual(
      sums,
      [...sums].sort((a, b) => a - b),
    );
  });

  it("starts the sums over when another follower opens the same session's file", async () => {
    const rig = new Rig();
    const first = new FakeFollower([window("c")]);
    first.say({ kind: "refused", reason: "the file went out of reach" });
    rig.followers = [first, new FakeFollower([window("c")])];
    rig.start();
    await rig.clock.advance(0);
    await rig.clock.advance(30_000);
    assert.equal(rig.follows.length, 2);
    assert.deepEqual(rig.tallies[0]?.texts, ["c"]);
    assert.equal(rig.last?.tokens?.input, 1);
    rig.watch?.close();
  });

  it("builds another follower at the next check when the follower refused the file", async () => {
    const rig = new Rig();
    rig.followers = [
      new FakeFollower([{ kind: "refused", reason: "not followable" }]),
      new FakeFollower([window("c")]),
    ];
    rig.start();
    await rig.clock.advance(0);
    assert.equal(rig.follows.length, 1);
    await rig.clock.advance(30_000);
    assert.equal(rig.follows.length, 2);
    assert.equal(rig.last?.tokens?.input, 1);
    rig.watch?.close();
  });

  it("closes its follower and publishes nothing more once closed", async () => {
    const rig = new Rig();
    rig.start();
    await rig.clock.advance(0);
    const count = rig.published.length;
    rig.watch?.close();
    rig.follower?.say(more("d"));
    await rig.clock.advance(30_000);
    assert.equal(rig.follower?.closed, true);
    assert.equal(rig.published.length, count);
  });
});
