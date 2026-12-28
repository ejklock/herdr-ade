import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { CLAUDE_CODE_BIND } from "../../src/bind/claude-code.ts";
import { CODEX_BIND } from "../../src/bind/codex.ts";
import { COPILOT_BIND } from "../../src/bind/copilot.ts";
import { GEMINI_BIND } from "../../src/bind/gemini.ts";
import { GROK_BIND } from "../../src/bind/grok.ts";
import { KIMI_BIND } from "../../src/bind/kimi.ts";
import { ANTIGRAVITY_BIND } from "../../src/bind/antigravity.ts";
import { OH_MY_PI_BIND, PIG_BIND, PI_BIND, PRIME_BIND } from "../../src/bind/pi.ts";
import {
  TerminalBinder,
  type BindHarness,
  type BindableTerminal,
  type Binding,
  mayHaveLeft,
} from "../../src/bind/bind.ts";
import type { HelperRun, HelperRunner, HelperRunners, HelperTarget, MachineSystem } from "@herdr-ade/agent-port";

const SESSION = "11111111-2222-4333-8444-555555555555";
const NEXT_SESSION = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const transcriptOf = (id: string) => `/home/me/.claude/projects/-work/${id}.jsonl`;
/** The local time a binder given no clock of its own reads, so what it says it asked at is known. */
const NOW = 1_000_000;

beforeEach(() => mock.method(Date, "now", () => NOW));
afterEach(() => mock.restoreAll());
const windowsTranscriptOf = (id: string) => `C:\\Users\\me\\.claude\\projects\\-work\\${id}.jsonl`;

type Asked = { target: HelperTarget; args: string[] };
type Answer = HelperRun | ((args: string[]) => HelperRun | Promise<HelperRun>);

/**
 * Runners whose runs answer through `answer` and are recorded with the terminal they were asked for. With a `system`
 * the runners tell it as their machine's; without one they cannot tell, as a runner that never probed.
 */
function fakeRunners(answer: Answer, system?: MachineSystem): { runners: HelperRunners; asked: Asked[] } {
  const asked: Asked[] = [];
  const runners: HelperRunners = {
    runnerFor: (target): HelperRunner => ({
      run: async (args) => {
        asked.push({ target, args });
        return typeof answer === "function" ? answer(args) : answer;
      },
      ...(system === undefined ? {} : { system: async () => system }),
    }),
  };
  return { runners, asked };
}

const ran = (stdout: string, code = 0, stderr = ""): HelperRun => ({ kind: "ran", code, stdout, stderr });
const bindAnswer = (id = SESSION, path = transcriptOf(id)): HelperRun => ran(`${id}\n${path}\n`);

const claude = (pid = 4242, turn = 1): BindableTerminal => ({
  terminal: "t7",
  machine: null,
  local: true,
  turn,
  foreground: { pid, name: "claude", argv: ["claude"], cwd: "/work" },
});

const bound = (id = SESSION, askedAt = NOW): Binding => ({
  kind: "bound",
  agent: "claude-code",
  sessionId: id,
  transcript: transcriptOf(id),
  askedAt,
});

const cantTellBecause = (binding: Binding): string => {
  assert.equal(binding.kind, "cant-tell");
  return binding.kind === "cant-tell" ? binding.reason : "";
};

describe("binding a terminal to its Claude Code session", () => {
  it("asks the helper for the foreground pid and answers the session and its transcript", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude(4242));
    assert.deepEqual(binding, bound());
    assert.deepEqual(asked, [{ target: { terminal: "t7", machine: null, local: true }, args: ["bind", "4242"] }]);
  });

  it("answers when the agent was opened, where the helper tells it below the transcript", async () => {
    const told = ran(`${SESSION}\n${transcriptOf(SESSION)}\nopened 1798464651656\n`);
    const binding = await new TerminalBinder(CLAUDE_CODE_BIND, fakeRunners(told).runners).bindTerminal(claude());
    assert.deepEqual(binding, { ...bound(), openedAt: 1_798_464_651_656 });
    for (const third of ["opened", "opened soon", "opened -1", "window 200000", "opened 1\nopened 2"]) {
      const { runners } = fakeRunners(ran(`${SESSION}\n${transcriptOf(SESSION)}\n${third}\n`));
      const refused = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude());
      assert.match(cantTellBecause(refused), /was not a session id/, third);
    }
  });

  it("asks on the terminal's own machine when the terminal is not on this computer", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const remote: BindableTerminal = { ...claude(), terminal: "build/t3", machine: "build", local: false };
    assert.deepEqual(await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(remote), bound());
    assert.deepEqual(
      asked.map((entry) => entry.target),
      [{ terminal: "build/t3", machine: "build", local: false }],
    );
  });

  it("does not ask again for the same pid and turn", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners);
    const first = await binder.bindTerminal(claude(4242, 3));
    const second = await binder.bindTerminal(claude(4242, 3));
    assert.deepEqual([first, second, asked.length], [bound(), bound(), 1]);
  });

  it("shares one ask between calls made while it is still running", async () => {
    let release: (run: HelperRun) => void = () => {};
    const { runners, asked } = fakeRunners(() => new Promise<HelperRun>((resolve) => (release = resolve)));
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners);
    const first = binder.bindTerminal(claude(4242, 3));
    const second = binder.bindTerminal(claude(4242, 3));
    release(bindAnswer());
    assert.deepEqual([await first, await second, asked.length], [bound(), bound(), 1]);
  });

  it("asks again, and answers the new session, when the turn is one higher: the conversation was cleared", async () => {
    let id = SESSION;
    const { runners, asked } = fakeRunners(() => bindAnswer(id));
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners);
    const before = await binder.bindTerminal(claude(4242, 3));
    id = NEXT_SESSION;
    const after = await binder.bindTerminal(claude(4242, 4));
    assert.deepEqual([before, after, asked.length], [bound(SESSION), bound(NEXT_SESSION), 2]);
  });

  it("asks again once a session answer is 20 seconds old though the pid and turn are the same: /resume or a fork in a long turn", async () => {
    let id = SESSION;
    let clock = 1_000;
    const { runners, asked } = fakeRunners(() => bindAnswer(id));
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners, () => clock);
    const first = await binder.bindTerminal(claude(4242, 3));
    id = NEXT_SESSION;
    clock += 20_000 - 1;
    const justBefore = await binder.bindTerminal(claude(4242, 3));
    clock += 1;
    const after = await binder.bindTerminal(claude(4242, 3));
    assert.deepEqual(
      [first, justBefore, after, asked.length],
      [bound(SESSION, 1_000), bound(SESSION, 1_000), bound(NEXT_SESSION, 21_000), 2],
    );
  });

  it("asks the helper again at the chat's 30 s recheck even when the asks take time, so the recheck is not answered from memory", async () => {
    let id = SESSION;
    let clock = 0;
    // Each ask takes 50 ms, as `hc get` and the helper do: the first answer lands at 100 ms, the recheck reaches the
    // binder 50 ms after its 30 s mark.
    const { runners, asked } = fakeRunners(() => {
      clock += 50;
      return bindAnswer(id);
    });
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners, () => clock);
    clock = 50;
    const first = await binder.bindTerminal(claude(4242, 3));
    id = NEXT_SESSION;
    clock = 30_050;
    const recheck = await binder.bindTerminal(claude(4242, 3));
    assert.deepEqual([first, recheck, asked.length], [bound(SESSION, 50), bound(NEXT_SESSION, 30_050), 2]);
  });

  it("asks again when the foreground pid changed", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners);
    await binder.bindTerminal(claude(4242, 3));
    await binder.bindTerminal(claude(4300, 3));
    assert.deepEqual(
      asked.map((entry) => entry.args),
      [
        ["bind", "4242"],
        ["bind", "4300"],
      ],
    );
  });

  it("keeps each terminal's answer apart", async () => {
    const { runners, asked } = fakeRunners((args) => bindAnswer(args[1] === "4242" ? SESSION : NEXT_SESSION));
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners);
    const other: BindableTerminal = { ...claude(4300, 3), terminal: "t8" };
    const results = [
      await binder.bindTerminal(claude(4242, 3)),
      await binder.bindTerminal(other),
      await binder.bindTerminal(claude(4242, 3)),
    ];
    assert.deepEqual([results, asked.length], [[bound(SESSION), bound(NEXT_SESSION), bound(SESSION)], 2]);
  });

  describe("when the helper could not tell", () => {
    it("answers from memory for 5 seconds on the same pid and turn", async () => {
      let clock = 1_000;
      const { runners, asked } = fakeRunners(ran("can't tell\n"));
      const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners, () => clock);
      const first = await binder.bindTerminal(claude(4242, 1));
      clock += 5_000 - 1;
      const justBefore = await binder.bindTerminal(claude(4242, 1));
      assert.deepEqual([first.kind, justBefore.kind, asked.length], ["cant-tell", "cant-tell", 1]);
    });

    it("asks the helper again from 5 seconds on, and answers the session it now finds", async () => {
      let answer = ran("can't tell\n");
      let clock = 1_000;
      const { runners, asked } = fakeRunners(() => answer);
      const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners, () => clock);
      const first = await binder.bindTerminal(claude(4242, 1));
      answer = bindAnswer();
      clock += 5_000;
      const after = await binder.bindTerminal(claude(4242, 1));
      assert.deepEqual([first.kind, after, asked.length], ["cant-tell", bound(SESSION, 6_000), 2]);
    });

    it("asks again at once when the turn is higher, before the 5 seconds have passed", async () => {
      let answer = ran("can't tell\n");
      const { runners, asked } = fakeRunners(() => answer);
      const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners, () => 1_000);
      const early = await binder.bindTerminal(claude(4242, 1));
      answer = bindAnswer();
      const nextTurn = await binder.bindTerminal(claude(4242, 2));
      assert.deepEqual([early.kind, nextTurn, asked.length], ["cant-tell", bound(SESSION, 1_000), 2]);
    });
  });

  const notClaudeCode: [string, BindableTerminal["foreground"]][] = [
    ["a shell", { pid: 4242, name: "zsh", argv: ["-zsh"] }],
    ["Node running a server", { pid: 4242, name: "node", argv: ["node", "server.js"] }],
    ["nothing in the foreground", null],
  ];
  for (const [title, foreground] of notClaudeCode) {
    it(`does not ask the helper when the foreground is ${title}`, async () => {
      const { runners, asked } = fakeRunners(bindAnswer());
      const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal({ ...claude(), foreground });
      assert.deepEqual([binding.kind, asked.length], ["cant-tell", 0]);
      assert.match(cantTellBecause(binding), /not Claude Code/);
    });
  }

  const malformedForegrounds: [string, unknown][] = [
    ["undefined", undefined],
    ["a process with no argv", { pid: 5, name: "claude" }],
    ["a process whose argv is a string", { pid: 5, name: "claude", argv: "claude" }],
    ["a process whose argv holds a number", { pid: 5, name: "claude", argv: ["claude", 7] }],
  ];
  for (const [title, foreground] of malformedForegrounds) {
    it(`answers can't tell, without asking and without rejecting, when the foreground is ${title}`, async () => {
      const { runners, asked } = fakeRunners(bindAnswer());
      const pending = new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal({
        ...claude(),
        foreground,
      } as unknown as BindableTerminal);
      await assert.doesNotReject(pending);
      const binding = await pending.catch((): Binding => ({
        kind: "bound",
        agent: "claude-code",
        sessionId: "",
        transcript: "",
      }));
      assert.deepEqual([binding.kind, asked.length], ["cant-tell", 0]);
    });
  }

  const invalidPids: [string, number][] = [
    ["zero", 0],
    ["negative", -4],
    ["a fraction", 12.5],
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["the first one past the largest", 4_194_304],
    ["far past the largest", 99_999_999_999],
  ];
  for (const [title, pid] of invalidPids) {
    it(`never sends a pid that is ${title}`, async () => {
      const { runners, asked } = fakeRunners(bindAnswer());
      const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude(pid));
      assert.deepEqual([binding.kind, asked.length], ["cant-tell", 0]);
      assert.match(cantTellBecause(binding), /pid/);
    });
  }

  it("sends the largest pid below the limit", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude(4_194_303));
    assert.deepEqual(
      asked.map((entry) => entry.args),
      [["bind", "4194303"]],
    );
  });

  it("sends a pid past Linux's largest to a Windows machine, up to the largest 32-bit number, where a process id is that wide", async () => {
    for (const pid of [4_194_304, 4_194_305, 100_000_000, 4_294_967_295]) {
      const { runners, asked } = fakeRunners(ran(`${SESSION}\n${windowsTranscriptOf(SESSION)}\n`), "windows");
      const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude(pid));
      assert.deepEqual(
        [binding.kind, asked.map((entry) => entry.args)],
        ["bound", [["bind", String(pid)]]],
        String(pid),
      );
    }
  });

  const windowsInvalidPids: [string, number][] = [
    ["zero", 0],
    ["negative", -4],
    ["a fraction", 12.5],
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["the first one past the largest 32-bit number", 4_294_967_296],
  ];
  for (const [title, pid] of windowsInvalidPids) {
    it(`never sends a pid that is ${title} to a Windows machine`, async () => {
      const { runners, asked } = fakeRunners(bindAnswer(), "windows");
      const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude(pid));
      assert.deepEqual([binding.kind, asked.length], ["cant-tell", 0]);
      assert.match(cantTellBecause(binding), /pid/);
    });
  }

  for (const [title, system] of [
    ["a Unix machine", "unix"],
    ["a machine whose system is not known", undefined],
  ] as const) {
    it(`never sends a pid past Linux's largest to ${title}`, async () => {
      for (const pid of [4_194_304, 4_194_305, 4_294_967_295]) {
        const { runners, asked } = fakeRunners(bindAnswer(), system);
        const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude(pid));
        assert.deepEqual([binding.kind, asked.length], ["cant-tell", 0], String(pid));
        assert.match(cantTellBecause(binding), /pid/);
      }
    });
  }

  it("can't tell, naming the machine's lack of a binary, when the runner says it is unsupported", async () => {
    const { runners } = fakeRunners({ kind: "unsupported", message: "can't read conversations on this machine" });
    const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude());
    assert.equal(cantTellBecause(binding), "can't read conversations on this machine");
  });

  it("can't tell, naming the failure, when the run failed", async () => {
    const { runners } = fakeRunners({
      kind: "failed",
      message: "the reader helper is not installed; run the installer",
    });
    const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude());
    assert.equal(cantTellBecause(binding), "the reader helper is not installed; run the installer");
  });

  it("can't tell, naming the exit code and the helper's complaint, when the helper exits non-zero", async () => {
    const { runners } = fakeRunners(ran("", 2, "pid refused: 0\n"));
    const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude());
    assert.equal(cantTellBecause(binding), "the reader helper exited with code 2: pid refused: 0");
  });

  it("can't tell, saying so, when the helper answers can't tell", async () => {
    const { runners } = fakeRunners(ran("can't tell\n"));
    const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude());
    assert.equal(cantTellBecause(binding), "the helper could not tell which session the terminal is in");
  });

  it("can't tell, saying the conversation has no transcript yet and naming its session, when the helper says so", async () => {
    const { runners } = fakeRunners(ran(`no transcript yet ${SESSION}\n`));
    const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude());
    assert.deepEqual(binding, {
      kind: "cant-tell",
      reason: "the conversation has no transcript yet",
      sessionId: SESSION,
    });
  });

  it("asks the helper again on the next ask for the same pid and turn after it said there is no transcript yet", async () => {
    let answer = ran(`no transcript yet ${SESSION}\n`);
    const { runners, asked } = fakeRunners(() => answer);
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners, () => 1_000);
    const early = await binder.bindTerminal(claude(4242, 3));
    answer = bindAnswer();
    const later = await binder.bindTerminal(claude(4242, 3));
    assert.deepEqual([early.kind, later, asked.length], ["cant-tell", bound(SESSION, 1_000), 2]);
  });

  const noTranscriptMalformed: [string, string][] = [
    ["no id", "no transcript yet\n"],
    ["no id after a trailing space", "no transcript yet \n"],
    ["an id that is not a UUID", "no transcript yet ../etc\n"],
    ["an id with a stray character", `no transcript yet ${SESSION.slice(0, -1)}g\n`],
    ["a second line", `no transcript yet ${SESSION}\nextra\n`],
    ["a path after the id", `no transcript yet ${SESSION} ${transcriptOf(SESSION)}\n`],
    ["a carriage return", `no transcript yet ${SESSION}\r\n`],
  ];
  for (const [title, stdout] of noTranscriptMalformed) {
    it(`can't tell, temporarily and with no session, when the helper's no-transcript answer has ${title}`, async () => {
      let clock = 0;
      let answer = ran(stdout);
      const { runners, asked } = fakeRunners(() => answer);
      const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners, () => clock);
      const binding = await binder.bindTerminal(claude(4242, 3));
      assert.equal(binding.kind, "cant-tell");
      assert.equal("sessionId" in binding, false);
      assert.match(cantTellBecause(binding), /answer/);
      answer = bindAnswer();
      await binder.bindTerminal(claude(4242, 3));
      const beforeRetry = asked.length;
      clock += 10_000;
      assert.deepEqual(
        [beforeRetry, await binder.bindTerminal(claude(4242, 3)), asked.length],
        [1, bound(SESSION, 10_000), 2],
      );
    });
  }

  const malformed: [string, string][] = [
    ["nothing", ""],
    ["one line", `${SESSION}\n`],
    ["an id that is not a UUID", `../etc\n${transcriptOf("x")}\n`],
    ["an id with a stray character", `${SESSION.slice(0, -1)}g\n${transcriptOf(SESSION.slice(0, -1) + "g")}\n`],
    ["a relative path", `${SESSION}\nprojects/-work/${SESSION}.jsonl\n`],
    ["a path to another session's file", `${SESSION}\n${transcriptOf(NEXT_SESSION)}\n`],
    ["a path that is not a transcript", `${SESSION}\n/home/me/.claude/projects/-work/notes.txt\n`],
    ["a third line", `${SESSION}\n${transcriptOf(SESSION)}\nextra\n`],
    ["a control character in the path", `${SESSION}\n/home/me/\u0007/${SESSION}.jsonl\n`],
    ["a carriage return", `${SESSION}\r\n${transcriptOf(SESSION)}\r\n`],
    ["an empty path", `${SESSION}\n\n`],
  ];
  for (const [title, stdout] of malformed) {
    it(`can't tell when the helper's answer has ${title}`, async () => {
      const { runners } = fakeRunners(ran(stdout));
      const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude());
      assert.equal(binding.kind, "cant-tell");
      assert.match(cantTellBecause(binding), /answer/);
    });
  }

  it("takes a Windows machine's transcript path, a drive path with backslashes", async () => {
    const { runners } = fakeRunners(ran(`${SESSION}\n${windowsTranscriptOf(SESSION)}\n`), "windows");
    const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude());
    assert.deepEqual(binding, { ...bound(), transcript: windowsTranscriptOf(SESSION) });
  });

  const malformedForWindows: [string, string][] = [
    ["a Unix path", `${SESSION}\n${transcriptOf(SESSION)}\n`],
    ["a relative path", `${SESSION}\nprojects\\-work\\${SESSION}.jsonl\n`],
    ["a drive-relative path", `${SESSION}\nC:projects\\-work\\${SESSION}.jsonl\n`],
    ["a path with forward slashes", `${SESSION}\nC:/Users/me/.claude/projects/-work/${SESSION}.jsonl\n`],
    ["another session's file", `${SESSION}\n${windowsTranscriptOf(NEXT_SESSION)}\n`],
    ["a name that is not a transcript", `${SESSION}\nC:\\Users\\me\\notes.txt\n`],
    ["a control character", `${SESSION}\nC:\\Users\\\u0007\\${SESSION}.jsonl\n`],
  ];
  for (const [title, stdout] of malformedForWindows) {
    it(`can't tell when a Windows machine's answer has ${title}`, async () => {
      const { runners } = fakeRunners(ran(stdout), "windows");
      const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude());
      assert.equal(binding.kind, "cant-tell");
      assert.match(cantTellBecause(binding), /answer/);
    });
  }

  it("can't tell when a Unix machine, or one of unknown system, answers a Windows path", async () => {
    for (const system of ["unix", undefined] as const) {
      const { runners } = fakeRunners(ran(`${SESSION}\n${windowsTranscriptOf(SESSION)}\n`), system);
      const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude());
      assert.match(cantTellBecause(binding), /answer/, String(system));
    }
  });

  it("takes a path that holds spaces", async () => {
    const path = `/home/me/my config/projects/-work/${SESSION}.jsonl`;
    const { runners } = fakeRunners(ran(`${SESSION}\n${path}\n`));
    assert.deepEqual(await new TerminalBinder(CLAUDE_CODE_BIND, runners).bindTerminal(claude()), {
      ...bound(),
      transcript: path,
    });
  });
});

describe("binding a terminal to its Pi session", () => {
  const PI_FILE = `/home/me/.pi/agent/sessions/--home-me-My Project--/2026-12-27T03-06-20-778Z_${SESSION}.jsonl`;
  const pi = (turn = 1): BindableTerminal => ({
    ...claude(1304, turn),
    foreground: { pid: 1304, name: "pi", argv: ["pi"], cwd: "/work" },
  });
  const piBound = (transcript: string): Binding => ({
    kind: "bound",
    agent: "pi",
    sessionId: SESSION,
    transcript,
    askedAt: NOW,
  });

  it("asks the helper what Pi told Herdr of the foreground pid, and answers the session and its file", async () => {
    const { runners, asked } = fakeRunners(bindAnswer(SESSION, PI_FILE));
    assert.deepEqual(await new TerminalBinder(PI_BIND, runners).bindTerminal(pi()), piBound(PI_FILE));
    assert.deepEqual(asked, [{ target: { terminal: "t7", machine: null, local: true }, args: ["pi-session", "1304"] }]);
  });

  it("takes a file named by the id alone, and no file of another session", async () => {
    const plain = `/s/--work--/${SESSION}.jsonl`;
    const answering = (path: string) =>
      new TerminalBinder(PI_BIND, fakeRunners(bindAnswer(SESSION, path)).runners).bindTerminal(pi());
    assert.deepEqual(await answering(plain), piBound(plain));
    for (const path of [PI_FILE.replace(SESSION, NEXT_SESSION), PI_FILE.slice(1), "/s/--work--/x.jsonl"])
      assert.match(cantTellBecause(await answering(path)), /was not a session id/, path);
  });

  it("can't tell before the first message, says what is missing, and asks again 5 s later", async () => {
    let clock = 0;
    const { runners, asked } = fakeRunners(ran("can't tell\n"));
    const binder = new TerminalBinder(PI_BIND, runners, () => clock);
    const none = await binder.bindTerminal(pi());
    assert.match(cantTellBecause(none), /first message/);
    assert.equal(none.kind === "cant-tell" && none.mayBeEmpty, true);
    clock = 5_000;
    await binder.bindTerminal(pi());
    assert.equal(asked.length, 2);
  });

  it("asks nothing for a terminal whose foreground process is not known", async () => {
    const { runners, asked } = fakeRunners(bindAnswer(SESSION, PI_FILE));
    const binding = await new TerminalBinder(PI_BIND, runners).bindTerminal({ ...pi(), foreground: null });
    assert.match(cantTellBecause(binding), /which process/);
    assert.deepEqual(asked, []);
  });
});

describe("binding a terminal of an agent that keeps Pi's format", () => {
  const TIMED = `2026-12-27T03-06-20-778Z_${SESSION}.jsonl`;
  const agents = [
    { bind: PIG_BIND, agent: "pig", command: "pig-session", file: `/home/me/.pig/agent/sessions/--work--/${TIMED}` },
    {
      bind: OH_MY_PI_BIND,
      agent: "oh-my-pi",
      command: "omp-session",
      file: `/home/me/.omp/agent/sessions/-work/${TIMED}`,
    },
    {
      bind: PRIME_BIND,
      agent: "prime",
      command: "prime-session",
      file: `/home/me/.prime/agent/sessions/${SESSION}.jsonl`,
    },
  ];
  const shown = (title = ""): BindableTerminal => ({
    ...claude(1304, 1),
    title,
    foreground: { pid: 1304, name: "agent", argv: ["agent"], cwd: "/work" },
  });

  for (const { bind, agent, command, file } of agents)
    it(`asks what ${agent} told Herdr of the foreground pid, and answers the session and its file`, async () => {
      const { runners, asked } = fakeRunners(bindAnswer(SESSION, file));
      assert.deepEqual(await new TerminalBinder(bind, runners).bindTerminal(shown()), {
        kind: "bound",
        agent,
        sessionId: SESSION,
        transcript: file,
        askedAt: NOW,
      });
      assert.deepEqual(asked[0]?.args, [command, "1304"]);
    });

  it("takes one that told nothing for an empty conversation, but not Prime, which tells one from its start", async () => {
    const isEmpty = async (bind: BindHarness): Promise<boolean> => {
      const none = await new TerminalBinder(bind, fakeRunners(ran("can't tell\n")).runners).bindTerminal(shown());
      return none.kind === "cant-tell" && none.mayBeEmpty === true;
    };
    assert.deepEqual(
      [await isEmpty(PIG_BIND), await isEmpty(OH_MY_PI_BIND), await isEmpty(PRIME_BIND)],
      [true, true, false],
    );
  });

  it("asks oh-my-pi's again at once when its title names another session, and not while it names the same one", async () => {
    const { runners, asked } = fakeRunners(bindAnswer(SESSION, agents[1]?.file ?? ""));
    const binder = new TerminalBinder(OH_MY_PI_BIND, runners);
    for (const title of ["Fix it", "Fix it"]) await binder.bindTerminal(shown(title));
    assert.equal(asked.length, 1);
    await binder.bindTerminal(shown("work"));
    assert.equal(asked.length, 2);
  });
});

describe("binding a terminal to its Codex session", () => {
  const DAY = "/home/me/.codex/sessions/2026/12/27";
  const CODEX_FILE = `${DAY}/rollout-2026-12-27T15-27-41-${SESSION}.jsonl`;
  const codex = (): BindableTerminal => ({
    ...claude(1304),
    foreground: { pid: 1304, name: "node", argv: ["node", "/usr/bin/codex", "--no-daemon"], cwd: "/work" },
  });
  const answering = (run: HelperRun) => new TerminalBinder(CODEX_BIND, fakeRunners(run).runners).bindTerminal(codex());

  it("asks the helper of the foreground pid, whatever its program, and answers the session and its file", async () => {
    const { runners, asked } = fakeRunners(bindAnswer(SESSION, CODEX_FILE));
    assert.deepEqual(await new TerminalBinder(CODEX_BIND, runners).bindTerminal(codex()), {
      kind: "bound",
      agent: "codex",
      sessionId: SESSION,
      transcript: CODEX_FILE,
      askedAt: NOW,
    });
    assert.deepEqual(asked[0]?.args, ["codex-session", "1304"]);
  });

  it("takes no file of another session", async () => {
    for (const path of [CODEX_FILE.replace(SESSION, NEXT_SESSION), `${DAY}/${SESSION}.jsonl`, CODEX_FILE.slice(1)])
      assert.match(cantTellBecause(await answering(bindAnswer(SESSION, path))), /was not a session id/, path);
  });

  it("knows the session before its first message is written", async () => {
    const binding = await answering(ran(`no transcript yet ${SESSION}\n`));
    assert.equal(binding.kind === "cant-tell" && binding.sessionId, SESSION);
  });

  it("says why when Codex has two conversations open, which is no empty chat", async () => {
    const binding = await answering(ran("can't tell\n"));
    assert.match(cantTellBecause(binding), /more than one conversation/);
    assert.equal(binding.kind === "cant-tell" && binding.mayBeEmpty, undefined);
  });
});

describe("binding a terminal to its Gemini conversation", () => {
  const CHATS = "/home/me/.gemini/tmp/work/chats";
  const GEMINI_FILE = `${CHATS}/session-2026-12-27T16-31-${SESSION.slice(0, 8)}.jsonl`;
  const gemini = (): BindableTerminal => ({
    ...claude(1304),
    foreground: { pid: 1304, name: "node", argv: ["node", "/usr/bin/gemini"], cwd: "/work" },
    title: "◇  Ready (work)",
  });
  const answering = (run: HelperRun) =>
    new TerminalBinder(GEMINI_BIND, fakeRunners(run).runners).bindTerminal(gemini());

  it("asks the helper of the foreground pid, without the title, and answers the conversation and its file", async () => {
    const { runners, asked } = fakeRunners(bindAnswer(SESSION, GEMINI_FILE));
    assert.deepEqual(await new TerminalBinder(GEMINI_BIND, runners).bindTerminal(gemini()), {
      kind: "bound",
      agent: "gemini",
      sessionId: SESSION,
      transcript: GEMINI_FILE,
      askedAt: NOW,
    });
    assert.deepEqual(asked[0]?.args, ["gemini-session", "1304"]);
  });

  it("takes an id a person gave, and the start of one where no more is known", async () => {
    for (const id of ["my-work", SESSION.slice(0, 8)]) {
      const file = `${CHATS}/session-2026-12-27T16-31-${id}.jsonl`;
      const binding = await answering(bindAnswer(id, file));
      assert.equal(binding.kind === "bound" && binding.transcript, file);
    }
  });

  it("takes no file of another conversation and no id Gemini cannot give", async () => {
    for (const [id, file] of [
      [NEXT_SESSION, GEMINI_FILE],
      ["../x", GEMINI_FILE],
      [SESSION, GEMINI_FILE.slice(1)],
    ] as const)
      assert.match(cantTellBecause(await answering(bindAnswer(id, file))), /was not a session id/, id);
  });

  it("is an empty chat, with the others to choose from, while nobody wrote in any that fits", async () => {
    const empty = await answering(ran("can't tell\n/home/me/.gemini/tmp\nnone empty\n"));
    const written = await answering(ran(`can't tell\n/home/me/.gemini/tmp\n${SESSION}\n${NEXT_SESSION}\n`));
    assert.deepEqual(
      [empty, written].map((binding) => binding.kind === "cant-tell" && [binding.mayBeEmpty, binding.store]),
      [
        [true, "/home/me/.gemini/tmp"],
        [undefined, "/home/me/.gemini/tmp"],
      ],
    );
  });
});

describe("binding a terminal to its Copilot session", () => {
  const COPILOT_FILE = `/home/me/.copilot/session-state/${SESSION}/events.jsonl`;
  const copilot = (title: string): BindableTerminal => ({
    ...claude(1304),
    foreground: { pid: 1304, name: "node", argv: ["node", "/usr/bin/copilot"], cwd: "/work" },
    title,
  });

  it("asks the helper of the foreground pid and the title, and answers the session and its file", async () => {
    const { runners, asked } = fakeRunners(bindAnswer(SESSION, COPILOT_FILE));
    assert.deepEqual(await new TerminalBinder(COPILOT_BIND, runners).bindTerminal(copilot("Fix it - GitHub Copilot")), {
      kind: "bound",
      agent: "copilot",
      sessionId: SESSION,
      transcript: COPILOT_FILE,
      askedAt: NOW,
    });
    assert.deepEqual(asked[0]?.args, ["copilot-session", "1304", "Fix it - GitHub Copilot"]);
  });

  it("takes only the file in the folder of the session, on a Windows machine too", async () => {
    const elsewhere = [COPILOT_FILE.replace(SESSION, NEXT_SESSION), `/home/me/${SESSION}/notes.jsonl`, "/events.jsonl"];
    for (const file of elsewhere) {
      const binder = new TerminalBinder(COPILOT_BIND, fakeRunners(bindAnswer(SESSION, file)).runners);
      assert.match(cantTellBecause(await binder.bindTerminal(copilot(""))), /was not a session id/, file);
    }
    const names = {
      sessionId: SESSION,
      transcript: `C:\\Users\\me\\.copilot\\session-state\\${SESSION}\\events.jsonl`,
    };
    const { binding } = COPILOT_BIND.answer(`${names.sessionId}\n${names.transcript}\n`, "windows");
    assert.deepEqual(binding, { kind: "bound", agent: "copilot", ...names });
  });

  it("asks again at once when the title is another one, and not while it stays", async () => {
    const { runners, asked } = fakeRunners(bindAnswer(SESSION, COPILOT_FILE));
    const binder = new TerminalBinder(COPILOT_BIND, runners);
    for (const title of ["Fix it - GitHub Copilot", "Fix it - GitHub Copilot", "GitHub Copilot"])
      await binder.bindTerminal(copilot(title));
    assert.equal(asked.length, 2);
  });
});

describe("binding a terminal to its Grok session", () => {
  const GROK_FILE = `/home/me/.grok/sessions/%2Fwork/${SESSION}/updates.jsonl`;
  const grok = (title: string): BindableTerminal => ({
    ...claude(1304),
    foreground: { pid: 1304, name: "grok", argv: ["grok"], cwd: "/work" },
    title,
  });
  const told = (stdout: string) => GROK_BIND.answer(stdout, undefined).binding;

  it("asks the helper of the foreground pid, and answers the session, its file and the size of its context", async () => {
    const { runners, asked } = fakeRunners(ran(`${SESSION}\n${GROK_FILE}\nwindow 128000\n`));
    const binding = await new TerminalBinder(GROK_BIND, runners).bindTerminal(grok("Fix it - grok"));
    assert.deepEqual(binding, {
      kind: "bound",
      agent: "grok",
      sessionId: SESSION,
      transcript: GROK_FILE,
      windowSize: 128_000,
      askedAt: NOW,
    });
    assert.deepEqual(asked[0]?.args, ["grok-session", "1304"]);
  });

  it("has no size until Grok told it, and is not told by an answer of another shape", () => {
    assert.deepEqual(told(`${SESSION}\n${GROK_FILE}\n`), {
      kind: "bound",
      agent: "grok",
      sessionId: SESSION,
      transcript: GROK_FILE,
    });
    for (const below of ["window 0", "window -1", "window 1e9", "window", "size 5", "window 5\nwindow 5"])
      assert.match(cantTellBecause(told(`${SESSION}\n${GROK_FILE}\n${below}\n`)), /was not a session id/, below);
    const copilot = `${SESSION}\n/home/me/.copilot/session-state/${SESSION}/events.jsonl\nwindow 5\n`;
    assert.match(cantTellBecause(COPILOT_BIND.answer(copilot, undefined).binding), /was not a session id/);
  });

  it("asks again at once when the title is another one, and not while it stays", async () => {
    const { runners, asked } = fakeRunners(bindAnswer(SESSION, GROK_FILE));
    const binder = new TerminalBinder(GROK_BIND, runners);
    for (const title of ["Fix it - grok", "Fix it - grok", "grok"]) await binder.bindTerminal(grok(title));
    assert.equal(asked.length, 2);
  });
});

describe("binding a terminal to its Kimi Code session", () => {
  const KIMI_SESSION = `session_${SESSION}`;
  const SESSIONS = "/home/me/.kimi-code/sessions";
  const FILE = `${SESSIONS}/wd_work_f9be197a95b0/${KIMI_SESSION}/agents/main/wire.jsonl`;
  const kimi = (title: string): BindableTerminal => ({
    ...claude(1304),
    foreground: { pid: 1304, name: "kimi-code", argv: ["kimi"], cwd: "/work" },
    title,
  });
  const told = (stdout: string) => KIMI_BIND.answer(stdout, undefined).binding;

  it("asks the helper of the foreground pid, and answers the session and its file", async () => {
    const { runners, asked } = fakeRunners(bindAnswer(KIMI_SESSION, FILE));
    assert.deepEqual(await new TerminalBinder(KIMI_BIND, runners).bindTerminal(kimi("Fix it")), {
      kind: "bound",
      agent: "kimi",
      sessionId: KIMI_SESSION,
      transcript: FILE,
      askedAt: NOW,
    });
    assert.deepEqual(asked[0]?.args, ["kimi-session", "1304"]);
  });

  it("takes only the file of the session's own agent", () => {
    for (const answer of [
      `${SESSION}\n${FILE}\n`,
      `session_${NEXT_SESSION}\n${FILE}\n`,
      `${KIMI_SESSION}\n${FILE.replace("main", "agent-0")}\n`,
      `${KIMI_SESSION}\n${FILE.replace("wire.jsonl", "state.json")}\n`,
    ])
      assert.match(cantTellBecause(told(answer)), /was not a session id/, answer);
  });

  it("may have no message yet when Kimi names no session", () => {
    const empty = told("can't tell\n");
    assert.equal(empty.kind === "cant-tell" && empty.mayBeEmpty, true);
  });

  it("asks again at once when the title is another one, and not while it stays", async () => {
    const { runners, asked } = fakeRunners(bindAnswer(KIMI_SESSION, FILE));
    const binder = new TerminalBinder(KIMI_BIND, runners);
    for (const title of ["Fix it", "Fix it", "Fork: Fix it"]) await binder.bindTerminal(kimi(title));
    assert.equal(asked.length, 2);
  });
});

describe("binding a terminal to its Antigravity conversation", () => {
  const BRAIN = "/home/me/.gemini/antigravity-cli/brain";
  const LOGS = ".system_generated/logs";
  const FILE = `${BRAIN}/${SESSION}/${LOGS}/transcript_full.jsonl`;
  const antigravity = (turn: number): BindableTerminal => ({
    ...claude(1304, turn),
    foreground: { pid: 1304, name: "agy", argv: ["/usr/bin/agy"], cwd: "/work" },
  });
  const told = (stdout: string) => ANTIGRAVITY_BIND.answer(stdout, undefined).binding;

  it("asks the helper of the foreground pid, and answers the conversation and its file", async () => {
    const { runners, asked } = fakeRunners(bindAnswer(SESSION, FILE));
    assert.deepEqual(await new TerminalBinder(ANTIGRAVITY_BIND, runners).bindTerminal(antigravity(0)), {
      kind: "bound",
      agent: "antigravity",
      sessionId: SESSION,
      transcript: FILE,
      askedAt: NOW,
    });
    assert.deepEqual(asked[0]?.args, ["antigravity-session", "1304"]);
  });

  it("takes only the whole transcript below the folder of the conversation", () => {
    for (const file of [
      `${BRAIN}/${NEXT_SESSION}/${LOGS}/transcript_full.jsonl`,
      `${BRAIN}/${SESSION}/${LOGS}/transcript.jsonl`,
      `${BRAIN}/${SESSION}/transcript_full.jsonl`,
      `${SESSION}/${LOGS}/transcript_full.jsonl`,
    ])
      assert.match(cantTellBecause(told(`${SESSION}\n${file}\n`)), /was not a session id/, file);
  });

  it("is in one with no message yet when it holds none, and in none that is known when that cannot be told", () => {
    const empty = told(`can't tell\n${BRAIN}\nanother empty\n`);
    assert.deepEqual([empty.kind === "cant-tell" && empty.mayBeEmpty, mayHaveLeft(empty, SESSION)], [true, true]);
    const untold = told("can't tell\n");
    assert.deepEqual(
      [untold.kind === "cant-tell" && untold.mayBeEmpty, mayHaveLeft(untold, SESSION)],
      [undefined, false],
    );
  });
});

describe("asking again after a temporary failure", () => {
  const RETRY_AFTER_MS = 10_000;
  const temporary: [string, HelperRun][] = [
    ["a run that failed", { kind: "failed", message: "the machine is unreachable" }],
    ["a machine with no binary", { kind: "unsupported", message: "can't read conversations on this machine" }],
    ["a helper that exited non-zero", ran("", 4, "I/O error")],
    ["an answer that is not a binding", ran("garbage\n")],
  ];
  for (const [title, failure] of temporary) {
    it(`asks again once 10 seconds have passed after ${title}, and not before`, async () => {
      let clock = 1_000;
      let answer: HelperRun = failure;
      const { runners, asked } = fakeRunners(() => answer);
      const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners, () => clock);
      const first = await binder.bindTerminal(claude(4242, 3));
      clock += RETRY_AFTER_MS - 1;
      const justBefore = await binder.bindTerminal(claude(4242, 3));
      const askedBefore = asked.length;
      clock += 1;
      answer = bindAnswer();
      const justAfter = await binder.bindTerminal(claude(4242, 3));
      assert.deepEqual(
        [first.kind, justBefore, askedBefore, justAfter, asked.length],
        ["cant-tell", first, 1, bound(SESSION, 11_000), 2],
      );
    });
  }

  it("asks at once, however recently it failed, when the turn changes", async () => {
    const clock = 0;
    const { runners, asked } = fakeRunners({ kind: "failed", message: "the machine is unreachable" });
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners, () => clock);
    await binder.bindTerminal(claude(4242, 3));
    await binder.bindTerminal(claude(4242, 4));
    assert.equal(asked.length, 2);
  });
});

describe("the time a binding says the helper was asked for its reading", () => {
  it("is when the ask was made, not when the helper answered", async () => {
    let clock = 1_000;
    const { runners } = fakeRunners(() => {
      clock = 5_000;
      return bindAnswer();
    });
    const binding = await new TerminalBinder(CLAUDE_CODE_BIND, runners, () => clock).bindTerminal(claude(4242, 3));
    assert.deepEqual(binding, bound(SESSION, 1_000));
  });

  it("stays that of the first ask for an answer given again from memory", async () => {
    let clock = 1_000;
    const { runners, asked } = fakeRunners(bindAnswer());
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners, () => clock);
    await binder.bindTerminal(claude(4242, 3));
    clock = 11_000;
    assert.deepEqual([await binder.bindTerminal(claude(4242, 3)), asked.length], [bound(SESSION, 1_000), 1]);
  });
});

describe("forgetting a terminal", () => {
  it("asks again for a terminal that was forgotten, though its pid and turn are the same", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners);
    await binder.bindTerminal(claude(4242, 3));
    binder.forget("t7");
    await binder.bindTerminal(claude(4242, 3));
    assert.equal(asked.length, 2);
  });

  it("keeps the other terminals' answers when one is forgotten", async () => {
    const { runners, asked } = fakeRunners(bindAnswer());
    const binder = new TerminalBinder(CLAUDE_CODE_BIND, runners);
    const other: BindableTerminal = { ...claude(4300, 3), terminal: "t8" };
    await binder.bindTerminal(claude(4242, 3));
    await binder.bindTerminal(other);
    binder.forget("t7");
    await binder.bindTerminal(other);
    assert.equal(asked.length, 2);
  });
});
