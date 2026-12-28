// Binding a Command Code terminal. Test design:
//
// | Case                      | Input                                          | Asserts                                  |
// | the session of the record | the id and its file, on Unix and Windows       | bound, asked with the pid alone          |
// | a new conversation        | `no transcript yet` and the id                 | the session, with no transcript          |
// | not known                 | `can't tell`                                   | why, and no empty chat                   |
// | an answer of other shape  | the file of another session, its checkpoints   | says so                                  |
// | another title             | the same title twice, then another             | asked again at once for the other        |
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { MachineSystem } from "@herdr-ade/agent-port";
import { TerminalBinder, type Binding } from "../../src/bind/bind.ts";
import { COMMAND_CODE_BIND } from "../../src/bind/command-code.ts";

const SESSION = "6d081888-c48a-4437-a3e9-719615130629";
const FILE = `/home/me/.commandcode/projects/tmp-work/${SESSION}.jsonl`;
const foreground = { pid: 1304, name: "command-code", argv: ["command-code"], cwd: "/work" };
const terminal = { terminal: "t7", machine: null, local: true, turn: 1, foreground };

function binderOver(stdout: string, system: MachineSystem = "unix"): { binder: TerminalBinder; asked: string[][] } {
  const asked: string[][] = [];
  const run = async (args: string[]) => {
    asked.push(args);
    return { kind: "ran", code: 0, stdout, stderr: "" } as const;
  };
  const runners = { runnerFor: () => ({ run, system: async () => system }) };
  return { binder: new TerminalBinder(COMMAND_CODE_BIND, runners, () => 5), asked };
}

const bound = (stdout: string, system?: MachineSystem): Promise<Binding> =>
  binderOver(stdout, system).binder.bindTerminal(terminal);

describe("binding a terminal to its Command Code session", () => {
  it("is to the session of the record, and to its file", async () => {
    const { binder, asked } = binderOver(`${SESSION}\n${FILE}\n`);
    assert.deepEqual(await binder.bindTerminal(terminal), {
      kind: "bound",
      agent: "command-code",
      sessionId: SESSION,
      transcript: FILE,
      askedAt: 5,
    });
    assert.deepEqual(asked, [["command-code-session", "1304"]]);
    const onWindows = `${SESSION}\nC:\\Users\\me\\.commandcode\\projects\\work\\${SESSION}.jsonl\n`;
    assert.equal((await bound(onWindows, "windows")).kind, "bound");
  });

  it("tells the session before its first message", async () => {
    assert.deepEqual(await bound(`no transcript yet ${SESSION}\n`), {
      kind: "cant-tell",
      reason: "the conversation has no transcript yet",
      sessionId: SESSION,
    });
  });

  it("says why it cannot be told", async () => {
    assert.deepEqual(await bound("can't tell\n"), {
      kind: "cant-tell",
      reason: "Command Code keeps no record of the conversation in this terminal",
    });
  });

  it("takes only the session's own file", async () => {
    for (const file of [FILE.replace("6d08", "7d08"), FILE.replace(".jsonl", ".checkpoints.jsonl")])
      assert.equal((await bound(`${SESSION}\n${file}\n`)).kind, "cant-tell", file);
  });

  it("asks again at once when the title is another one, and not while it stays", async () => {
    const { binder, asked } = binderOver(`${SESSION}\n${FILE}\n`);
    for (const title of ["⌘ a", "⌘ a", "⌘ b"]) await binder.bindTerminal({ ...terminal, title });
    assert.equal(asked.length, 2);
  });
});
