import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ANTIGRAVITY_KEY,
  CHAT_PROGRAM_KEYS,
  CODEX_KEY,
  COMMAND_CODE_KEY,
  COPILOT_KEY,
  CRUSH_KEY,
  GOOSE_KEY,
  GROK_KEY,
  HERMES_KEY,
  OPENCODE_KEY,
  hasChatAdapter,
  isBoundByTitle,
} from "../../src/adapters/chat-programs.ts";
import {
  adapterChooser,
  harnessFor,
  holdsMessagesFor,
  promptReaderFor,
  requestAdapterFor,
  shellKeysFor,
  stopKeysCloseFor,
  stopKeysFor,
  writesLateFor,
} from "../../src/adapters/registry.ts";
import { ChatSession } from "../../src/chat-view/session.ts";
import { claudeCodeRequestKeys, readClaudeCodeRequest } from "@herdr-ade/agent-claude-code";
import { piRequestKeys, readPiRequest } from "@herdr-ade/agent-pi";
import type { Exec, HelperRun, HelperRunner, HelperRunners, HelperTarget } from "@herdr-ade/agent-port";

// The adapter the chat view chooses for the program Herdr detects in a terminal, driven through the real binder,
// follower and conversation with a fake of the helper's runner.

const SESSION = "11111111-2222-4333-8444-555555555555";
const TRANSCRIPT = `/home/me/.claude/projects/-work/${SESSION}.jsonl`;

type Run = { target: HelperTarget; args: string[] };

function fakeRunners(answer: (args: string[]) => HelperRun): { runners: HelperRunners; runs: Run[] } {
  const runs: Run[] = [];
  const runners: HelperRunners = {
    runnerFor: (target): HelperRunner => ({
      run: async (args) => {
        runs.push({ target, args });
        return answer(args);
      },
    }),
  };
  return { runners, runs };
}

const clock = { now: () => 0, sleep: () => Promise.resolve() };

/** An exec for the tests that never run a program. */
const noExec: Exec = () => Promise.reject(new Error("no program was expected to run"));

describe("the adapter the chat view chooses", () => {
  it("reads Claude Code, Pi, OpenCode, Codex, Gemini, Copilot, Grok, Antigravity, PiG, oh-my-pi, Prime, Kimi, goose, Crush, Hermes and Command Code by the program key Herdr detects, and no other program", () => {
    const choose = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      noExec,
    );
    assert.notEqual(choose("claude"), undefined);
    assert.notEqual(choose("pi"), undefined);
    assert.notEqual(choose(OPENCODE_KEY), undefined);
    assert.notEqual(choose("codex"), undefined);
    assert.notEqual(choose("gemini"), undefined);
    assert.notEqual(choose("copilot"), undefined);
    assert.notEqual(choose("grok"), undefined);
    assert.notEqual(choose("antigravity"), undefined);
    assert.notEqual(choose("kimi"), undefined);
    assert.notEqual(choose(GOOSE_KEY), undefined);
    assert.notEqual(choose(CRUSH_KEY), undefined);
    assert.notEqual(choose(HERMES_KEY), undefined);
    assert.notEqual(choose(COMMAND_CODE_KEY), undefined);
    for (const key of ["pig", "omp", "prime-agent"]) assert.notEqual(choose(key), undefined, key);
    for (const key of ["", "shell", "Codex", "program"]) assert.equal(choose(key), undefined, key);
  });

  it("is chosen for exactly the programs the pane headers offer the chat button on", () => {
    const choose = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      noExec,
    );
    for (const key of ["claude", "pi", "codex", "", "shell", "opencode", "program", "agent", "nvim"])
      assert.equal(hasChatAdapter(key), choose(key) !== undefined, key);
    assert.deepEqual([hasChatAdapter("claude"), hasChatAdapter("pi")], [true, true]);
  });

  it("binds a Claude Code terminal through the helper of its machine", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: `${SESSION}\n${TRANSCRIPT}\n`,
      stderr: "",
    }));
    const adapter = adapterChooser(runners, clock, noExec)("claude");
    const foreground = { pid: 4242, name: "claude", argv: ["claude"] };
    const binding = await adapter?.bind({ terminal: "box/t3", machine: "box", local: false, foreground, turn: 1 });
    assert.deepEqual(binding, {
      kind: "bound",
      agent: "claude-code",
      sessionId: SESSION,
      transcript: TRANSCRIPT,
      askedAt: 0,
    });
    assert.deepEqual(runs, [{ target: { terminal: "box/t3", machine: "box", local: false }, args: ["bind", "4242"] }]);
  });

  it("keeps a terminal's binding until the session forgets the terminal", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: `${SESSION}\n${TRANSCRIPT}\n`,
      stderr: "",
    }));
    const adapter = adapterChooser(runners, clock, noExec)("claude");
    const terminal = {
      terminal: "t3",
      machine: null,
      local: true,
      foreground: { pid: 4242, name: "claude", argv: ["claude"] },
      turn: 1,
    };
    await adapter?.bind(terminal);
    await adapter?.bind(terminal);
    assert.equal(runs.length, 1);
    adapter?.forget("t3");
    await adapter?.bind(terminal);
    assert.equal(runs.length, 2);
  });

  it("follows the transcript through the helper of the terminal's machine", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: "F\t0\t0\t0\t0\t\t801:1a2b3c\n",
      stderr: "",
    }));
    const adapter = adapterChooser(runners, clock, noExec)("claude");
    const follower = adapter?.follow({ terminal: "t3", machine: null, local: true }, TRANSCRIPT, SESSION);
    const opened = await follower?.open();
    follower?.close();
    assert.equal(opened?.kind, "lines");
    assert.equal(runs[0]?.args[0], "follow");
    assert.deepEqual(runs[0]?.target, { terminal: "t3", machine: null, local: true });
  });

  it("makes a conversation with no turns, for the first lines to be fed to", () => {
    const adapter = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      noExec,
    )("claude");
    assert.deepEqual(adapter?.newConversation().turns(), []);
  });

  it("asks Claude Code for its commands through the exec of the agent's machine, in its folder and config root", async () => {
    const calls: { command: string; args: string[]; on: string | null | undefined }[] = [];
    const stdout = JSON.stringify({
      type: "control_response",
      response: {
        subtype: "success",
        request_id: "commands",
        response: { commands: [{ name: "compact", description: "Free up context" }] },
      },
    });
    const exec: Exec = async (command, args = [], options) => {
      calls.push({ command, args, on: options?.on });
      return { code: 0, stdout: `${stdout}\n`, stderr: "" };
    };
    const adapter = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      exec,
    )("claude");
    const foreground = { pid: 4242, name: "claude", argv: ["claude"], cwd: "/work" };
    const answer = await adapter?.commands({ on: "box", folder: "/work", foreground, transcript: TRANSCRIPT });
    assert.deepEqual(answer, { kind: "commands", commands: [{ name: "compact", description: "Free up context" }] });
    assert.equal(calls.length, 1);
    assert.deepEqual([calls[0]?.command, calls[0]?.on], ["sh", "box"]);
    assert.deepEqual(calls[0]?.args.slice(2, 6), ["claude-commands", "/work", "/home/me/.claude", "claude"]);
  });

  it("answers why the commands could not be read when Claude Code gives none", async () => {
    const exec: Exec = async () => ({ code: 1, stdout: "", stderr: "not signed in" });
    const adapter = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      exec,
    )("claude");
    const answer = await adapter?.commands({ on: null, folder: "/work", foreground: null });
    assert.deepEqual(answer, { kind: "unknown", reason: "Claude Code exited with 1 and no answer: not signed in" });
  });
});

const SCREENS = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "agents",
  "claude-code",
  "tests",
  "fixtures",
);

describe("the prompt reading the chat view chooses", () => {
  it("reads Claude Code's prompt by the program key Herdr detects, and no other program's", () => {
    const read = promptReaderFor("claude");
    const drafted = read?.(readFileSync(join(SCREENS, "draft-one-line.txt"), "utf8"));
    assert.deepEqual(drafted?.kind === "draft" ? { text: drafted.text, appendable: drafted.appendable } : drafted, {
      text: "hello",
      appendable: true,
    });
    assert.equal(read?.(readFileSync(join(SCREENS, "empty.txt"), "utf8"))?.kind, "empty");
    for (const key of ["", "shell", "pi", "opencode", "program"]) assert.equal(promptReaderFor(key), undefined, key);
  });
});

describe("the request reading the chat view chooses", () => {
  it("reads and answers Claude Code's requests and the questions of Pi, and no other program's", () => {
    assert.deepEqual(requestAdapterFor("claude"), { read: readClaudeCodeRequest, keys: claudeCodeRequestKeys });
    assert.deepEqual(requestAdapterFor("pi"), { read: readPiRequest, keys: piRequestKeys });
    for (const key of ["", "shell", "pig", "omp", "prime-agent", "opencode", "__proto__", "toString"])
      assert.equal(requestAdapterFor(key), undefined, key);
  });
});

describe("the registry's adapter object per harness", () => {
  const runners = fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners;

  it("holds Claude Code's adapter under the program key Herdr detects, with a chat to offer (Proves: the five lookups for Claude Code)", () => {
    const adapter = harnessFor("claude");
    assert.notEqual(adapter, undefined);
    assert.deepEqual(adapter?.newConversation().turns(), []);
    assert.notEqual(adapter?.chat, undefined);
    assert.equal(hasChatAdapter("claude"), true);
    assert.notEqual(promptReaderFor("claude"), undefined);
    assert.notEqual(requestAdapterFor("claude"), undefined);
    assert.notEqual(adapterChooser(runners, clock, noExec)("claude"), undefined);
  });

  it("holds Pi's adapter, with a chat to offer and its questions read, but no prompt reading yet (Proves: the five lookups for Pi)", () => {
    const adapter = harnessFor("pi");
    assert.notEqual(adapter, undefined);
    assert.deepEqual(adapter?.newConversation().turns(), []);
    assert.notEqual(adapter?.chat, undefined);
    assert.equal(hasChatAdapter("pi"), true);
    assert.equal(promptReaderFor("pi"), undefined);
    assert.notEqual(requestAdapterFor("pi"), undefined);
    assert.notEqual(adapterChooser(runners, clock, noExec)("pi"), undefined);
  });

  it("holds an adapter with a chat and the usage for each agent that keeps Pi's format", () => {
    for (const key of ["pig", "omp", "prime-agent"]) {
      assert.deepEqual(harnessFor(key)?.newConversation().turns(), [], key);
      assert.notEqual(harnessFor(key)?.usage, undefined, key);
      assert.equal(hasChatAdapter(key), true, key);
    }
  });

  it("answers every lookup with nothing for a harness it does not hold, whatever the key (Proves: the five lookups for an unknown harness)", () => {
    for (const key of ["", "shell", "Codex", "program", "Claude", "__proto__", "toString", "constructor"]) {
      assert.equal(harnessFor(key), undefined, key);
      assert.equal(hasChatAdapter(key), false, key);
      assert.equal(promptReaderFor(key), undefined, key);
      assert.equal(requestAdapterFor(key), undefined, key);
      assert.equal(adapterChooser(runners, clock, noExec)(key), undefined, key);
    }
  });

  it("holds a harness with a chat for every key the chat toggle offers, and chooses a session adapter for it (Proves: no offered chat key goes without a harness)", () => {
    const choose = adapterChooser(runners, clock, noExec);
    for (const key of CHAT_PROGRAM_KEYS) {
      assert.notEqual(harnessFor(key)?.chat, undefined, `${key} has a harness with a chat`);
      assert.notEqual(choose(key), undefined, `${key} has a session adapter`);
    }
  });

  it("gives one binder to every call of the chooser it returned, and a new one to each chooser (Proves: one binder per chooser)", async () => {
    const answer = (): HelperRun => ({
      kind: "ran",
      code: 0,
      stdout: `${SESSION}\n${TRANSCRIPT}\n`,
      stderr: "",
    });
    const { runners: counted, runs } = fakeRunners(answer);
    const choose = adapterChooser(counted, clock, noExec);
    const terminal = {
      terminal: "t3",
      machine: null,
      local: true,
      foreground: { pid: 4242, name: "claude", argv: ["claude"] },
      turn: 1,
    };
    await choose("claude")?.bind(terminal);
    await choose("claude")?.bind(terminal);
    assert.equal(runs.length, 1);
    await adapterChooser(counted, clock, noExec)("claude")?.bind(terminal);
    assert.equal(runs.length, 2);
  });
});

describe("the session adapter the chat view chooses for Pi", () => {
  const PI_SESSION = "01a28c06-bb9a-77ca-a9f1-abfbdb4cb532";
  const PI_ROOT = "/home/me/.pi/agent/sessions";
  const PI_FILE = `${PI_ROOT}/--work--/2026-12-27T03-06-20-778Z_${PI_SESSION}.jsonl`;
  const piTold = (args: string[]): HelperRun =>
    args[0] === "pi-session"
      ? { kind: "ran", code: 0, stdout: `${PI_SESSION}\n${PI_FILE}\n`, stderr: "" }
      : { kind: "ran", code: 3, stdout: "", stderr: "missing" };
  const FOREGROUND = { argv: ["pi"], cwd: "/work", name: "pi", pid: 1304 };
  const terminal = { terminal: "box/t4", machine: "box", local: false, foreground: FOREGROUND, turn: 0 };

  it("binds a Pi, however it was started, from what the helper of its machine tells of its process", async () => {
    const { runners, runs } = fakeRunners(piTold);
    const adapter = adapterChooser(runners, clock, noExec)("pi");
    const binding = await adapter?.bind(terminal);
    assert.equal(binding?.kind, "bound");
    assert.deepEqual(binding?.kind === "bound" ? [binding.agent, binding.sessionId, binding.transcript] : [], [
      "pi",
      PI_SESSION,
      PI_FILE,
    ]);
    assert.deepEqual(
      runs.map((run) => [run.target.terminal, ...run.args]),
      [["box/t4", "pi-session", "1304"]],
    );
  });

  it("asks again about a terminal it was told to forget", async () => {
    const { runners, runs } = fakeRunners(piTold);
    const adapter = adapterChooser(runners, clock, noExec)("pi");
    await adapter?.bind(terminal);
    await adapter?.bind(terminal);
    assert.equal(runs.length, 1);
    adapter?.forget("box/t4");
    await adapter?.bind(terminal);
    assert.equal(runs.length, 2);
  });

  it("is followed by the chat session from what hc says of the terminal, through the helper of its machine", async () => {
    const asleep = { now: () => 0, sleep: () => new Promise<void>(() => undefined) };
    const { runners, runs } = fakeRunners(piTold);
    const real = adapterChooser(runners, asleep, noExec)("pi");
    const session = new ChatSession({
      hc: async () => ({
        code: 0,
        stdout: JSON.stringify({ foreground: FOREGROUND, status: null, turn: 0 }),
        stderr: "",
      }),
      adapterFor: (key) => (key === "pi" ? real : undefined),
      exec: noExec,
      clock: asleep,
      worksIn: () => undefined,
      changed: () => undefined,
    });
    const shown = { terminal: "box/t4", machine: "box", local: false, programKey: "pi", turn: 0 };
    session.observe({ shown, open: new Set(["box/t4"]) });
    for (let tick = 0; tick < 20; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    session.observe({ shown: undefined, open: new Set(["box/t4"]) });
    const follow = runs.find((run) => run.args[0] === "follow");
    assert.deepEqual([follow?.args[1], follow?.args[4]], [PI_ROOT, PI_FILE]);
  });

  it("follows the session file below the folder above its own, through the helper of the terminal's machine", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: "F\t0\t0\t0\t0\t\t801:1a2b3c\n",
      stderr: "",
    }));
    const target = { terminal: "box/t4", machine: "box", local: false };
    const follower = adapterChooser(runners, clock, noExec)("pi")?.follow(target, PI_FILE, PI_SESSION);
    const opened = await follower?.open();
    follower?.close();
    assert.equal(opened?.kind, "lines");
    assert.deepEqual([runs[0]?.args[0], runs[0]?.args[1], runs[0]?.args[4]], ["follow", PI_ROOT, PI_FILE]);
    assert.deepEqual(runs[0]?.target, target);
  });

  it("refuses to follow a file the helper would refuse, and runs nothing", async () => {
    const { runners, runs } = fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" }));
    const follower = adapterChooser(
      runners,
      clock,
      noExec,
    )("pi")?.follow({ terminal: "t4", machine: null, local: true }, `${PI_ROOT}/--work--/notes.jsonl`, PI_SESSION);
    const opened = await follower?.open();
    follower?.close();
    assert.equal(opened?.kind, "refused");
    assert.deepEqual(runs, []);
  });

  it("answers that Pi lists no commands to the chat, and runs nothing", async () => {
    const commands = await adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      noExec,
    )("pi")?.commands({ terminal: "t4", machine: null, local: true, folder: "/work" } as never);
    assert.equal(commands?.kind, "unknown");
  });

  it("shows no sub-agents for Pi", () => {
    const adapter = adapterChooser(
      fakeRunners(() => ({ kind: "ran", code: 0, stdout: "", stderr: "" })).runners,
      clock,
      noExec,
    )("pi");
    assert.notEqual(adapter, undefined);
    assert.equal(adapter?.subAgents, undefined);
  });
});

describe("the keys that stop a program's turn", () => {
  it("are two presses of Esc for OpenCode and three for Crush, Ctrl+C for Copilot, Grok, goose and Hermes, and Herdr's own stop for every other program", () => {
    const named = CHAT_PROGRAM_KEYS.filter((key) => stopKeysFor(key) !== undefined);
    assert.deepEqual(named, [OPENCODE_KEY, COPILOT_KEY, GROK_KEY, GOOSE_KEY, CRUSH_KEY, HERMES_KEY]);
    assert.deepEqual(named.map(stopKeysFor), [
      ["esc", "esc"],
      ["ctrl+c"],
      ["ctrl+c"],
      ["ctrl+c"],
      ["esc", "esc", "esc"],
      ["ctrl+c"],
    ]);
    assert.deepEqual(CHAT_PROGRAM_KEYS.filter(stopKeysCloseFor), [GOOSE_KEY, HERMES_KEY]);
    for (const key of ["", "shell"]) assert.equal(stopKeysFor(key), undefined, key);
  });
});

describe("the keys that have a program take a shell command", () => {
  it("are those of an exclamation mark for Grok, an empty list for Antigravity, goose, Hermes and Command Code, and nothing for every program that takes one pasted", () => {
    assert.deepEqual(
      CHAT_PROGRAM_KEYS.filter((key) => shellKeysFor(key) !== undefined),
      [GROK_KEY, ANTIGRAVITY_KEY, GOOSE_KEY, HERMES_KEY, COMMAND_CODE_KEY],
    );
    assert.deepEqual(shellKeysFor(GROK_KEY), ["shift+1"]);
    for (const key of [ANTIGRAVITY_KEY, GOOSE_KEY, HERMES_KEY, COMMAND_CODE_KEY])
      assert.deepEqual(shellKeysFor(key), []);
    assert.equal(shellKeysFor("shell"), undefined);
  });
});

describe("the session adapter the chat view chooses for OpenCode", () => {
  const DATABASE = "/home/me/.local/share/opencode/opencode.db";
  const OPENCODE_SESSION = "ses_2b67c1a15001OnlVcIPRFjzcqi";
  const FOREGROUND = { argv: ["opencode"], cwd: "/work", name: "opencode", pid: 1304 };
  const target = { terminal: "box/t4", machine: "box", local: false };
  const answers = (args: string[]): HelperRun => ({
    kind: "ran",
    code: 0,
    stdout: args[0] === "opencode-session" ? `session ${OPENCODE_SESSION}\n${DATABASE}\n` : "C\t1\t2\t3\t-\t-\t0\n",
    stderr: "",
  });

  it("binds a terminal from its title and follows that session's messages in the database", async () => {
    const { runners, runs } = fakeRunners(answers);
    const adapter = adapterChooser(runners, clock, noExec)(OPENCODE_KEY);
    const binding = await adapter?.bind({ ...target, foreground: FOREGROUND, turn: 0, title: "OC | Fix it" });
    assert.ok(binding?.kind === "bound");
    const follower = adapter?.follow(target, binding.transcript, binding.sessionId);
    assert.deepEqual(await follower?.open(), { kind: "lines", lines: [] });
    follower?.close();
    assert.deepEqual(
      runs.map((run) => run.args.slice(0, 3)),
      [
        ["opencode-session", "1304", "OC | Fix it"],
        ["opencode-rows", DATABASE, OPENCODE_SESSION],
      ],
    );
    assert.deepEqual(runs[1]?.target, target);
  });

  it("is bound by its title, as Codex, Copilot, Grok and oh-my-pi are, with no prompt, request or command reading yet", async () => {
    const adapter = adapterChooser(fakeRunners(answers).runners, clock, noExec)(OPENCODE_KEY);
    assert.deepEqual(CHAT_PROGRAM_KEYS.filter(isBoundByTitle), [
      OPENCODE_KEY,
      CODEX_KEY,
      COPILOT_KEY,
      GROK_KEY,
      "omp",
      "kimi",
      COMMAND_CODE_KEY,
    ]);
    assert.deepEqual([promptReaderFor(OPENCODE_KEY), requestAdapterFor(OPENCODE_KEY)], [undefined, undefined]);
    assert.equal((await adapter?.commands({ on: null, folder: "/work", foreground: null }))?.kind, "unknown");
    assert.deepEqual(harnessFor(OPENCODE_KEY)?.newConversation().turns(), []);
  });
});

describe("the programs that take no message while they work", () => {
  it("are goose alone, which makes one of those typed meanwhile", () => {
    assert.deepEqual(CHAT_PROGRAM_KEYS.filter(holdsMessagesFor), [GOOSE_KEY]);
    assert.equal(holdsMessagesFor("shell"), false);
  });
});

describe("the programs that write a message late", () => {
  it("are Command Code alone, which writes a step once it is over", () => {
    assert.deepEqual(CHAT_PROGRAM_KEYS.filter(writesLateFor), [COMMAND_CODE_KEY]);
    assert.equal(writesLateFor("shell"), false);
  });
});

describe("the adapter of Command Code", () => {
  const ROOT = "/home/me/.commandcode/projects";
  const FILE = `${ROOT}/tmp-work/${SESSION}.jsonl`;

  it("follows a session's file below the folder of the projects, for the chat and for its usage", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: "F\t0\t0\t0\t0\t\t801:1a2b3c\n",
      stderr: "",
    }));
    const target = { terminal: "t4", machine: null, local: true };
    const follower = adapterChooser(runners, clock, noExec)(COMMAND_CODE_KEY)?.follow(target, FILE, SESSION);
    const opened = await follower?.open();
    follower?.close();
    assert.equal(opened?.kind, "lines");
    assert.deepEqual([runs[0]?.args[0], runs[0]?.args[1], runs[0]?.args[4]], ["follow", ROOT, FILE]);
    assert.notEqual(harnessFor(COMMAND_CODE_KEY)?.usage, undefined);
  });
});

describe("the adapter of goose", () => {
  const DATABASE = "/home/me/.local/share/goose/sessions/sessions.db";
  const target = { terminal: "t4", machine: null, local: true };

  it("follows one session of goose's database, for the chat and for its usage", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: "C\t0\t0\t0\t-\t-\t0\n",
      stderr: "",
    }));
    const follower = adapterChooser(runners, clock, noExec)(GOOSE_KEY)?.follow(target, DATABASE, "20261228_1");
    const opened = await follower?.open();
    follower?.close();
    assert.equal(opened?.kind, "lines");
    assert.deepEqual(runs[0]?.args.slice(0, 3), ["goose-rows", DATABASE, "20261228_1"]);
    assert.notEqual(harnessFor(GOOSE_KEY)?.usage, undefined);
  });
});

describe("the adapter of Crush", () => {
  const DATABASE = "/work/.crush/crush.db";
  const SESSION = "88e66b7a-006e-477a-9c62-ccd2cf9a3d6d";

  it("follows one session of the project's database, for the chat and for its usage", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: "C\t0\t0\t0\t-\t-\t0\n",
      stderr: "",
    }));
    const target = { terminal: "t4", machine: null, local: true };
    const follower = adapterChooser(runners, clock, noExec)(CRUSH_KEY)?.follow(target, DATABASE, SESSION);
    const opened = await follower?.open();
    follower?.close();
    assert.equal(opened?.kind, "lines");
    assert.deepEqual(runs[0]?.args.slice(0, 3), ["crush-rows", DATABASE, SESSION]);
    assert.notEqual(harnessFor(CRUSH_KEY)?.usage, undefined);
  });
});

describe("the adapter of Hermes", () => {
  const DATABASE = "/home/me/.hermes/state.db";
  const SESSION = "local-574bf0945bf7391002e5ee954b784115171ba2b274b17d17a68ff45776f0db3e";

  it("follows one session of the profile's database, for the chat and for its usage", async () => {
    const { runners, runs } = fakeRunners(() => ({
      kind: "ran",
      code: 0,
      stdout: "C\t0\t0\t0\t-\t-\t0\n",
      stderr: "",
    }));
    const target = { terminal: "t4", machine: null, local: true };
    const follower = adapterChooser(runners, clock, noExec)(HERMES_KEY)?.follow(target, DATABASE, SESSION);
    const opened = await follower?.open();
    follower?.close();
    assert.equal(opened?.kind, "lines");
    assert.deepEqual(runs[0]?.args.slice(0, 3), ["hermes-rows", DATABASE, SESSION]);
    assert.notEqual(harnessFor(HERMES_KEY)?.usage, undefined);
  });
});
