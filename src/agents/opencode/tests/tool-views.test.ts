// The views of OpenCode's tools that the captured session does not show. Test design:
//
// | Case                          | Input                                                       | Asserts                              |
// | a call that runs              | a shell, a sub-agent and a question with no result          | no output, running, waiting          |
// | a write over a file           | a result that begins with "Wrote"; 11 lines; an empty file  | update; ten lines shown; no hunk     |
// | an edit with no recorded diff | the input's old and new text; no files, a patch of no hunk  | the lines removed and added          |
// | a sub-agent waited for        | completed; failed                                           | done with its words; failed          |
// | a question turned down        | an error; two labels; no answer                             | declined; joined; null               |
// | input of another shape        | each tool with no input and with numbers in every field     | other                                |
// | results                       | an error, an error of no shape, a code, an exit line's text | the message, empty, isError, left out |
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Fields } from "@herdr-ade/agent-kit";
import type { ToolResult, ToolView } from "@herdr-ade/agent-port";
import { resultOf, toolViewOf } from "../src/tool-views.ts";

const answered = (text: string, isError = false): ToolResult => ({
  body: text === "" ? [] : [{ kind: "text", text }],
  isError,
  images: [],
});

const viewOf = (name: string, input: Fields, result: ToolResult | null = null, metadata: Fields = {}): ToolView =>
  toolViewOf({ name, input, metadata, result });

describe("what OpenCode's tools did", () => {
  it("shows a call that runs", () => {
    assert.deepEqual(viewOf("bash", { command: "ls" }), {
      kind: "command",
      command: { kind: "text", text: "ls" },
      output: [],
      exitCode: null,
    });
    const agent = viewOf("subagent", { description: "Look", agent: "explore" });
    assert.deepEqual(agent, {
      kind: "agent",
      agentType: "explore",
      task: "Look",
      background: false,
      agentId: null,
      state: "running",
      toolUses: null,
      durationMs: null,
      summary: null,
    });
    const asked = viewOf("question", { questions: [{ question: "Which?" }] });
    assert.deepEqual(asked, {
      kind: "questions",
      questions: [{ header: "", question: "Which?", answer: null }],
      state: "waiting",
    });
  });

  it("shows the first lines of a write and says whether the file was there", () => {
    const content = Array.from({ length: 11 }, (_, index) => `line ${index}`).join("\n");
    const long = viewOf("write", { path: "/a", content }, answered("Wrote file successfully: /a"));
    assert.ok(long.kind === "edit");
    assert.deepEqual([long.change, long.added, long.omitted, long.hunks[0]?.lines.length], ["update", 11, 1, 10]);
    const empty = viewOf("write", { path: "/a", content: "" }, answered("Created file successfully: /a"));
    assert.ok(empty.kind === "edit");
    assert.deepEqual([empty.change, empty.added, empty.hunks], ["create", 0, []]);
  });

  it("reads an edit from what was asked while no change is recorded", () => {
    const input = { path: "/a", oldString: "one", newString: "two\nthree" };
    const asked = {
      kind: "edit",
      path: "/a",
      change: "update",
      hunks: [
        {
          oldStart: null,
          newStart: null,
          lines: [
            { op: "remove", text: { kind: "text", text: "one" } },
            { op: "add", text: { kind: "text", text: "two" } },
            { op: "add", text: { kind: "text", text: "three" } },
          ],
        },
      ],
      added: 2,
      removed: 1,
      omitted: 0,
    };
    for (const metadata of [{}, { files: [] }, { files: [{ patch: "--- a\n+++ b\n" }] }, { files: [{ patch: 3 }] }])
      assert.deepEqual(viewOf("edit", input, null, metadata), asked);
  });

  it("shows how a sub-agent the agent waited for ended", () => {
    const input = { description: "Look" };
    const metadata = { sessionID: "ses_b", status: "completed" };
    const [done, failed] = [answered("Found it"), answered("It broke", true)].map((result) =>
      viewOf("subagent", input, result, metadata),
    );
    assert.ok(done?.kind === "agent" && failed?.kind === "agent");
    assert.deepEqual([done.agentId, done.background, done.state, done.summary], ["ses_b", false, "done", "Found it"]);
    assert.deepEqual([failed.state, failed.summary], ["failed", "It broke"]);
  });

  it("shows the answers of a question, or that it was turned down", () => {
    const input = { questions: [{ question: "Which?" }, { question: "Why?" }] };
    const chosen = viewOf("question", input, answered("ok"), { answers: [["A", "B"], []] });
    assert.ok(chosen.kind === "questions");
    assert.deepEqual([chosen.state, chosen.questions.map(({ answer }) => answer)], ["answered", ["A, B", null]]);
    const declined = viewOf("question", input, answered("no", true));
    assert.ok(declined.kind === "questions");
    assert.equal(declined.state, "declined");
  });

  it("shows a call that lacks what its view needs as another tool's", () => {
    const wrong = {
      command: 1,
      path: 2,
      content: 3,
      oldString: 4,
      newString: 5,
      pattern: 6,
      description: 7,
      questions: 8,
    };
    for (const name of ["shell", "bash", "edit", "write", "read", "grep", "glob", "subagent", "question", "webfetch"])
      for (const input of [{}, wrong]) assert.deepEqual(viewOf(name, input), { kind: "other" }, name);
  });

  it("reads the outcome of a call", () => {
    assert.equal(resultOf({ status: "running" }), null);
    assert.deepEqual(resultOf({ status: "error", error: { message: "No" } }), answered("No", true));
    assert.deepEqual(resultOf({ status: "error" }), answered("", true));
    const content = [{ type: "text", text: "out" }, { type: "text", text: "Exit code: 2" }, { type: "file" }, null];
    assert.deepEqual(resultOf({ status: "completed", content, metadata: { exit: 2 } }), answered("out", true));
    assert.deepEqual(resultOf({ status: "completed", content, metadata: { exit: 0 } }), answered("out"));
    assert.deepEqual(resultOf({ status: "completed" }), answered(""));
  });
});
