// Binding a goose terminal. Test design:
//
// | Case                     | Input                                                  | Asserts                               |
// | one session              | the id and the database, on Unix and Windows           | bound, asked with the pid alone       |
// | several fit              | `can't tell`, the database and the ids                 | why, where they are kept, which       |
// | one made later           | the same with `newer`, or without it                   | may have left the one shown, or not   |
// | no database, or another shape of it | `can't tell` alone, `unknown schema` alone  | why, with nothing to choose from      |
// | an answer of other shape | a file of another name, a bad id, more lines           | says so                               |
// | the list                 | a folder of the database                               | its command and the ids it takes      |
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MachineSystem } from "@herdr-ade/agent-port";
import { TerminalBinder, mayHaveLeft, type Binding } from "../../src/bind/bind.ts";
import { GOOSE_BIND, GOOSE_CHOICE } from "../../src/bind/goose.ts";

const DATABASE = "/home/me/.local/share/goose/sessions/sessions.db";
const foreground = { pid: 1304, name: "goose", argv: ["goose"], cwd: "/work" };

async function bound(stdout: string, system: MachineSystem = "unix"): Promise<{ binding: Binding; asked: string[][] }> {
  const asked: string[][] = [];
  const run = async (args: string[]) => {
    asked.push(args);
    return { kind: "ran", code: 0, stdout, stderr: "" } as const;
  };
  const binder = new TerminalBinder(GOOSE_BIND, { runnerFor: () => ({ run, system: async () => system }) }, () => 5);
  const terminal = { terminal: "t7", machine: null, local: true, turn: 1, foreground, title: "🪿 work" };
  return { binding: await binder.bindTerminal(terminal), asked };
}

describe("binding a terminal to its goose session", () => {
  it("is to the session the helper tells, in goose's one database", async () => {
    const { binding, asked } = await bound(`20261228_1\n${DATABASE}\n`);
    const expected = { kind: "bound", agent: "goose", sessionId: "20261228_1", transcript: DATABASE, askedAt: 5 };
    assert.deepEqual(binding, expected);
    assert.deepEqual(asked, [["goose-session", "1304"]]);
    const windows = await bound("a\nC:\\Users\\me\\goose\\data\\sessions\\sessions.db\n", "windows");
    assert.equal(windows.binding.kind, "bound");
  });

  it("names the sessions that fit when more than one does, to choose from", async () => {
    assert.deepEqual((await bound(`can't tell\n${DATABASE}\n20261228_2\n20261228_1\n`)).binding, {
      kind: "cant-tell",
      reason: "goose tells no program which of its conversations this terminal is in",
      store: DATABASE,
      among: "20261228_2 20261228_1",
    });
  });

  it("may have left the session it was in once a newer one may be its own, and not while there is only too little to tell", async () => {
    const { binding: newer } = await bound(`can't tell\n${DATABASE}\nnewer\n20261228_2\n20261228_1\n`);
    assert.deepEqual([mayHaveLeft(newer, "20261228_1"), mayHaveLeft(newer, "20261228_2")], [true, true]);
    const { binding: several } = await bound(`can't tell\n${DATABASE}\n20261228_2\n20261228_1\n`);
    assert.equal(mayHaveLeft(several, "20261228_1"), false);
  });

  it("says why there is nothing to choose from", async () => {
    const { binding: none } = await bound("can't tell\n");
    assert.deepEqual(none, {
      kind: "cant-tell",
      reason: "goose tells no program which of its conversations this terminal is in",
    });
    const { binding: other } = await bound("unknown schema\n");
    assert.deepEqual(other, {
      kind: "cant-tell",
      reason: "this version of goose keeps its conversations in a way the chat can't read yet",
    });
  });

  it("says so when the answer is of another shape", async () => {
    const answers = [
      "",
      `a\n/home/me/other.db\n`,
      `a b\n${DATABASE}\n`,
      `a\n${DATABASE}\nmore\n`,
      "unknown schema\nx\n",
    ];
    for (const answer of answers) {
      const { binding } = await bound(answer);
      assert.match(binding.kind === "cant-tell" ? binding.reason : "", /was not a session id/, answer);
    }
  });

  it("lists the sessions of a folder", () => {
    assert.deepEqual(GOOSE_CHOICE.asks(DATABASE, "/work", 20), ["goose-sessions", DATABASE, "/work", "20"]);
    assert.deepEqual([GOOSE_CHOICE.isSession("20261228_1"), GOOSE_CHOICE.isSession("../x")], [true, false]);
  });
});
