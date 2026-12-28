// Test design: the views of the recorded calls, then the cases the recorded ones do not hold.
//
// | tool          | case                                                  | expected                                  |
// | terminal      | works, fails, runs, in the background, stopped        | the lines and the code, none while it runs |
// | write_file    | a file                                                | its content                               |
// | patch         | told, before it is told, of a missing file            | the hunks, numbered once told             |
// | clarify       | waiting, chosen, several, cancelled                   | the state and the answers                 |
// | delegate_task | one, several, one that waits for them, refused        | the task and the state                    |
// | any           | denied, by another tool, unknown, of another shape    | denied; that tool's; other                |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ToolView } from "@herdr-ade/agent-port";
import { answered, asked, recordedCalls, recordedViews, viewOf } from "./lines.ts";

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

describe("the views of Hermes' tools", () => {
  it("show a command, or a script, with what it printed and how it ended", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Run two").map(ranOf), [
      [["echo first"], ["first"], 0],
      [["echo second; exit 3"], ["second"], 3],
    ]);
    assert.deepEqual(recordedViews("tools.jsonl", "Code it").map(ranOf), [[["print(6*7)"], ["42"], 0]]);
    assert.deepEqual(ranOf(viewOf(asked(2, "terminal", { command: "x" }))), [["x"], [], null]);
  });

  it("show a command in the background with no code, and one that was stopped with its own", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Job it").map(ranOf), [
      [["sleep 1; echo job-done"], ["Background process started"], null],
    ]);
    assert.deepEqual(recordedViews("tools.jsonl", "Look then").map(ranOf), [[["sleep 6; echo looked"], [], null]]);
    assert.equal(ranOf(recordedViews("tools.jsonl", "Sleep it")[0])?.[2], 130);
  });

  it("show what a write and an edit changed, with the lines' numbers once Hermes tells them", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Write it").map(changeOf), [
      ["/tmp/work/new.txt", "create", [[null, "add one", "add two"]]],
    ]);
    assert.deepEqual(changeOf(recordedViews("tools.jsonl", "Change it")[1]), [
      "/tmp/work/colors.txt",
      "update",
      [[1, "context red", "remove green", "add yellow", "context blue"]],
    ]);
    const patch = asked(2, "patch", { path: "f", old_string: "a", new_string: "" });
    assert.deepEqual(changeOf(viewOf(patch)), ["f", "update", [[null, "remove a"]]]);
    const [failed] = recordedCalls("tools.jsonl", "Bad edit");
    assert.deepEqual(changeOf(failed?.view), ["/tmp/work/none.txt", "update", [[null, "remove green", "add yellow"]]]);
    assert.equal(failed?.result?.isError, true);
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
    ]);
    assert.deepEqual(recordedViews("tools.jsonl", "Web it"), [
      { kind: "search", pattern: "herdr", detail: null },
      { kind: "read", path: "https://example.com", detail: null },
    ]);
    const [searched] = recordedCalls("tools.jsonl", "Search it");
    assert.deepEqual(textsOf(searched?.result?.body ?? []), ["./colors.txt:1: red"]);
  });

  it("show sub-agents by what they were asked", () => {
    const [view] = recordedViews("tools.jsonl", "Send helper");
    assert.deepEqual(view, {
      kind: "agent",
      agentType: "agent",
      task: "Hello three",
      background: true,
      agentId: null,
      state: "done",
      toolUses: null,
      durationMs: null,
      summary: "Hi three.",
    });
    const send = asked(2, "delegate_task", { tasks: [{ goal: "One\nand more" }, { goal: "Two" }] });
    const shown = (...lines: Parameters<typeof viewOf>) => {
      const agent = viewOf(send, ...lines);
      return agent?.kind === "agent" ? [agent.agentType, agent.task, agent.state, agent.background] : agent?.kind;
    };
    assert.deepEqual(shown(), ["2 agents", "One", "running", false]);
    assert.deepEqual(shown(answered(3, { results: [] })), ["2 agents", "One", "done", false]);
    assert.deepEqual(shown(answered(3, { error: "no" })), ["2 agents", "One", "failed", false]);
  });

  it("show the questions with the person's answers", () => {
    const [chosen, cancelled] = recordedViews("asked.jsonl", "Ask me");
    const question = { header: "", question: "Which color?" };
    assert.deepEqual(chosen, { kind: "questions", questions: [{ ...question, answer: "Blue" }], state: "answered" });
    assert.deepEqual(cancelled, { kind: "questions", questions: [{ ...question, answer: null }], state: "declined" });
    const asks = asked(2, "clarify", { questions: [{ question: "Which color?" }] });
    const waiting = viewOf(asks);
    assert.equal(waiting?.kind === "questions" && waiting.state, "waiting");
    const several = viewOf(
      asks,
      answered(3, { responses: [{ user_response: ["Red", "Blue"] }], outcome: "submitted" }),
    );
    assert.equal(several?.kind === "questions" && several.questions[0]?.answer, "Red, Blue");
  });

  it("show a call the person denied, one asked for through another tool, and nothing of one they do not know", () => {
    assert.deepEqual(recordedViews("asked.jsonl", "Deny it"), [
      { kind: "denied", tool: "terminal", subject: "rm -rf /tmp/work/sub" },
    ]);
    const inner = { name: "web_search", arguments: { query: "a" } };
    assert.deepEqual(viewOf(asked(2, "tool_call", { calls: [inner] })), { kind: "search", pattern: "a", detail: null });
    assert.deepEqual(viewOf(asked(2, "tool_call", { calls: [inner, inner] })), { kind: "other" });
    assert.deepEqual(viewOf(asked(2, "mcp_thing", { a: 1 })), { kind: "other" });
    assert.deepEqual(viewOf(asked(2, "terminal", '{"command":"ec')), { kind: "other" });
    assert.deepEqual(viewOf(asked(2, "clarify", {})), { kind: "other" });
  });
});
