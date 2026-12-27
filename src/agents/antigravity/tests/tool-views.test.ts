// Test design: each tool's view, from the calls of real conversations and from calls made here for what those did not hold.
//
// | what     | case                                                             | expected                             |
// | command  | code 0, another, silent, running, stopped, long, in the background | what it printed and its code       |
// | edit     | new, written over, added to, one change, several, failed         | the lines asked for                  |
// | read     | whole, not there                                                 | how many lines; the reason           |
// | search   | the web                                                          | what was looked for                  |
// | form     | answered, in several lines, one skipped, all skipped, waiting    | the answer beside its question; none |
// | agent    | started, ended, failed                                           | the task and what it said last       |
// | other    | a tool with no view, inputs of another shape                     | other                                |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ToolView } from "@herdr-ade/agent-port";
import { answered, asked, callsOf, person, recordedCalls, system, viewOf } from "./lines.ts";

const text = (value: string) => ({ kind: "text", text: value });
const line = (op: string, value: string) => ({ op, text: text(value) });
const views = (file: string, said: string) => recordedCalls(file, said).map(({ view }) => view);
const counts = (view: ToolView | undefined) =>
  view?.kind === "edit" && [view.path, view.change, view.added, view.removed, view.omitted];
const command = (view: ToolView | undefined) => view?.kind === "command" && [view.output, view.exitCode];

describe("what a command of Antigravity's shows", () => {
  it("is what it printed and its code, and an error for another than 0", () => {
    const [one, two] = recordedCalls("tools.jsonl", "Run two");
    assert.deepEqual(one?.view, {
      kind: "command",
      command: text("printf 'a\\nb\\n' > x.txt; cat x.txt"),
      output: [text("a"), text("b")],
      exitCode: 0,
    });
    assert.equal(one?.result?.isError, false);
    assert.deepEqual(two?.view.kind === "command" && [two.view.exitCode, two.result?.isError], [3, true]);
    assert.deepEqual(views("two-at-once.jsonl", "Quiet one").map(command), [[[], 0]]);
  });

  it("has no code while it runs and once it was stopped", () => {
    assert.deepEqual(views("two-at-once.jsonl", "Then crawl").map(command), [[[], null]]);
    assert.deepEqual(views("tools.jsonl", "Wait here").map(command), [[[], null]]);
  });

  it("is the start and the end of a long output, without the words around it", () => {
    const [long] = views("background.jsonl", "Long one");
    const output = long?.kind === "command" ? long.output : [];
    assert.deepEqual([output[0], output.at(-1)], [text("1"), text("4000")]);
    assert.ok(output.some((part) => part.kind === "text" && part.text.startsWith("<truncated ")));
  });

  it("is what it came to once it ended in the background", () => {
    assert.deepEqual(views("background.jsonl", "Behind").map(command), [[[text("late")], 0]]);
    assert.deepEqual(views("two-at-once.jsonl", "Two behind").map(command), [[[], 7]]);
    const [daemon] = views("usage.jsonl", "Is daemon").map(command);
    assert.deepEqual(daemon, [[text("Tool is running as a background task")], null]);
  });
});

describe("what a change of a file shows", () => {
  it("is the text of a file written, which was there before when it was written over or added to", () => {
    assert.deepEqual(views("tools.jsonl", "Write it").map(counts), [["/tmp/work/y.txt", "create", 3, 0, 0]]);
    assert.deepEqual(views("usage.jsonl", "Over it").map(counts), [["/tmp/work/a.txt", "update", 1, 0, 0]]);
    assert.deepEqual(views("two-at-once.jsonl", "Add to it").map(counts), [["/tmp/work/a.txt", "update", 1, 0, 0]]);
  });

  it("is what was asked to be replaced, in each place", () => {
    const [one] = views("tools.jsonl", "Change it");
    assert.deepEqual(counts(one), ["/tmp/work/colors.txt", "update", 1, 1, 0]);
    const [many] = views("usage.jsonl", "Many edits");
    assert.deepEqual(many?.kind === "edit" && many.hunks.map(({ lines }) => lines), [
      [line("remove", "red"), line("add", "pink")],
      [line("remove", "blue"), line("add", "navy"), line("add", "teal")],
    ]);
  });

  it("has the reason beside it when it failed", () => {
    const [failed] = recordedCalls("tools.jsonl", "Break it");
    assert.equal(failed?.result?.isError, true);
    assert.deepEqual(failed?.result?.body, [
      text(
        "target content not found in the file; the Target must exactly match existing file text, including whitespace",
      ),
    ]);
  });
});

describe("what a read and a search show", () => {
  it("is how many lines were read, and why none were", () => {
    const [there, missing] = recordedCalls("tools.jsonl", "Read it");
    assert.deepEqual(there?.view, { kind: "read", path: "/tmp/work/colors.txt", detail: "3 lines" });
    assert.deepEqual(missing?.view, { kind: "read", path: "/tmp/work/missing.txt", detail: null });
    assert.deepEqual(missing?.result?.body, [text("file does not exist")]);
  });

  it("is what was looked for in the web", () => {
    assert.deepEqual(views("usage.jsonl", "Look up"), [{ kind: "search", pattern: "herdr", detail: null }]);
  });
});

describe("what a form of Antigravity's shows", () => {
  const form: [string, unknown] = ["ask_question", { questions: [{ question: "One?" }, { question: "Two?" }] }];
  const answersOf = (says: string) => {
    const view = viewOf(person(0, "a"), asked(1, form), answered(2, says));
    return view?.kind === "questions" && [view.state, view.questions.map(({ answer }) => answer)];
  };

  it("is the answer beside its question", () => {
    assert.deepEqual(views("background.jsonl", "Ask me"), [
      { kind: "questions", questions: [{ header: "", question: "Which color?", answer: "Red" }], state: "answered" },
    ]);
    assert.deepEqual(answersOf("A1: one\nmore\nA2: two"), ["answered", ["one\nmore", "two"]]);
    assert.deepEqual(answersOf("A1: User Skipped\nA2: two"), ["answered", [null, "two"]]);
  });

  it("was declined when every question was skipped, and waits until it is answered", () => {
    const [skipped] = views("refused.jsonl", "Pick some");
    assert.equal(skipped?.kind === "questions" && skipped.state, "declined");
    const waiting = viewOf(person(0, "a"), asked(1, form));
    assert.equal(waiting?.kind === "questions" && waiting.state, "waiting");
    assert.deepEqual(viewOf(person(0, "a"), asked(1, ["ask_question", { questions: [] }])), { kind: "other" });
  });
});

describe("what a sub-agent of Antigravity's shows", () => {
  it("is its task, and what it said last once it has nothing more to do", () => {
    const [one, two] = views("two-at-once.jsonl", "Two helpers");
    assert.deepEqual(one, {
      kind: "agent",
      agentType: "One",
      task: "Count one",
      background: true,
      agentId: null,
      state: "done",
      toolUses: null,
      durationMs: null,
      summary: "Done: fake-tool-ok\n\n- a list",
    });
    assert.equal(two?.kind === "agent" && two.task, "Count two");
  });

  it("runs until then, and failed when it could not be started", () => {
    const start = asked(1, ["invoke_subagent", { TypeName: "self", Prompt: "p" }]);
    const id = "b786889e-6104-4a9d-b203-482d7eea51d2";
    const started = answered(2, `Created the following subagent:\n{\n  "conversationId":  "${id}"\n}`);
    const other = system(
      3,
      `Subagent ${id.replace("b", "c")} has gone idle. This was the subagent's most recent response: x`,
    );
    const stateOf = (...lines: string[]) => {
      const view = viewOf(person(0, "a"), start, ...lines);
      return view?.kind === "agent" && [view.agentType, view.state];
    };
    assert.deepEqual([stateOf(), stateOf(started), stateOf(started, other)], Array(3).fill(["self", "running"]));
    assert.deepEqual(stateOf(answered(2, "no", { status: "ERROR" })), ["self", "failed"]);
  });
});

describe("a call with no view of its own", () => {
  it("is other, with the text the model was given", () => {
    const [steps] = recordedCalls("usage.jsonl", "Good list");
    assert.deepEqual(
      [steps?.name, steps?.view, steps?.result?.body],
      ["update_steps", { kind: "other" }, [text("OK")]],
    );
  });

  it("is what a tool's input of another shape gives", () => {
    const names = [
      "run_command",
      "read_file",
      "write_file",
      "edit_file",
      "search_web",
      "ask_question",
      "invoke_subagent",
    ];
    for (const name of names)
      for (const input of [undefined, 42, {}, { Edits: "x", Path: 1, questions: "y" }])
        assert.deepEqual(callsOf(person(0, "a"), asked(1, [name, input]))[0]?.view, { kind: "other" }, name);
  });
});
