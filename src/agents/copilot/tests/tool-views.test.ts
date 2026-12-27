// Test design: each tool's view, from the calls of real sessions and from calls made here for what those did not hold.
//
// | what     | case                                                   | expected                                        |
// | command  | code 0, another, by hand and failed, in the background | what it printed and its code, without the note   |
// | edit     | new, changed, several files, failed, not ended yet     | the diff Copilot shows; what was asked           |
// | search   | files, lines, nothing found                            | how many                                        |
// | form     | answered, dismissed, waiting, one field, several       | the answer beside its question; none             |
// | plan     | accepted, not accepted, waiting                        | its title and state                             |
// | agent    | done, failed, in the background, stopped               | the task and how it went                        |
// | denied   | by the person, by a rule, allowed in the end           | denied; what it did                             |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ToolView } from "@herdr-ade/agent-port";
import { STOPPED, answered, asked, callsOf, ended, event, permission, recordedViews, viewOf } from "./lines.ts";

const text = (value: string) => ({ kind: "text", text: value });
const line = (op: string, value: string) => ({ op, text: text(value) });
const COLORS = [line("context", "red"), line("remove", "green"), line("add", "yellow"), line("context", "blue")];
const counts = (view: ToolView | undefined) =>
  view?.kind === "edit" && [view.path, view.change, view.added, view.removed, view.omitted];

describe("what a command of Copilot's shows", () => {
  it("is what it printed and its code, without the note Copilot adds for the model", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Run two"), [
      {
        kind: "command",
        command: text("printf 'a\\nb\\n' > x.txt; cat x.txt"),
        output: [text("a"), text("b")],
        exitCode: 0,
      },
      {
        kind: "command",
        command: text("ls /nope; exit 3"),
        output: [text("ls: cannot access '/nope': No such file or directory")],
        exitCode: 3,
      },
    ]);
  });

  it("is an error when the code is not 0, which Copilot tells the model as a success", () => {
    const [call] = callsOf(asked("bash", { command: "a" }), ended({ shellExecution: { exitCode: 3 } }));
    assert.equal(call?.result?.isError, true);
  });

  it("is the same for one the person ran", () => {
    const [, one, two] = recordedViews("by-hand.jsonl", "Run the shell");
    assert.deepEqual(one, { kind: "command", command: text("echo by-hand"), output: [text("by-hand")], exitCode: 0 });
    assert.deepEqual(two?.kind === "command" && [two.output, two.exitCode], [[text("bad")], 4]);
  });

  it("has no code while it runs, and keeps what else Copilot tells of one that goes on in the background", () => {
    const run = asked("bash", { command: "a" });
    assert.deepEqual(viewOf(run), { kind: "command", command: text("a"), output: [], exitCode: null });
    const going = viewOf(run, ended({ result: { content: "<shellId: 1 is still running>" } }));
    assert.deepEqual(going?.kind === "command" && [going.output.length, going.exitCode], [1, null]);
  });
});

describe("what a change of files shows", () => {
  it("is a new file's text, and the lines around a change", () => {
    const [made] = recordedViews("tools.jsonl", "Write it");
    assert.deepEqual(counts(made), ["/tmp/work/y.txt", "create", 3, 0, 0]);
    const [edited] = recordedViews("tools.jsonl", "Change it");
    assert.deepEqual(counts(edited), ["/tmp/work/colors.txt", "update", 1, 1, 0]);
    assert.deepEqual(edited?.kind === "edit" && edited.hunks[0]?.lines.slice(0, 4), COLORS);
  });

  it("is each file of a patch, changed, made and deleted, as a call of its own", () => {
    assert.deepEqual(recordedViews("patches.jsonl", "Many it").map(counts), [
      ["/tmp/work/colors.txt", "update", 1, 1, 0],
      ["/tmp/work/z.txt", "create", 2, 0, 0],
      ["/tmp/work/a.txt", "update", 0, 1, 0],
    ]);
  });

  it("is what was asked while it has not ended, when it failed, and when its diff was left out", () => {
    const edit = asked("edit", { path: "/a", old_str: "x", new_str: "y\nz" });
    const fileEdits = [{ path: "/a", kind: "edit" }];
    const elided = { elided: { line: 0, start: 1, end: 2, bytes: 1 } };
    for (const end of [
      [],
      [ended({ success: false, error: { message: "no such text" } })],
      [ended({ fileEdits, result: { content: "ok", detailedContent: elided } })],
    ])
      assert.deepEqual(counts(viewOf(edit, ...end)), ["/a", "update", 2, 1, 0]);
    assert.deepEqual(counts(viewOf(asked("create", { path: "/a", file_text: "x\n" }))), ["/a", "create", 1, 0, 0]);
  });

  it("is why a patch did not apply", () => {
    const patch = asked("apply_patch", "*** Begin Patch");
    const [call] = callsOf(patch, ended({ success: false, error: { message: "Failed to apply patch" } }));
    assert.deepEqual(
      [call?.view, call?.result?.body, call?.result?.isError, call?.input],
      [{ kind: "other" }, [text("Failed to apply patch")], true, { input: "*** Begin Patch" }],
    );
  });
});

describe("what a look at files shows", () => {
  it("is what was looked for and how much was found", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Search it"), [
      { kind: "search", pattern: "yellow", detail: "1 file" },
      { kind: "search", pattern: "*.txt", detail: "4 files" },
      { kind: "read", path: "/tmp/work", detail: "4 lines" },
      { kind: "read", path: "/tmp/work/colors.txt", detail: "3 lines" },
      { kind: "read", path: "/tmp/work/missing.txt", detail: null },
    ]);
  });

  it("counts the lines when lines were asked for, and nothing when nothing was found", () => {
    const search = (input: object, content: string) =>
      viewOf(asked("rg", { pattern: "x", ...input }), ended({ result: { content } }));
    assert.deepEqual(search({ output_mode: "content" }, "a:1\na:2"), {
      kind: "search",
      pattern: "x",
      detail: "2 lines",
    });
    assert.deepEqual(search({}, "No matches found."), { kind: "search", pattern: "x", detail: "0 files" });
    assert.deepEqual(viewOf(asked("rg", { pattern: "x" })), { kind: "search", pattern: "x", detail: null });
  });
});

describe("what a form shows", () => {
  it("is the question with what the person chose", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Ask me"), [
      {
        kind: "questions",
        questions: [{ header: "Color", question: "Which color?", answer: "Red" }],
        state: "answered",
      },
    ]);
  });

  it("is each field of one with several, below what the agent said", () => {
    const [form] = recordedViews("patches.jsonl", "Ask two");
    assert.deepEqual(form?.kind === "questions" && form.questions, [
      { header: "Color", question: "Tell me more\nThe one you like", answer: "Red" },
      { header: "Name", question: "Name", answer: "jo" },
      { header: "Many", question: "Many", answer: "a" },
      { header: "Fine?", question: "Fine?", answer: "Yes" },
    ]);
  });

  it("has no answer when the person dismissed it, and waits before they did either", () => {
    const [form] = recordedViews("denied.jsonl", "Ask two");
    assert.deepEqual(form?.kind === "questions" && [form.state, form.questions.map(({ answer }) => answer)], [
      "declined",
      [null, null, null, null],
    ]);
    const ask = asked("ask_user", { message: "Which?", requestedSchema: { properties: { a: { title: "A" } } } });
    const waiting = viewOf(ask);
    assert.equal(waiting?.kind === "questions" && waiting.state, "waiting");
    assert.deepEqual(viewOf(asked("ask_user", { message: "Which?" })), { kind: "other" });
  });
});

describe("what a plan shows", () => {
  const plan = asked("exit_plan_mode", { summary: "## Do it\n- a" });

  it("is its first words and what the person said of it", () => {
    assert.deepEqual(recordedViews("rewound.jsonl", "Leave plan"), [
      { kind: "plan", title: "- Do one thing", state: "approved" },
    ]);
    assert.deepEqual(viewOf(plan), { kind: "plan", title: "Do it", state: "waiting" });
    assert.deepEqual(viewOf(plan, answered({ approved: false }), ended({})), {
      kind: "plan",
      title: "Do it",
      state: "rejected",
    });
  });
});

describe("what a sub-agent shows", () => {
  const started = event("subagent.started", { toolCallId: "c1", executionMode: "background" }, { agentId: "a1" });
  const over = (type: string, data: object = {}) =>
    event(`subagent.${type}`, { toolCallId: "c1", ...data }, { agentId: "a1" });
  const task = asked("task", { agent_type: "explore", prompt: "Count", description: "x" });
  const stateOf = (...lines: string[]) => {
    const view = viewOf(task, ...lines);
    return view?.kind === "agent" && [view.state, view.background];
  };

  it("is its task, what it brought and what it took", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Help me"), [
      {
        kind: "agent",
        agentType: "explore",
        task: "Count the lines",
        background: false,
        agentId: null,
        state: "done",
        toolUses: 0,
        durationMs: 160,
        summary: "Done: fake-tool-ok\n\n- a list",
      },
    ]);
  });

  it("runs until it is told to have ended, also when its call was answered at once", () => {
    const answer = ended({ result: { content: "started" } });
    assert.deepEqual(stateOf(), ["running", false]);
    assert.deepEqual(stateOf(answer), ["done", false]);
    assert.deepEqual(stateOf(started, answer), ["running", true]);
    assert.deepEqual(stateOf(started, answer, over("completed")), ["done", true]);
    assert.deepEqual(stateOf(started, over("failed")), ["failed", true]);
    assert.deepEqual(stateOf(over("completed", { cancelled: true })), ["failed", false]);
    assert.deepEqual(stateOf(STOPPED), ["failed", false]);
  });
});

describe("what a call that was not allowed shows", () => {
  it("is the tool and what it was for", () => {
    const run = asked("bash", { command: "rm x" });
    const denied = { kind: "denied", tool: "bash", subject: "rm x" };
    assert.deepEqual(viewOf(run, permission("cancelled"), STOPPED), denied);
    assert.deepEqual(viewOf(run, permission("denied-by-rules"), ended({ success: false })), denied);
    assert.deepEqual(recordedViews("denied.jsonl", "Many it"), [{ kind: "denied", tool: "apply_patch", subject: "" }]);
  });

  it("is what it did when it was allowed in the end", () => {
    const run = asked("bash", { command: "a" });
    assert.equal(viewOf(run, permission("approved-for-session"), ended({}))?.kind, "command");
    assert.equal(viewOf(run, permission("cancelled"), ended({}))?.kind, "command");
  });
});
