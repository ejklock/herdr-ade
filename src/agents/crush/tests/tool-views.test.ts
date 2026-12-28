// Test design: the views of the recorded calls, then the cases the recorded ones do not hold.
//
// | tool     | case                                                      | expected                                  |
// | bash     | works, fails, printed nothing, aborted, background        | the lines, without Crush's own; the code  |
// | write    | a new file, one that was there                            | its content; what changed                 |
// | edit     | one, several, before it is told, of a missing file        | the hunks, numbered once told             |
// | question | waiting, chosen, own words, yes, cancelled                | the state and the answers                 |
// | any      | denied, unknown, an input still being written             | denied; other                             |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ToolView } from "@herdr-ade/agent-port";
import { answered, asked, ranByHand, recordedViews, viewOf } from "./lines.ts";

const textsOf = (parts: readonly { kind: string; text?: string }[]) => parts.map(({ text }) => text);

const ranOf = (view: ToolView | undefined) =>
  view?.kind === "command" ? [textsOf([view.command]), textsOf(view.output), view.exitCode] : view?.kind;

const changeOf = (view: ToolView | undefined) =>
  view?.kind === "edit"
    ? [
        view.path,
        view.change,
        view.hunks.map(({ oldStart, lines }) => [
          oldStart,
          ...lines.map(({ op, text }) => [op, ...textsOf([text])].join(" ")),
        ]),
      ]
    : view?.kind;

const printed = (content: string, more?: object) =>
  ranOf(viewOf(asked(2, "bash", { command: "x" }), answered(3, content, more)));

describe("the views of Crush's tools", () => {
  it("show a command with what it printed and how it ended", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Run two").map(ranOf), [
      [["echo first"], ["first"], 0],
      [["echo second; exit 3"], ["second"], 3],
    ]);
    assert.deepEqual(printed("no output"), [["x"], [], 0]);
    assert.deepEqual(printed("\nExit code 1\n\n<cwd>/a</cwd>"), [["x"], [], 1]);
    assert.deepEqual(printed("a\n\nCommand was aborted before completion\n\n<cwd>/a</cwd>")?.[2], null);
    assert.deepEqual(ranOf(viewOf(asked(2, "bash", { command: "x" }))), [["x"], [], null]);
  });

  it("show a command in the background, and one that was stopped, with no code", () => {
    assert.equal(ranOf(recordedViews("tools.jsonl", "Job it")[0])?.[2], null);
    assert.deepEqual(recordedViews("tools.jsonl", "Sleep it").map(ranOf), [[["sleep 20; echo woke"], [], null]]);
  });

  it("show a command the person ran", () => {
    assert.deepEqual(ranOf(viewOf(ranByHand(2, { command: "ls", output: "a\nb\n", exit_code: 2 }))), [
      ["ls"],
      ["a", "b"],
      2,
    ]);
  });

  it("show what a write and an edit changed, with the lines' numbers once Crush tells them", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Write it").map(changeOf), [
      ["/tmp/work/new.txt", "create", [[null, "add one", "add two"]]],
    ]);
    assert.deepEqual(changeOf(recordedViews("tools.jsonl", "Change it")[1]), [
      "/tmp/work/colors.txt",
      "update",
      [[1, "context red", "remove green", "add yellow", "context blue"]],
    ]);
    const diff = "--- a/f\n+++ b/f\n@@ -1 +1 @@\n-a\n+b\n";
    assert.deepEqual(
      changeOf(viewOf(asked(2, "write", { file_path: "f", content: "b" }), answered(3, "ok", { metadata: { diff } }))),
      ["f", "update", [[1, "remove a", "add b"]]],
    );
    assert.deepEqual(changeOf(viewOf(asked(2, "write", { file_path: "f", content: "b" }))), [
      "f",
      "create",
      [[null, "add b"]],
    ]);
  });

  it("show the replacements an edit asked for before it is told, and when it failed", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Bad edit").map(changeOf), [
      ["/tmp/work/none.txt", "update", [[null, "remove green", "add yellow"]]],
    ]);
    const edits = [
      { old_string: "a", new_string: "b" },
      { old_string: "c", new_string: "" },
    ];
    assert.deepEqual(changeOf(viewOf(asked(2, "edit", { file_path: "f", edits }))), [
      "f",
      "update",
      [
        [null, "remove a", "add b"],
        [null, "remove c"],
      ],
    ]);
  });

  it("show what was read and what was searched for, with how much was found", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Change it")[0], {
      kind: "read",
      path: "/tmp/work/colors.txt",
      detail: "3 lines",
    });
    assert.deepEqual(recordedViews("tools.jsonl", "Search it"), [
      { kind: "search", pattern: "red", detail: "1 match" },
      { kind: "search", pattern: "*.txt", detail: "3 files" },
      { kind: "read", path: "/tmp/work", detail: null },
    ]);
    assert.deepEqual(viewOf(asked(2, "ls", {})), { kind: "read", path: ".", detail: null });
    assert.deepEqual(viewOf(asked(2, "web_search", { query: "a" })), { kind: "search", pattern: "a", detail: null });
    assert.deepEqual(viewOf(asked(2, "fetch", { url: "http://a" })), { kind: "read", path: "http://a", detail: null });
  });

  it("show a sub-agent with its report", () => {
    const [view] = recordedViews("tools.jsonl", "Send helper");
    assert.deepEqual(view, {
      kind: "agent",
      agentType: "hello",
      task: "Hello three",
      background: true,
      agentId: null,
      state: "done",
      toolUses: null,
      durationMs: null,
      summary: "Hi three.",
    });
    const refused = viewOf(asked(2, "agent_dispatch", { prompt: "a" }), answered(3, "no", { is_error: true }));
    assert.equal(refused?.kind === "agent" && refused.state, "failed");
  });

  it("show the questions with the person's answers", () => {
    assert.deepEqual(recordedViews("asked.jsonl", "dAsk me"), [
      {
        kind: "questions",
        questions: [{ header: "Color", question: "Which color?", answer: "Red" }],
        state: "answered",
      },
    ]);
    const [cancelled] = recordedViews("asked.jsonl", "Ask me");
    assert.equal(cancelled?.kind === "questions" && cancelled.state, "declined");
    const asks = asked(2, "question", { questions: [{ question: "Sure?", label: "Ok" }, { question: "Why?" }] });
    const waiting = viewOf(asks);
    assert.equal(waiting?.kind === "questions" && waiting.state, "waiting");
    const metadata = { questions: [], answers: [{ yes: true }, { fill_in_text: "because" }] };
    const told = viewOf(asks, answered(3, "x", { metadata }));
    assert.deepEqual(told?.kind === "questions" && told.questions, [
      { header: "Ok", question: "Sure?", answer: "Yes" },
      { header: "", question: "Why?", answer: "because" },
    ]);
  });

  it("show a call the person denied, and nothing of one they do not know", () => {
    assert.deepEqual(recordedViews("asked.jsonl", "Sleep it"), [
      { kind: "denied", tool: "bash", subject: "sleep 20; echo woke" },
    ]);
    assert.deepEqual(viewOf(asked(2, "mcp_thing", { a: 1 })), { kind: "other" });
    assert.deepEqual(viewOf(asked(2, "bash", '{"command":"ec')), { kind: "other" });
    assert.deepEqual(viewOf(asked(2, "question", {})), { kind: "other" });
  });
});
