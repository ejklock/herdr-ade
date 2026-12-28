// Test design: the view of each tool from a recorded call, then the shapes the recorded ones do not hold.
//
// | tool       | case                                                | expected                                 |
// | shell      | ended, failed, both outputs, running, stopped       | output and code; none known              |
// | write      | a new file, one that was there, asked               | every line added; created or updated     |
// | edit       | asked, failed                                       | the replacement                          |
// | tree, analyze, read_image | asked                                | what was read                            |
// | delegate   | running, done, failed, cancelled, refused, resumed  | the state and the last words             |
// | refused    | a command, a tool with no subject                   | denied                                   |
// | any other  | an extension's, no input                            | other                                    |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ToolView } from "@herdr-ade/agent-port";
import { agentEnded, answered, asked, callsOf, person, recordedViews, viewOf } from "./lines.ts";

const text = (value: string) => ({ kind: "text", text: value }) as const;
const stopped = "Tool call was interrupted before completing";

describe("a command of goose", () => {
  it("is what it printed and the code it ended with", () => {
    const views = recordedViews("tools.jsonl", "Run two");
    assert.deepEqual(views[0], { kind: "command", command: text("echo first"), output: [text("first")], exitCode: 0 });
    assert.equal(views[1]?.kind === "command" && views[1].exitCode, 3);
    assert.deepEqual(views[1]?.kind === "command" && views[1].output, [text("second")]);
  });

  it("is what it printed on both outputs", () => {
    const ended = answered(3, "all", { structuredContent: { stdout: "a\nb", stderr: "c", exit_code: 0 } });
    const view = viewOf(asked(2, "shell", { command: "x" }), ended);
    assert.deepEqual(view, { kind: "command", command: text("x"), output: ["a", "b", "c"].map(text), exitCode: 0 });
  });

  it("has no code while it runs and when it was stopped", () => {
    const command = { kind: "command", command: text("x"), exitCode: null } as const;
    const call = asked(2, "shell", { command: "x" });
    assert.deepEqual(viewOf(call), { ...command, output: [] });
    assert.deepEqual(viewOf(call, answered(3, stopped, { isError: true })), { ...command, output: [text(stopped)] });
  });
});

describe("a file goose worked on", () => {
  const changed = (view: ToolView | undefined) =>
    view?.kind === "edit"
      ? view.hunks.flatMap(({ lines }) =>
          lines.map(({ op, text: line }) => `${op} ${line.kind === "text" ? line.text : ""}`),
        )
      : assert.fail(JSON.stringify(view));

  it("is every line of one it wrote, new or not", () => {
    const [view] = recordedViews("tools.jsonl", "Write it");
    assert.ok(view?.kind === "edit" && view.change === "create");
    assert.equal(view.path, "new.txt");
    assert.deepEqual(changed(view), ["add one", "add two"]);
    const again = viewOf(asked(2, "write", { path: "a", content: "b\n" }), answered(3, "Wrote a (1 lines)"));
    assert.equal(again?.kind === "edit" && again.change, "update");
    const waiting = viewOf(asked(2, "write", { path: "a", content: "b\n" }));
    assert.equal(waiting?.kind === "edit" && waiting.change, "create");
  });

  it("is the text put in the place of another", () => {
    for (const said of ["Change it", "Bad edit"]) {
      const [view] = recordedViews("tools.jsonl", said);
      assert.deepEqual(changed(view), ["remove green", "add yellow"], said);
    }
  });

  it("is what it looked at", () => {
    assert.deepEqual(
      recordedViews("tools.jsonl", "List it").map(({ kind }) => kind),
      ["read"],
    );
    for (const [name, input] of [
      ["analyze", { path: "src" }],
      ["read_image", { source: "src" }],
    ] as const) {
      const view = viewOf(asked(2, name, input));
      assert.equal(view?.kind === "read" && view.path, "src", name);
    }
  });
});

describe("a sub-agent of goose", () => {
  const sent = asked(2, "delegate", { instructions: "Look here\nand there" });
  const started = (seq: number, id = "c1") =>
    answered(seq, "Delegated to subagent s2", { _meta: { subagent_session_id: "s2" } }, id);
  const told = (...lines: Parameters<typeof callsOf>[0]) =>
    callsOf([person(1, "one"), ...lines]).map(({ view }) => (view.kind === "agent" ? [view.state, view.summary] : []));

  it("is what it was asked and how it ended, with its last words", () => {
    const [view] = recordedViews("tools.jsonl", "Send helper");
    assert.deepEqual(view, {
      kind: "agent",
      agentType: "general",
      task: "Hello three",
      background: false,
      agentId: "20261228_2",
      state: "done",
      toolUses: null,
      durationMs: null,
      summary: "Hi three.",
    });
  });

  it("runs until its end is told, which may be that it failed or was cancelled", () => {
    assert.deepEqual(told(sent), [["running", null]]);
    assert.deepEqual(told(sent, started(3)), [["running", null]]);
    const ends = [
      [agentEnded(4, "Subagent s2 completed: plain words", { delivered: "s2" }), ["done", "plain words"]],
      [agentEnded(4, "Subagent s2 failed: no model", { delivered: "s2" }), ["failed", null]],
      [agentEnded(4, "", { cancelled: ["s1", "s2"] }), ["failed", null]],
      [agentEnded(4, "Subagent s9 completed: x", { delivered: "s9" }), ["running", null]],
    ] as const;
    for (const [end, expected] of ends) assert.deepEqual(told(sent, started(3), end), [expected]);
    assert.deepEqual(told(sent, answered(3, "No such source", { isError: true })), [["failed", null]]);
  });

  it("has the end of each time it was taken up", () => {
    const lines = [
      sent,
      started(3),
      agentEnded(4, "Subagent s2 completed: first", { delivered: "s2" }),
      asked(5, "delegate", { instructions: "More" }, "c2"),
      started(6, "c2"),
      agentEnded(7, "Subagent s2 completed: second", { delivered: "s2" }),
    ];
    const both = [
      ["done", "first"],
      ["done", "second"],
    ];
    assert.deepEqual(told(...lines), both);
    assert.deepEqual(told(...[...lines].reverse()), both);
  });
});

describe("a call the person refused, and any other", () => {
  it("is denied, with what it was about", () => {
    const [view] = recordedViews("refused.jsonl", "Run the shell");
    assert.deepEqual(view, { kind: "denied", tool: "shell", subject: "echo fake-tool-ok | tee said.txt" });
    const declined = answered(3, "The user has declined to run this tool. DO NOT");
    assert.deepEqual(viewOf(asked(2, "x__y", {}), declined), { kind: "denied", tool: "x__y", subject: "" });
  });

  it("is other for a tool that is not goose's own, or that was given nothing", () => {
    assert.deepEqual(viewOf(asked(2, "github__search", { query: "a" })), { kind: "other" });
    assert.deepEqual(viewOf(asked(2, "delegate", {})), { kind: "other" });
  });
});
