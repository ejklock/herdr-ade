// Binding a Crush terminal. Test design:
//
// | Case                     | Input                                                  | Asserts                               |
// | the session Crush told   | the id and the database, on Unix and Windows           | bound, asked with the pid alone       |
// | a new conversation       | `can't tell`, the database and `another empty`         | an empty chat; left the one shown     |
// | not known                | `can't tell` alone, `unknown schema` alone             | why, and no empty chat                |
// | an answer of other shape | a file of another name, a sub-agent's id, more lines   | says so                               |
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MachineSystem } from "@herdr-ade/agent-port";
import { TerminalBinder, mayHaveLeft, type Binding } from "../../src/bind/bind.ts";
import { CRUSH_BIND } from "../../src/bind/crush.ts";

const DATABASE = "/work/.crush/crush.db";
const SESSION = "88e66b7a-006e-477a-9c62-ccd2cf9a3d6d";
const foreground = { pid: 1304, name: "crush", argv: ["crush"], cwd: "/work" };

async function bound(stdout: string, system: MachineSystem = "unix"): Promise<{ binding: Binding; asked: string[][] }> {
  const asked: string[][] = [];
  const run = async (args: string[]) => {
    asked.push(args);
    return { kind: "ran", code: 0, stdout, stderr: "" } as const;
  };
  const binder = new TerminalBinder(CRUSH_BIND, { runnerFor: () => ({ run, system: async () => system }) }, () => 5);
  const terminal = { terminal: "t7", machine: null, local: true, turn: 1, foreground, title: "crush work" };
  return { binding: await binder.bindTerminal(terminal), asked };
}

describe("binding a terminal to its Crush session", () => {
  it("is to the session Crush told, in the database of its project", async () => {
    const { binding, asked } = await bound(`${SESSION}\n${DATABASE}\n`);
    const expected = { kind: "bound", agent: "crush", sessionId: SESSION, transcript: DATABASE, askedAt: 5 };
    assert.deepEqual(binding, expected);
    assert.deepEqual(asked, [["crush-session", "1304"]]);
    assert.equal((await bound(`${SESSION}\nC:\\work\\.crush\\crush.db\n`, "windows")).binding.kind, "bound");
  });

  it("is an empty conversation before the first message, and after the one that was shown", async () => {
    const { binding } = await bound(`can't tell\n${DATABASE}\nanother empty\n`);
    assert.equal(binding.kind === "cant-tell" && binding.mayBeEmpty, true);
    assert.equal(mayHaveLeft(binding, SESSION), true);
  });

  it("says why it cannot be told", async () => {
    assert.deepEqual((await bound("can't tell\n")).binding, {
      kind: "cant-tell",
      reason: "Crush has told Herdr no conversation for this terminal",
    });
    assert.deepEqual((await bound("unknown schema\n")).binding, {
      kind: "cant-tell",
      reason: "this version of Crush keeps its conversations in a way the chat can't read yet",
    });
  });

  it("says so when the answer is of another shape", async () => {
    const answers = [
      "",
      `${SESSION}\n/work/other.db\n`,
      `${SESSION}$$call_1\n${DATABASE}\n`,
      `${SESSION}\n${DATABASE}\nmore\n`,
    ];
    for (const answer of answers) {
      const { binding } = await bound(answer);
      assert.match(binding.kind === "cant-tell" ? binding.reason : "", /was not a session id/, answer);
    }
  });
});
