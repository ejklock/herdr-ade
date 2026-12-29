import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { HelperRun, HelperRunners, UsageSnapshot } from "@herdr-ade/agent-port";
import { harnessFor, usageWatcherOf } from "../../src/adapters/registry.ts";
import { UsagePublisher, type StartWatch, type ToldUsage, type UsageTarget } from "../../src/reader/read.ts";

const CLAUDE = "claude";
const PI = "pi";

const target = (terminal: string, machine: string | null = null, program = CLAUDE): UsageTarget => ({
  terminal,
  machine,
  program,
});

const snapshot = (terminal: string, used = 10): UsageSnapshot => ({
  version: 1,
  agent: "claude-code",
  terminal,
  at: "2026-12-21T10:00:00.000Z",
  model: "claude-opus-4-1",
  context: { used, size: 200_000 },
  tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 },
  costUsd: null,
  limitsNote: null,
  windows: [],
});

/** Herdr's shared state as a store: what any mod reads back, and how many sets made every mod redraw. */
class SharedStore {
  readonly values = new Map<string, unknown>();
  sets = 0;
  shared = (key: string): unknown => this.values.get(key);
  setShared = (key: string, value: unknown): null => {
    this.sets += 1;
    // Herdr hands each mod its own copy of a shared value, so a later change to the set object is not seen.
    this.values.set(key, structuredClone(value));
    return null;
  };
}

type Started = {
  target: UsageTarget;
  publish: (snapshot: UsageSnapshot, session?: string) => void;
  before: ToldUsage | undefined;
  closed: boolean;
};

/** A start of watches that records each one, and starts none for a program in `without`, as the registry does for a harness with no usage part. */
class Watches {
  readonly started: Started[] = [];
  private readonly without: readonly string[] = [PI];
  start: StartWatch = (wanted, publish, before) => {
    if (this.without.includes(wanted.program)) return undefined;
    const entry: Started = { target: wanted, publish, before, closed: false };
    this.started.push(entry);
    return {
      close: () => {
        entry.closed = true;
      },
    };
  };
}

describe("publishing the wanted terminals' snapshots", () => {
  const setUp = () => {
    const store = new SharedStore();
    const watches = new Watches();
    const publisher = new UsagePublisher({
      shared: store.shared,
      setShared: store.setShared,
      startWatch: watches.start,
    });
    /** The chats on screen, with the terminals that are there and show no chat. */
    const reconcile = (wanted: UsageTarget[], others: string[] = []) =>
      publisher.reconcile({ wanted, listed: new Set([...wanted.map(({ terminal }) => terminal), ...others]) });
    return { store, watches, publisher, reconcile };
  };

  it("starts nothing for an empty want, and publishes an empty map once", () => {
    const { store, watches, reconcile } = setUp();
    reconcile([]);
    reconcile([]);
    assert.equal(watches.started.length, 0);
    assert.equal(store.sets, 1);
    assert.deepEqual(store.values.get("usage.byTerminal"), {});
  });

  it("starts one watch for a new terminal, given its machine and program", () => {
    const { watches, reconcile } = setUp();
    reconcile([target("box/t3", "box")]);
    assert.deepEqual(
      watches.started.map((started) => started.target),
      [target("box/t3", "box")],
    );
  });

  it("starts no second watch when the same terminal is wanted again", () => {
    const { watches, reconcile } = setUp();
    reconcile([target("t1")]);
    reconcile([target("t1")]);
    reconcile([target("t1"), target("t2")]);
    assert.deepEqual(
      watches.started.map((started) => started.target.terminal),
      ["t1", "t2"],
    );
  });

  it("closes the watch of a terminal that is gone and removes its snapshot", () => {
    const { store, watches, reconcile } = setUp();
    reconcile([target("t1"), target("t2")]);
    watches.started[0]?.publish(snapshot("t1"));
    watches.started[1]?.publish(snapshot("t2"));
    reconcile([target("t2")]);
    assert.deepEqual(
      watches.started.map((started) => started.closed),
      [true, false],
    );
    assert.deepEqual(store.values.get("usage.byTerminal"), { t2: snapshot("t2") });
  });

  it("starts nothing for a program with no usage part", () => {
    const { store, watches, reconcile } = setUp();
    reconcile([target("t1", null, PI)]);
    assert.equal(watches.started.length, 0);
    assert.deepEqual(store.values.get("usage.byTerminal"), {});
  });

  it("publishes a watch's snapshot keyed by Herdr's terminal id", () => {
    const { store, watches, reconcile } = setUp();
    reconcile([target("box/t3", "box")]);
    watches.started[0]?.publish(snapshot("box/t3"));
    assert.deepEqual(store.values.get("usage.byTerminal"), { "box/t3": snapshot("box/t3") });
  });

  it("sets the shared key only when the published map changed", () => {
    const { store, watches, reconcile } = setUp();
    reconcile([target("t1")]);
    const setsAtStart = store.sets;
    watches.started[0]?.publish(snapshot("t1"));
    watches.started[0]?.publish(snapshot("t1"));
    reconcile([target("t1")]);
    assert.equal(store.sets, setsAtStart + 1);
    watches.started[0]?.publish(snapshot("t1", 20));
    assert.equal(store.sets, setsAtStart + 2);
  });

  it("drops a snapshot that arrives after its terminal left", () => {
    const { store, watches, reconcile } = setUp();
    reconcile([target("t1")]);
    reconcile([]);
    const sets = store.sets;
    watches.started[0]?.publish(snapshot("t1"));
    assert.equal(store.sets, sets);
    assert.deepEqual(store.values.get("usage.byTerminal"), {});
  });

  it("drops a snapshot of a watch that a restart replaced", () => {
    const { store, watches, reconcile } = setUp();
    reconcile([target("t1", null, CLAUDE)]);
    reconcile([target("t1", "box", CLAUDE)]);
    assert.deepEqual(
      watches.started.map((started) => started.closed),
      [true, false],
    );
    watches.started[0]?.publish(snapshot("t1", 1));
    assert.deepEqual(store.values.get("usage.byTerminal"), {});
    watches.started[1]?.publish(snapshot("t1", 2));
    assert.deepEqual(store.values.get("usage.byTerminal"), { t1: snapshot("t1", 2) });
  });

  it("removes a snapshot another mod left in the shared key when the terminal is not wanted", () => {
    const { store, reconcile } = setUp();
    store.values.set("usage.byTerminal", { t9: snapshot("t9") });
    reconcile([]);
    assert.deepEqual(store.values.get("usage.byTerminal"), {});
  });

  it("closes every watch when it is closed, and publishes nothing from them afterwards", () => {
    const { store, watches, publisher, reconcile } = setUp();
    reconcile([target("t1"), target("t2")]);
    watches.started[0]?.publish(snapshot("t1"));
    const sets = store.sets;
    publisher.close();
    assert.deepEqual(
      watches.started.map((started) => started.closed),
      [true, true],
    );
    watches.started[1]?.publish(snapshot("t2"));
    assert.equal(store.sets, sets);
    assert.deepEqual(store.values.get("usage.byTerminal"), { t1: snapshot("t1") });
  });

  it("keeps the last snapshot of a terminal whose chat left the screen, with no watch running for it and no write, until the terminal goes", () => {
    const { store, watches, reconcile } = setUp();
    reconcile([target("t1")]);
    watches.started[0]?.publish(snapshot("t1"));
    const sets = store.sets;
    reconcile([], ["t1"]);
    assert.equal(watches.started[0]?.closed, true);
    assert.deepEqual(store.values.get("usage.byTerminal"), { t1: snapshot("t1") });
    reconcile([target("t1")]);
    assert.deepEqual([watches.started.length, store.values.get("usage.byTerminal")], [2, { t1: snapshot("t1") }]);
    assert.equal(store.sets, sets);
    reconcile([]);
    assert.deepEqual(store.values.get("usage.byTerminal"), {});
  });

  it("hands the watch of a chat that comes back on screen its last snapshot with its session, and none to one that replaces a running watch", () => {
    const { watches, reconcile } = setUp();
    reconcile([target("t1")]);
    watches.started[0]?.publish(snapshot("t1"), "s1");
    reconcile([], ["t1"]);
    reconcile([target("t1")]);
    reconcile([target("t1", "box")]);
    assert.deepEqual(
      watches.started.map(({ before }) => before),
      [undefined, { snapshot: snapshot("t1"), session: "s1" }, undefined],
    );
  });

  it("forgets what a terminal told once its chat comes back for another program or machine", () => {
    for (const other of [target("t1", null, "codex"), target("t1", "box")]) {
      const { store, watches, reconcile } = setUp();
      reconcile([target("t1")]);
      watches.started[0]?.publish(snapshot("t1"), "s1");
      reconcile([], ["t1"]);
      reconcile([other]);
      assert.equal(watches.started[1]?.before, undefined);
      assert.deepEqual(store.values.get("usage.byTerminal"), {});
    }
  });

  it("goes on with a watch while Herdr names no program for its terminal, and starts none for one with no name", () => {
    const { watches, reconcile } = setUp();
    reconcile([target("t1", null, "")]);
    assert.equal(watches.started.length, 0);
    reconcile([target("t1")]);
    reconcile([target("t1", null, "")]);
    assert.deepEqual(
      watches.started.map((started) => started.closed),
      [false],
    );
  });
});

describe("the watches the registry starts", () => {
  const ran = (stdout: string): HelperRun => ({ kind: "ran", code: 0, stdout, stderr: "" });
  const runners: HelperRunners = { runnerFor: () => ({ run: async () => ran("") }) };

  const wire = () => {
    const asked: string[][] = [];
    const clock = { now: () => 0, sleep: () => new Promise<void>(() => undefined) };
    const hc = (args: string[]) => {
      asked.push(args);
      return Promise.resolve({ code: 1, stdout: "", stderr: "no such terminal" });
    };
    const host = {
      appHome: () => "/app",
      readTextFile: () => Promise.resolve(null),
      writeTextFile: () => Promise.resolve(null),
    };
    const exec = () => Promise.resolve({ code: 1, stdout: "", stderr: "not asked in this test" });
    return { asked, start: usageWatcherOf({ runners, clock, hc, exec, host }) };
  };

  it("asks the agent's own claude for the limits, on the terminal's machine, once a Claude Code terminal is bound", async () => {
    const session = "0b1c2d3e-0000-4000-8000-000000000000";
    const transcript = `/home/me/.claude/projects/-work/${session}.jsonl`;
    const boundRunners: HelperRunners = {
      runnerFor: () => ({ run: async (args) => ran(args[0] === "bind" ? `${session}\n${transcript}\n` : "") }),
    };
    const foreground = { pid: 42, name: "claude", argv: ["claude"], cwd: "/work" };
    const hc = () => Promise.resolve({ code: 0, stdout: JSON.stringify({ foreground, turn: 1 }), stderr: "" });
    const calls: { command: string; args: string[]; on: string | null | undefined }[] = [];
    const exec = (command: string, args: string[] = [], options?: { on?: string | null }) => {
      calls.push({ command, args, on: options?.on });
      return Promise.resolve({ code: 0, stdout: "", stderr: "" });
    };
    const clock = { now: () => 0, sleep: () => new Promise<void>(() => undefined) };
    const host = {
      appHome: () => "/app",
      readTextFile: () => Promise.resolve(null),
      writeTextFile: () => Promise.resolve(null),
    };
    const start = usageWatcherOf({ runners: boundRunners, clock, hc, exec, host });
    const watch = start(target("box/t1", "box"), () => undefined);
    for (let turn = 0; turn < 50 && calls.length === 0; turn += 1)
      await new Promise((resolve) => setImmediate(resolve));
    watch?.close();
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.command, "sh");
    assert.equal(calls[0]?.on, "box");
    assert.deepEqual(calls[0]?.args.slice(2), ["claude-limits", "/work", "/home/me/.claude", "claude"]);
    assert.equal(calls[0]?.args[1]?.includes("--strict-mcp-config"), true);
  });

  /** What a watch of the program publishes, started by the registry over a helper that answers the same each time. */
  const publishedBy = async (program: string, before?: ToldUsage): Promise<ToldUsage[]> => {
    const session = "01a28c06-bb9a-77ca-a9f1-abfbdb4cb532";
    const root = program === PI ? "/home/me/.pi/agent/sessions/--work--" : "/home/me/.claude/projects/-work";
    const reply = JSON.stringify(
      program === PI
        ? {
            type: "message",
            message: {
              role: "assistant",
              model: "claude-sonnet-4-5",
              usage: { input: 10, output: 2, cacheRead: 100, cacheWrite: 5, cost: { total: 0.25 } },
            },
          }
        : { type: "assistant", message: { model: "claude-opus-4-1", usage: { input_tokens: 10, output_tokens: 2 } } },
    );
    let follows = 0;
    const answer = (command: string | undefined): HelperRun => {
      if (command === "bind" || command === "pi-session") return ran(`${session}\n${root}/${session}.jsonl\n`);
      if (command !== "follow") return { kind: "failed", message: "ssh: connection lost" };
      follows += 1;
      const size = reply.length + 1;
      const row = follows === 1 ? `L\t0\t0\t${size}\t${reply}\n` : "";
      return ran(`${row}F\t0\t${size}\t${size}\t0\t${follows === 1 ? 0 : ""}\t801:1a2b3c\n`);
    };
    const foreground = { pid: 42, name: program, argv: [program], cwd: "/work" };
    const start = usageWatcherOf({
      runners: { runnerFor: () => ({ run: async (args) => answer(args[0]) }) },
      clock: { now: () => 0, sleep: () => new Promise<void>(() => undefined) },
      hc: () => Promise.resolve({ code: 0, stdout: JSON.stringify({ foreground, status: null, turn: 1 }), stderr: "" }),
      exec: () => Promise.resolve({ code: 1, stdout: "", stderr: "no limits in this test" }),
      host: {
        appHome: () => "/app",
        readTextFile: () => Promise.resolve(null),
        writeTextFile: () => Promise.resolve(null),
      },
    });
    const told: ToldUsage[] = [];
    const watch = start(
      target("t1", null, program),
      (shown, of) => told.push({ snapshot: shown, session: of }),
      before,
    );
    for (let tick = 0; tick < 30; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    watch?.close();
    return told;
  };

  for (const program of [CLAUDE, PI]) {
    it(`has the watch of a ${program} terminal go on from what an earlier one told`, async () => {
      const before = (await publishedBy(program)).at(-1);
      assert.ok(before);
      assert.notEqual(before.snapshot.model, null);
      assert.deepEqual(await publishedBy(program, before), []);
    });
  }

  it("has a usage part for Claude Code and for Pi", () => {
    assert.notEqual(harnessFor(CLAUDE)?.usage, undefined);
    assert.notEqual(harnessFor(PI)?.usage, undefined);
  });

  it("starts a watch of a Claude Code terminal, which asks Herdr about the terminal", async () => {
    const { asked, start } = wire();
    const watch = start(target("t1"), () => undefined);
    await new Promise((resolve) => setImmediate(resolve));
    watch?.close();
    assert.deepEqual(asked, [["get", "t1", "--json"]]);
  });

  it("starts nothing, and asks Herdr about nothing, for a program no harness is known for", async () => {
    const { asked, start } = wire();
    assert.equal(
      start(target("t2", null, "shell"), () => undefined),
      undefined,
    );
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(asked, []);
  });

  it("starts a watch of a Pi terminal that publishes the usage its session file recorded, read through the helper of its machine", async () => {
    const session = "01a28c06-bb9a-77ca-a9f1-abfbdb4cb532";
    const file = `/home/me/.pi/agent/sessions/--work--/${session}.jsonl`;
    const reply = JSON.stringify({
      type: "message",
      message: {
        role: "assistant",
        model: "claude-sonnet-4-5",
        usage: { input: 10, output: 2, cacheRead: 100, cacheWrite: 5, cost: { total: 0.25 } },
      },
    });
    const runs: { target: unknown; args: string[] }[] = [];
    const piRunners: HelperRunners = {
      runnerFor: (target) => ({
        run: async (args) => {
          runs.push({ target, args });
          if (args[0] === "pi-session") return ran(`${session}\n${file}\n`);
          const first = runs.length === 2;
          return ran(
            (first ? `L\t0\t0\t${reply.length + 1}\t${reply}\n` : "") +
              `F\t0\t${reply.length + 1}\t${reply.length + 1}\t0\t${first ? 0 : ""}\t801:1a2b3c\n`,
          );
        },
      }),
    };
    const described = {
      foreground: { argv: ["pi"], cwd: "/work", name: "pi", pid: 1304 },
      status: null,
      turn: 0,
    };
    const hc = () => Promise.resolve({ code: 0, stdout: JSON.stringify(described), stderr: "" });
    const host = {
      appHome: () => "/app",
      readTextFile: () => Promise.resolve(null),
      writeTextFile: () => Promise.resolve(null),
    };
    const clock = { now: () => 0, sleep: () => new Promise<void>(() => undefined) };
    const published: UsageSnapshot[] = [];
    const exec = () => Promise.resolve({ code: 1, stdout: "", stderr: "Pi's usage runs no program" });
    const watch = usageWatcherOf({ runners: piRunners, clock, hc, exec, host })(
      target("box/t4", "box", PI),
      (snapshot) => published.push(snapshot),
    );
    for (let tick = 0; tick < 20; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    watch?.close();
    assert.deepEqual(runs[0]?.target, { terminal: "box/t4", machine: "box", local: false });
    assert.deepEqual(runs[0]?.args, ["pi-session", "1304"]);
    assert.deepEqual([runs[1]?.args[0], runs[1]?.args[1]], ["follow", "/home/me/.pi/agent/sessions"]);
    const last = published.at(-1);
    assert.deepEqual(
      { agent: last?.agent, model: last?.model, tokens: last?.tokens, costUsd: last?.costUsd, context: last?.context },
      {
        agent: "pi",
        model: "claude-sonnet-4-5",
        tokens: { input: 10, output: 2, cacheRead: 100, cacheWrite: 5 },
        costUsd: 0.25,
        context: null,
      },
    );
  });

  it("starts a watch of a Pi that told Herdr no conversation yet, which follows nothing and publishes nothing", async () => {
    const runs: string[][] = [];
    const piRunners: HelperRunners = {
      runnerFor: () => ({
        run: async (args) => {
          runs.push(args);
          return ran("can't tell\n");
        },
      }),
    };
    const described = {
      foreground: { argv: ["pi"], cwd: "/work", name: "pi", pid: 1097 },
      status: null,
      turn: 0,
    };
    const hc = () => Promise.resolve({ code: 0, stdout: JSON.stringify(described), stderr: "" });
    const host = {
      appHome: () => "/app",
      readTextFile: () => Promise.resolve(null),
      writeTextFile: () => Promise.resolve(null),
    };
    const clock = { now: () => 0, sleep: () => new Promise<void>(() => undefined) };
    const published: UsageSnapshot[] = [];
    const exec = () => Promise.resolve({ code: 1, stdout: "", stderr: "Pi's usage runs no program" });
    const watch = usageWatcherOf({ runners: piRunners, clock, hc, exec, host })(
      target("box/t4", "box", PI),
      (snapshot) => published.push(snapshot),
    );
    for (let tick = 0; tick < 20; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    watch?.close();
    assert.deepEqual([runs, published], [[["pi-session", "1097"]], []]);
  });
});
