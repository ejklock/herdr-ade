// The conversation a person chose for a terminal. Test design:
//
// | Case                    | Input                                                 | Asserts                              |
// | chosen                  | `several`, then `none`, with a choice made            | bound to the choice, marked as chosen |
// | exact evidence          | the helper names a session after a choice             | that session, and the choice is gone |
// | another title or pid    | a choice made under the first                         | not used, and gone when it returns   |
// | another database        | the terminal's database is no longer the choice's     | not used                             |
// | a failure that passes   | the helper answers nothing usable, then `several`     | not used, then used again            |
// | another chat pane       | a second binder over the same memory                  | the same choice                      |
// | a file per session      | Codex with two conversations open, and a third later  | the file chosen, then asked again    |
// | one with no message     | Codex just after /new                                 | an empty chat, with the list offered |
// | the list                | lines, an unnamed one, none, a bad line, exit 3, none | what they say; a failure's reason    |
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HelperRun, HelperRunners } from "@herdr-ade/agent-port";
import { TerminalBinder, type BindableTerminal, type BindHarness } from "../../src/bind/bind.ts";
import { ChoiceBinder, type ChoiceHarness, type ChoiceMemory } from "../../src/bind/choice.ts";
import { CODEX_BIND, CODEX_CHOICE } from "../../src/bind/codex.ts";
import { GEMINI_BIND, GEMINI_CHOICE } from "../../src/bind/gemini.ts";
import { OPENCODE_BIND, OPENCODE_CHOICE } from "../../src/bind/opencode.ts";

const DATABASE = "/home/me/opencode.db";
const SEVERAL = `several\n${DATABASE}\n`;
const CHOSEN = { kind: "bound", agent: "opencode", sessionId: "ses_b", transcript: DATABASE, chosenFrom: DATABASE };

const terminal = (title = "OC | Greeting", pid = 1304): BindableTerminal => ({
  terminal: "t7",
  machine: null,
  local: true,
  turn: 1,
  foreground: { pid, name: "opencode", argv: ["opencode"], cwd: "/work" },
  title,
});

function rig(
  memory: ChoiceMemory = new Map(),
  [evidence, listed]: [BindHarness, ChoiceHarness] = [OPENCODE_BIND, OPENCODE_CHOICE],
) {
  const helper: { run: HelperRun; asked: string[][] } = {
    run: { kind: "ran", code: 0, stdout: SEVERAL, stderr: "" },
    asked: [],
  };
  const runners: HelperRunners = {
    runnerFor: () => ({
      run: async (args) => {
        helper.asked.push(args);
        return helper.run;
      },
    }),
  };
  let now = 0;
  // Each reading is of the helper itself: the binder's own memory has its tests.
  const bound = new TerminalBinder(evidence, runners, () => (now += 60_000));
  const binder = new ChoiceBinder(listed, bound, runners, memory);
  const says = (stdout: string, code = 0): void => {
    helper.run = { kind: "ran", code, stdout, stderr: code === 0 ? "" : "no such database" };
  };
  return { binder, helper, says };
}

describe("the conversation chosen for a terminal", () => {
  it("is what the terminal is bound to while the title tells no session", async () => {
    const { binder, says } = rig();
    assert.equal((await binder.bindTerminal(terminal())).kind, "cant-tell");
    binder.choose(terminal(), DATABASE, { sessionId: "ses_b" });
    assert.deepEqual(await binder.bindTerminal(terminal()), CHOSEN);
    binder.choose(terminal("OpenCode"), DATABASE, { sessionId: "ses_b" });
    says(`none\n${DATABASE}\n`);
    assert.deepEqual(await binder.bindTerminal(terminal("OpenCode")), CHOSEN);
  });

  it("gives way for good to a session the title names", async () => {
    const { binder, says } = rig();
    binder.choose(terminal(), DATABASE, { sessionId: "ses_b" });
    says(`session ses_a\n${DATABASE}\n`);
    const told = await binder.bindTerminal(terminal());
    assert.deepEqual([told.kind, told.sessionId, "chosenFrom" in told], ["bound", "ses_a", false]);
    says(SEVERAL);
    assert.equal((await binder.bindTerminal(terminal())).kind, "cant-tell");
  });

  it("ends with the title and the process it was made for", async () => {
    for (const other of [terminal("OC | Other"), terminal("OC | Greeting", 99)]) {
      const { binder } = rig();
      binder.choose(terminal(), DATABASE, { sessionId: "ses_b" });
      assert.equal((await binder.bindTerminal(other)).kind, "cant-tell");
      assert.equal((await binder.bindTerminal(terminal())).kind, "cant-tell");
    }
  });

  it("is not used for another database, and stays through an answer that tells nothing", async () => {
    const { binder, says } = rig();
    binder.choose(terminal(), DATABASE, { sessionId: "ses_b" });
    for (const answer of ["several\n/other/opencode.db\n", "can't tell\n", "what\n"]) {
      says(answer);
      assert.equal((await binder.bindTerminal(terminal())).kind, "cant-tell", answer);
    }
    says(SEVERAL);
    assert.deepEqual(await binder.bindTerminal(terminal()), CHOSEN);
  });

  it("is known to every chat pane of the terminal", async () => {
    const memory: ChoiceMemory = new Map();
    rig(memory).binder.choose(terminal(), DATABASE, { sessionId: "ses_b" });
    assert.deepEqual(await rig(memory).binder.bindTerminal(terminal()), CHOSEN);
  });
});

describe("the conversations a person can choose from", () => {
  const list = (r: ReturnType<typeof rig>) => r.binder.list(terminal(), DATABASE, "/work");

  it("are the folder's, as the helper gives them", async () => {
    const r = rig();
    r.says(
      '{"id":"ses_b","title":"Greeting","updated":30,"asked":"say hi"}\n{"id":"ses_c","title":null,"updated":20,"asked":null}\n',
    );
    assert.deepEqual(await list(r), {
      kind: "listed",
      candidates: [
        { sessionId: "ses_b", title: "Greeting", updatedAt: 30, asked: "say hi" },
        { sessionId: "ses_c", title: undefined, updatedAt: 20, asked: undefined },
      ],
    });
    assert.deepEqual(r.helper.asked, [["opencode-sessions", DATABASE, "/work", "20"]]);
    r.says("");
    assert.deepEqual(await list(r), { kind: "listed", candidates: [] });
  });

  it("are not known when the helper fails or answers another shape", async () => {
    const r = rig();
    for (const bad of ["{", '{"id":"../x","title":null,"updated":1,"asked":null}', '{"id":"ses_a"}', "[]"]) {
      r.says(`${bad}\n`);
      assert.deepEqual(await list(r), { kind: "unknown", reason: "the helper's list could not be read" }, bad);
    }
    r.says("", 3);
    assert.deepEqual(await list(r), { kind: "unknown", reason: "no such database" });
    r.helper.run = { kind: "unsupported", message: "no binary" };
    assert.equal((await list(r)).kind, "unknown");
  });
});

describe("the conversation chosen for a Gemini terminal", () => {
  const STORE = "/home/me/.gemini/tmp";
  const fileOf = (id: string): string => `${STORE}/work/chats/session-2026-12-27T16-31-${id.slice(0, 8)}.jsonl`;
  const [A, B] = ["ae57e46f-1f0e-4b51-9c55-0d5c4d0f3a11", "my-work"] as const;
  const gemini = () => rig(new Map(), [GEMINI_BIND, GEMINI_CHOICE]);

  it("is listed with its file, whatever form its id has, and a line with another's file is not read", async () => {
    const { binder, helper, says } = gemini();
    const row = (id: string, file: string): string =>
      JSON.stringify({ id, title: null, updated: 5, asked: "Run", file });
    says(`${row(A, fileOf(A))}\n${row(B, fileOf(B))}\n`);
    const listed = await binder.list(terminal(), STORE, "/work");
    assert.deepEqual(listed.kind === "listed" && listed.candidates.map(({ transcript }) => transcript), [
      fileOf(A),
      fileOf(B),
    ]);
    assert.deepEqual(helper.asked, [["gemini-sessions", STORE, "/work", "20"]]);
    says(`${row(A, fileOf(B))}\n`);
    assert.equal((await binder.list(terminal(), STORE, "/work")).kind, "unknown");
  });

  it("stands while Gemini's title changes, and ends when another conversation fits", async () => {
    const { binder, says } = gemini();
    says(["can't tell", STORE, A, B, ""].join("\n"));
    binder.choose(terminal(), STORE, { sessionId: A, transcript: fileOf(A) });
    assert.equal((await binder.bindTerminal(terminal())).kind, "bound");
    says(["can't tell", STORE, A, B, "new", ""].join("\n"));
    assert.equal((await binder.bindTerminal(terminal())).kind, "cant-tell");
  });
});

describe("the conversation chosen for a Codex terminal", () => {
  const SESSIONS = "/home/me/.codex/sessions";
  const [A, B, C] = ["a", "b", "c"].map((end) => `01a2b81d-5c86-76d0-8835-2b6d3c0e66c${end}`) as [
    string,
    string,
    string,
  ];
  const fileOf = (id: string): string => `${SESSIONS}/2026/12/27/rollout-2026-12-27T15-27-41-${id}.jsonl`;
  const torn = (...open: string[]): string => ["can't tell", SESSIONS, ...open, ""].join("\n");
  const codex = () => rig(new Map(), [CODEX_BIND, CODEX_CHOICE]);
  const chosen = { sessionId: A, transcript: fileOf(A) };
  const bound = { kind: "bound", agent: "codex", ...chosen, chosenFrom: SESSIONS };

  it("is the file the list gave, until Codex opens another conversation", async () => {
    const { binder, says } = codex();
    says(torn(A, B));
    const untold = await binder.bindTerminal(terminal());
    assert.equal(untold.kind === "cant-tell" && untold.store, SESSIONS);
    binder.choose(terminal(), SESSIONS, chosen);
    assert.deepEqual(await binder.bindTerminal(terminal()), bound);
    says(torn(A, B, C));
    assert.equal((await binder.bindTerminal(terminal())).kind, "cant-tell");
  });

  it("ends with the name in the title", async () => {
    const { binder, says } = codex();
    says(torn(A, B));
    binder.choose(terminal("Fix it | work"), SESSIONS, chosen);
    assert.deepEqual(await binder.bindTerminal(terminal("Fix it | work")), bound);
    assert.equal((await binder.bindTerminal(terminal("work"))).kind, "cant-tell");
  });

  it("is offered on an empty chat while one of them has no message yet", async () => {
    const { binder, helper, says } = codex();
    says(torn(A, `${B} empty`));
    const untold = await binder.bindTerminal(terminal("work"));
    assert.deepEqual(untold.kind === "cant-tell" && [untold.mayBeEmpty, untold.store], [true, SESSIONS]);
    assert.deepEqual(helper.asked, [["codex-session", "1304", "work"]]);
  });

  it("is listed with its file, and a line without its own is not read", async () => {
    const { binder, helper, says } = codex();
    const row = (id: string, file: string): string =>
      JSON.stringify({ id, title: null, updated: 5, asked: "Run", file });
    says(`${row(A, fileOf(A))}\n`);
    assert.deepEqual(await binder.list(terminal(), SESSIONS, "/work"), {
      kind: "listed",
      candidates: [{ ...chosen, title: undefined, updatedAt: 5, asked: "Run" }],
    });
    assert.deepEqual(helper.asked, [["codex-sessions", SESSIONS, "/work", "20"]]);
    for (const bad of [row(A, fileOf(B)), row("last", fileOf(A)), row(A, "rollout.jsonl"), '{"id":"x"}']) {
      says(`${bad}\n`);
      assert.equal((await binder.list(terminal(), SESSIONS, "/work")).kind, "unknown", bad);
    }
  });
});
