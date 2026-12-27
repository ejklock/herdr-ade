// Binding an OpenCode terminal from its title. Test design:
//
// | Case                     | Input                                                  | Asserts                               |
// | one session              | `session <id>` and the database, on Unix and Windows   | bound, asked with the pid and title   |
// | no session told          | `none`, `several`, `can't tell`, `unknown schema`      | why; only `none` may be an empty chat |
// | another title            | the same pid and turn, another title, then the first   | asked again each time                 |
// | the same title           | twice within 20 s                                      | asked once                            |
// | no title                 | absent, empty                                          | nothing asked                         |
// | an answer of other shape | no database, a relative one, more lines, a bad id      | says so                               |
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HelperRunners, MachineSystem } from "@herdr-ade/agent-port";
import { TerminalBinder, type BindableTerminal, type Binding } from "../../src/bind/bind.ts";
import { OPENCODE_BIND } from "../../src/bind/opencode.ts";

const DATABASE = "/home/me/.local/share/opencode/opencode.db";
const SESSION = "ses_2b67c1a15001OnlVcIPRFjzcqi";

const terminal = (title?: string): BindableTerminal => ({
  terminal: "t7",
  machine: null,
  local: true,
  turn: 1,
  foreground: { pid: 1304, name: "opencode", argv: ["opencode"], cwd: "/work" },
  ...(title === undefined ? {} : { title }),
});

function binderOver(stdout: string, system?: MachineSystem) {
  const asked: string[][] = [];
  const runners: HelperRunners = {
    runnerFor: () => ({
      run: async (args) => {
        asked.push(args);
        return { kind: "ran", code: 0, stdout, stderr: "" };
      },
      ...(system === undefined ? {} : { system: async () => system }),
    }),
  };
  return { binder: new TerminalBinder(OPENCODE_BIND, runners, () => 5), asked };
}

const answered = (stdout: string, system?: MachineSystem): Promise<Binding> =>
  binderOver(stdout, system).binder.bindTerminal(terminal("OC | Fix it"));

describe("binding a terminal to its OpenCode session", () => {
  it("asks the helper for the session the title names, and answers it with its database", async () => {
    const { binder, asked } = binderOver(`session ${SESSION}\n${DATABASE}\n`);
    const binding = await binder.bindTerminal(terminal("OC | Fix it"));
    const bound = { kind: "bound", agent: "opencode", sessionId: SESSION, transcript: DATABASE, askedAt: 5 };
    assert.deepEqual(binding, bound);
    assert.deepEqual(asked, [["opencode-session", "1304", "OC | Fix it"]]);
    const windows = await answered(`session ${SESSION}\nC:\\Users\\me\\opencode.db\n`, "windows");
    assert.equal(windows.kind, "bound");
  });

  it("says why no session is told, and takes only the start screen for an empty conversation", async () => {
    const told = await Promise.all(
      [`none\n${DATABASE}\n`, `several\n${DATABASE}\n`, "can't tell\n", "unknown schema\n"].map((out) => answered(out)),
    );
    assert.deepEqual(
      told.map((binding) => binding.kind === "cant-tell" && [binding.mayBeEmpty === true, binding.reason]),
      [
        [true, "OpenCode names its conversation a moment after the first message"],
        [false, "more than one OpenCode conversation has the title this one shows"],
        [false, "no OpenCode conversation has the title the terminal shows"],
        [false, "this version of OpenCode keeps its conversations in a way the chat can't read yet"],
      ],
    );
  });

  it("asks again when the title changes, on the same process and turn, and not while it stays", async () => {
    const { binder, asked } = binderOver(`session ${SESSION}\n${DATABASE}\n`);
    for (const title of ["OC | One", "OC | One", "OC | Two", "OC | One"]) await binder.bindTerminal(terminal(title));
    assert.deepEqual(
      asked.map(([, , title]) => title),
      ["OC | One", "OC | Two", "OC | One"],
    );
  });

  it("asks nothing of a terminal with no title", async () => {
    const { binder, asked } = binderOver("");
    for (const title of [undefined, ""]) {
      const binding = await binder.bindTerminal(terminal(title));
      assert.match(binding.kind === "cant-tell" ? binding.reason : "", /does not say the title/);
    }
    assert.deepEqual(asked, []);
  });

  it("says so when the answer is of another shape", async () => {
    const answers = [
      "",
      "what\n",
      `session ${SESSION}\n`,
      `session ${SESSION}\nopencode.db\n`,
      `session ${SESSION}\n${DATABASE}\nmore\n`,
      `session ses_../x\n${DATABASE}\n`,
    ];
    for (const answer of answers) {
      const binding = await answered(answer);
      assert.match(binding.kind === "cant-tell" ? binding.reason : "", /was not a session id/, answer);
    }
  });
});
