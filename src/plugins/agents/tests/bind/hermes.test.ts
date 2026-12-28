// Binding a Hermes terminal. Test design:
//
// | Case                     | Input                                                  | Asserts                               |
// | the session Hermes told   | the id and the database, on Unix and Windows           | bound, asked with the pid alone       |
// | a new conversation       | `can't tell`, the database and `another empty`         | an empty chat; left the one shown     |
// | not known                | `can't tell` alone, `unknown schema` alone             | why, and no empty chat                |
// | an answer of other shape | a file of another name, another id, more lines   | says so                               |
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MachineSystem } from "@herdr-ade/agent-port";
import { TerminalBinder, mayHaveLeft, type Binding } from "../../src/bind/bind.ts";
import { HERMES_BIND } from "../../src/bind/hermes.ts";

const DATABASE = "/home/me/.hermes/state.db";
const SESSION = "local-574bf0945bf7391002e5ee954b784115171ba2b274b17d17a68ff45776f0db3e";
const foreground = { pid: 1304, name: "hermes", argv: ["hermes"], cwd: "/work" };

async function bound(stdout: string, system: MachineSystem = "unix"): Promise<{ binding: Binding; asked: string[][] }> {
  const asked: string[][] = [];
  const run = async (args: string[]) => {
    asked.push(args);
    return { kind: "ran", code: 0, stdout, stderr: "" } as const;
  };
  const binder = new TerminalBinder(HERMES_BIND, { runnerFor: () => ({ run, system: async () => system }) }, () => 5);
  const terminal = { terminal: "t7", machine: null, local: true, turn: 1, foreground, title: "hermes work" };
  return { binding: await binder.bindTerminal(terminal), asked };
}

describe("binding a terminal to its Hermes session", () => {
  it("is to the session Hermes told, in the database of its profile", async () => {
    const { binding, asked } = await bound(`${SESSION}\n${DATABASE}\n`);
    const expected = { kind: "bound", agent: "hermes", sessionId: SESSION, transcript: DATABASE, askedAt: 5 };
    assert.deepEqual(binding, expected);
    assert.deepEqual(asked, [["hermes-session", "1304"]]);
    assert.equal((await bound(`${SESSION}\nC:\\Users\\me\\.hermes\\state.db\n`, "windows")).binding.kind, "bound");
  });

  it("is an empty conversation before its session is saved, and after the one that was shown", async () => {
    const { binding } = await bound(`can't tell\n${DATABASE}\nanother empty\n`);
    assert.equal(binding.kind === "cant-tell" && binding.mayBeEmpty, true);
    assert.equal(mayHaveLeft(binding, SESSION), true);
  });

  it("says why it cannot be told", async () => {
    assert.deepEqual((await bound("can't tell\n")).binding, {
      kind: "cant-tell",
      reason: "Hermes has told Herdr no conversation for this terminal",
    });
    assert.deepEqual((await bound("unknown schema\n")).binding, {
      kind: "cant-tell",
      reason: "this version of Hermes keeps its conversations in a way the chat can't read yet",
    });
  });

  it("says so when the answer is of another shape", async () => {
    const answers = [
      "",
      `${SESSION}\n/work/other.db\n`,
      `${SESSION} 1\n${DATABASE}\n`,
      `${SESSION}\n${DATABASE}\nmore\n`,
    ];
    for (const answer of answers) {
      const { binding } = await bound(answer);
      assert.match(binding.kind === "cant-tell" ? binding.reason : "", /was not a session id/, answer);
    }
  });
});
