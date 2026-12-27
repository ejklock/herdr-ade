// The conversation a person chose for a terminal. Test design:
//
// | Case                    | Input                                                 | Asserts                              |
// | chosen                  | `several`, then `none`, with a choice made            | bound to the choice, marked as chosen |
// | exact evidence          | the helper names a session after a choice             | that session, and the choice is gone |
// | another title or pid    | a choice made under the first                         | not used, and gone when it returns   |
// | another database        | the terminal's database is no longer the choice's     | not used                             |
// | a failure that passes   | the helper answers nothing usable, then `several`     | not used, then used again            |
// | another chat pane       | a second binder over the same memory                  | the same choice                      |
// | the list                | lines, an unnamed one, none, a bad line, exit 3, none | what they say; a failure's reason    |
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HelperRun, HelperRunners } from "@herdr-ade/agent-port";
import { TerminalBinder, type BindableTerminal } from "../../src/bind/bind.ts";
import { ChoiceBinder, type ChoiceMemory } from "../../src/bind/choice.ts";
import { OPENCODE_BIND, OPENCODE_CHOICE } from "../../src/bind/opencode.ts";

const DATABASE = "/home/me/opencode.db";
const SEVERAL = `several\n${DATABASE}\n`;
const CHOSEN = { kind: "bound", agent: "opencode", sessionId: "ses_b", transcript: DATABASE, chosen: true };

const terminal = (title = "OC | Greeting", pid = 1304): BindableTerminal => ({
  terminal: "t7",
  machine: null,
  local: true,
  turn: 1,
  foreground: { pid, name: "opencode", argv: ["opencode"], cwd: "/work" },
  title,
});

function rig(memory: ChoiceMemory = new Map()) {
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
  const bound = new TerminalBinder(OPENCODE_BIND, runners, () => (now += 60_000));
  const binder = new ChoiceBinder(OPENCODE_CHOICE, bound, runners, memory);
  const says = (stdout: string, code = 0): void => {
    helper.run = { kind: "ran", code, stdout, stderr: code === 0 ? "" : "no such database" };
  };
  return { binder, helper, says };
}

describe("the conversation chosen for a terminal", () => {
  it("is what the terminal is bound to while the title tells no session", async () => {
    const { binder, says } = rig();
    assert.equal((await binder.bindTerminal(terminal())).kind, "cant-tell");
    binder.choose(terminal(), DATABASE, "ses_b");
    assert.deepEqual(await binder.bindTerminal(terminal()), CHOSEN);
    binder.choose(terminal("OpenCode"), DATABASE, "ses_b");
    says(`none\n${DATABASE}\n`);
    assert.deepEqual(await binder.bindTerminal(terminal("OpenCode")), CHOSEN);
  });

  it("gives way for good to a session the title names", async () => {
    const { binder, says } = rig();
    binder.choose(terminal(), DATABASE, "ses_b");
    says(`session ses_a\n${DATABASE}\n`);
    const told = await binder.bindTerminal(terminal());
    assert.deepEqual([told.kind, told.sessionId, "chosen" in told], ["bound", "ses_a", false]);
    says(SEVERAL);
    assert.equal((await binder.bindTerminal(terminal())).kind, "cant-tell");
  });

  it("ends with the title and the process it was made for", async () => {
    for (const other of [terminal("OC | Other"), terminal("OC | Greeting", 99)]) {
      const { binder } = rig();
      binder.choose(terminal(), DATABASE, "ses_b");
      assert.equal((await binder.bindTerminal(other)).kind, "cant-tell");
      assert.equal((await binder.bindTerminal(terminal())).kind, "cant-tell");
    }
  });

  it("is not used for another database, and stays through an answer that tells nothing", async () => {
    const { binder, says } = rig();
    binder.choose(terminal(), DATABASE, "ses_b");
    for (const answer of ["several\n/other/opencode.db\n", "can't tell\n", "what\n"]) {
      says(answer);
      assert.equal((await binder.bindTerminal(terminal())).kind, "cant-tell", answer);
    }
    says(SEVERAL);
    assert.deepEqual(await binder.bindTerminal(terminal()), CHOSEN);
  });

  it("is known to every chat pane of the terminal", async () => {
    const memory: ChoiceMemory = new Map();
    rig(memory).binder.choose(terminal(), DATABASE, "ses_b");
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
