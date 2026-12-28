// The readings of the app's terminals, over lists that are fakes and count how often each is read.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { terminalReads, type TerminalHost, type TerminalReads } from "#adapters/terminals.ts";
import { statusOfTerminal } from "#chat-view/state.ts";

const program = { key: "claude", name: "Claude Code", agent: true };

/** The readings over one agent, "t1", and the terminal "t2", which only the terminal list knows; and what was read. */
function listed() {
  const read: string[] = [];
  const counted =
    <Row>(name: string, rows: Row[]) =>
    (): Row[] => {
      read.push(name);
      return rows;
    };
  const host = {
    agents: counted("agents", [{ address: "t1", status: "working", program }]),
    panes: counted("panes", []),
    terminals: counted("terminals", [
      { address: "t1", status: "idle", program },
      { address: "t2", status: "blocked", program },
    ]),
  } as unknown as TerminalHost;
  return { reads: terminalReads(host), read };
}

describe("the keys pressed in a terminal", () => {
  const readsOf = (key: string, status = "working"): TerminalReads =>
    terminalReads({
      agents: () => [],
      panes: () => [],
      terminals: () => [{ address: "t1", status, program: { key, name: key, agent: true } }],
    } as unknown as TerminalHost);

  it("are, to stop its turn, those of the program it runs, none for one that Herdr's own stop key stops", () => {
    assert.deepEqual(readsOf("opencode").stopKeys("t1"), ["esc", "esc"]);
    assert.equal(readsOf("claude").stopKeys("t1"), undefined);
    assert.equal(listed().reads.stopKeys("gone"), undefined);
  });

  it("are asked for only in a turn, to stop it, for a program they would close", () => {
    assert.equal(readsOf("goose").stopKeysClose("t1"), true);
    assert.equal(readsOf("grok").stopKeysClose("t1"), false);
    assert.equal(listed().reads.stopKeysClose("gone"), false);
  });

  it("are, before a shell command, those of the program it runs, an empty list for one that takes none and nothing for one that takes it pasted", () => {
    assert.deepEqual(readsOf("grok").shellKeys("t1"), ["shift+1"]);
    assert.deepEqual(readsOf("antigravity").shellKeys("t1"), []);
    assert.equal(readsOf("claude").shellKeys("t1"), undefined);
    assert.equal(listed().reads.shellKeys("gone"), undefined);
  });

  it("wait for the end of its turn, when they are a message, for a program that takes none while it works", () => {
    assert.equal(readsOf("goose").holdsMessages("t1"), true);
    assert.equal(readsOf("claude").holdsMessages("t1"), false);
    assert.equal(listed().reads.holdsMessages("gone"), false);
  });

  it("stay shown, when they are a message, for a program that writes it late, while it is in the turn", () => {
    assert.equal(readsOf("command-code").writesLate("t1"), true);
    assert.equal(readsOf("command-code", "blocked").writesLate("t1"), true);
    assert.equal(readsOf("command-code", "idle").writesLate("t1"), false);
    assert.equal(readsOf("claude").writesLate("t1"), false);
    assert.equal(listed().reads.writesLate("gone"), false);
  });
});

describe("the branch the drawing shows", () => {
  const branch = (terminal: string | undefined, panes: object[], places: () => unknown) =>
    terminalReads({
      agents: () => [],
      panes: () => panes,
      terminals: () => [],
      settings: () => ({}),
      layoutOptions: () => ({}),
      theme: () => ({}),
      window: () => null,
      local: () => undefined,
      places,
      usage: () => undefined,
    } as unknown as TerminalHost).appSeen(terminal).branch;
  const PLACES = { t1: { folder: "/w/app", branch: "fix/login" }, t2: { folder: "/w/none", branch: null } };
  const unread = (): never => assert.fail("read with the terminal in a pane");
  const chat = { pane: "c1", terminal: null, tab: "tab", mod: "chat-view", branch: null };

  it("is that of the pane that shows the terminal", () => {
    assert.equal(branch("t1", [chat, { pane: "p1", terminal: "t1", tab: "tab", branch: "main" }], unread), "main");
    assert.equal(branch("t1", [{ pane: "p1", terminal: "t1", tab: "tab", branch: null }], unread), null);
    assert.equal(branch(undefined, [chat], unread), undefined);
  });

  it("is the one looked up for a terminal behind its chat, and undefined for one not looked up", () => {
    assert.equal(
      branch("t1", [chat], () => PLACES),
      "fix/login",
    );
    assert.equal(
      branch("t2", [chat], () => PLACES),
      null,
    );
    assert.equal(
      branch("t3", [chat], () => PLACES),
      undefined,
    );
    assert.equal(
      branch("t1", [chat], () => undefined),
      undefined,
    );
  });
});

describe("the usage the drawing shows", () => {
  const snapshot = { version: 1, agent: "claude-code", terminal: "t1", at: "2026-12-26T12:00:00Z", windows: [] };
  const usage = (terminal: string | undefined, byTerminal: unknown) =>
    terminalReads({
      agents: () => [],
      panes: () => [],
      terminals: () => [],
      settings: () => ({}),
      layoutOptions: () => ({}),
      theme: () => ({}),
      window: () => null,
      local: () => undefined,
      places: () => undefined,
      usage: () => byTerminal,
    } as unknown as TerminalHost).appSeen(terminal).usage;

  it("is the one published for the pane's terminal", () => {
    assert.equal(usage("t1", { t1: snapshot, t2: { ...snapshot, terminal: "t2" } })?.terminal, "t1");
  });

  it("is none for a pane that names no terminal, one not published and a value of another shape", () => {
    for (const [terminal, value] of [
      [undefined, { t1: snapshot }],
      ["t9", { t1: snapshot }],
      ["constructor", {}],
      ["t1", { t1: { ...snapshot, version: 2 } }],
      ["t1", "none"],
      ["t1", undefined],
    ] as const)
      assert.equal(usage(terminal, value), undefined);
  });
});

describe("the status of an agent that reports none", () => {
  const statusOf = (row: object) => {
    const terminals = [{ address: "t1", program: { key: "gemini", name: "Gemini", agent: true }, ...row }];
    const host = { agents: () => [], panes: () => [], terminals: () => terminals } as unknown as TerminalHost;
    return statusOfTerminal("t1", terminalReads(host).statusLists());
  };

  it("is told from the title of a Gemini terminal, and a wait on the person when it has none", () => {
    assert.equal(statusOf({ status: null, title: "✋  Action Required (work)" }), "blocked");
    assert.equal(statusOf({ status: "", title: "✦  Working… (work)" }), "working");
    assert.equal(statusOf({ title: "◇  Ready (work)" }), "idle");
    assert.equal(statusOf({}), "blocked");
  });

  it("is what the agent reports once it does, and none for a program whose title tells none", () => {
    assert.equal(statusOf({ status: "working", title: "◇  Ready (work)" }), "working");
    assert.equal(statusOf({ status: null, title: "✦  x", program: { key: "codex", name: "Codex" } }), undefined);
    assert.equal(statusOf({ status: null, title: "✦  x", program: null }), undefined);
  });
});

describe("the lists a status is read from", () => {
  it("are only the agents for a terminal whose agent reports", () => {
    const { reads, read } = listed();
    assert.equal(statusOfTerminal("t1", reads.statusLists()), "working");
    assert.deepEqual(read, ["agents"]);
  });

  it("are all three, each read once, for a terminal only the terminal list knows", () => {
    const { reads, read } = listed();
    const lists = reads.statusLists();
    assert.equal(statusOfTerminal("t2", lists), "blocked");
    assert.equal(statusOfTerminal("t2", lists), "blocked");
    assert.deepEqual(read, ["agents", "panes", "terminals"]);
  });

  it("are read once for every terminal's status together", () => {
    const { reads, read } = listed();
    assert.deepEqual(reads.observed(), [
      ["t1", "working"],
      ["t2", "blocked"],
    ]);
    assert.deepEqual([...read].sort(), ["agents", "panes", "terminals"]);
  });

  it("are read again at the next asking", () => {
    const { reads, read } = listed();
    statusOfTerminal("t1", reads.statusLists());
    statusOfTerminal("t1", reads.statusLists());
    assert.deepEqual(read, ["agents", "agents"]);
  });
});
