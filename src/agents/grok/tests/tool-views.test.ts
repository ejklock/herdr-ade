// Test design: each tool's view, from the calls of real sessions and from calls made here for what those did not hold.
//
// | what     | case                                                    | expected                                   |
// | command  | code 0, another, stopped, sent to the background        | what it printed and its code               |
// | edit     | new, over another, changed, no place told, failed       | the lines around it; what was asked        |
// | search   | found, a folder, a file, one that is not there, the web | how many; how long                         |
// | form     | answered, declined, waiting                             | the answer beside its question; none       |
// | plan     | approved, sent back, empty, waiting                     | its title and state                        |
// | agent    | done, in the background, failed, stopped                | the task and how it went                   |
// | denied   | refused, stopped while it asked                         | denied; what was asked                     |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ToolView } from "@herdr-ade/agent-port";
import { asked, callsOf, ended, over, recordedCalls, update, viewOf } from "./lines.ts";

const RUN = "run_terminal_command";
const text = (value: string) => ({ kind: "text", text: value });
const line = (op: string, value: string) => ({ op, text: text(value) });
const views = (file: string, said: string) => recordedCalls(file, said).map(({ view }) => view);
const counts = (view: ToolView | undefined) =>
  view?.kind === "edit" && [view.path, view.change, view.added, view.removed, view.omitted];

describe("what a command of Grok's shows", () => {
  it("is what it printed and its code, and an error for another than 0", () => {
    const [one, two] = recordedCalls("tools.jsonl", "Run two");
    assert.deepEqual(one?.view, {
      kind: "command",
      command: text("printf 'a\\nb\\n' > x.txt; cat x.txt"),
      output: [text("a"), text("b")],
      exitCode: 0,
    });
    assert.deepEqual(two?.view.kind === "command" && [two.view.exitCode, two.result?.isError], [3, true]);
    const [completed] = callsOf(asked(RUN, { command: "a" }), ended({ exit_code: 3 }));
    assert.equal(completed?.result?.isError, true);
  });

  it("has no code while it runs, once it was stopped and when it goes on in the background", () => {
    const run = asked(RUN, { command: "a" });
    for (const lines of [[], [over("cancelled")]])
      assert.deepEqual(viewOf(run, ...lines), { kind: "command", command: text("a"), output: [], exitCode: null });
    const [behind] = views("tools.jsonl", "Behind");
    assert.deepEqual(behind?.kind === "command" && [behind.output.length, behind.exitCode], [1, null]);
  });
});

describe("what a change of a file shows", () => {
  it("is a new file's text, and the lines around a change", () => {
    assert.deepEqual(views("tools.jsonl", "Write it").map(counts), [["/tmp/work/y.txt", "create", 3, 0, 0]]);
    const [edited] = views("tools.jsonl", "Change it");
    assert.deepEqual(counts(edited), ["/tmp/work/colors.txt", "update", 1, 1, 0]);
    assert.deepEqual(edited?.kind === "edit" && edited.hunks, [
      {
        oldStart: 1,
        newStart: 1,
        lines: [line("context", "red"), line("remove", "green"), line("add", "yellow"), line("context", "blue")],
      },
    ]);
  });

  it("is what was there before when a file was written over", () => {
    const details = [{ old_string: "a\n", new_string: "b\nc\n", old_line: 1, new_line: 1 }];
    const answer = { EditsApplied: { old_string: "a\n", new_string: "b\nc\n", edits: { details } } };
    const write = asked("write", { file_path: "/a", content: "b\nc\n" });
    assert.deepEqual(counts(viewOf(write, ended(answer))), ["/a", "update", 2, 1, 0]);
    assert.deepEqual(counts(viewOf(write)), ["/a", "create", 2, 0, 0]);
  });

  it("is what was asked when it failed and before it ended", () => {
    const [broken] = recordedCalls("tools.jsonl", "Break it");
    assert.deepEqual(counts(broken?.view), ["/tmp/work/colors.txt", "update", 1, 1, 0]);
    assert.equal(broken?.result?.isError, true);
    const edit = asked("search_replace", { file_path: "/a", old_string: "x", new_string: "y\nz" });
    assert.deepEqual(counts(viewOf(edit)), ["/a", "update", 2, 1, 0]);
  });
});

describe("what a look at files shows", () => {
  it("is what was looked for and how much was found", () => {
    assert.deepEqual(views("tools.jsonl", "Search it"), [
      { kind: "search", pattern: "yellow", detail: "1 match" },
      { kind: "read", path: "/tmp/work", detail: null },
      { kind: "read", path: "/tmp/work/colors.txt", detail: "3 lines" },
      { kind: "read", path: "/tmp/work/missing.txt", detail: null },
    ]);
    const search = asked("web_search", { query: "grok" });
    assert.deepEqual(viewOf(search), { kind: "search", pattern: "grok", detail: null });
  });

  it("has a folder's list, which only the tool's own answer tells", () => {
    const [, folder] = recordedCalls("tools.jsonl", "Search it");
    assert.match(JSON.stringify(folder?.result?.body), /colors\.txt/);
  });
});

describe("what a form shows", () => {
  const answers = (view: ToolView | undefined) =>
    view?.kind === "questions" && [view.state, view.questions.map(({ question, answer }) => [question, answer])];

  it("is each question with what the person chose", () => {
    const chosen = [
      ["Which color?", "Red"],
      ["Which sizes?", "Large"],
    ];
    assert.deepEqual(answers(views("stopped.jsonl", "Ask me")[0]), ["answered", chosen]);
  });

  it("has no answer when the person declined, and waits before they did either", () => {
    const none = [
      ["Which color?", null],
      ["Which sizes?", null],
    ];
    assert.deepEqual(answers(views("plan.jsonl", "Ask me")[0]), ["declined", none]);
    assert.deepEqual(answers(views("tools.jsonl", "Ask me")[0]), ["waiting", none]);
    assert.deepEqual(viewOf(asked("ask_user_question", {})), { kind: "other" });
  });
});

describe("what a plan shows", () => {
  it("is its title once it was approved, and what the person said of it", () => {
    const states = recordedCalls("plan.jsonl", "Leave plan").map(({ view }) => view);
    assert.deepEqual(states, [{ kind: "plan", title: "Plan", state: "rejected" }]);
    const leave = asked("exit_plan_mode", {});
    const approved = ended({ type: "ExitPlanMode", PlanReady: { plan_content: "# Rename it\n\n1. One" } });
    assert.deepEqual(viewOf(leave, approved), { kind: "plan", title: "Rename it", state: "approved" });
    assert.deepEqual(viewOf(leave, ended({ EmptyPlan: {} })), { kind: "plan", title: "Plan", state: "approved" });
    assert.deepEqual(viewOf(leave), { kind: "plan", title: "Plan", state: "waiting" });
  });
});

describe("what a sub-agent shows", () => {
  it("is its task, what it brought and what it took", () => {
    assert.deepEqual(views("tools.jsonl", "Help me"), [
      {
        kind: "agent",
        agentType: "general-purpose",
        task: "Count the lines",
        background: false,
        agentId: null,
        state: "done",
        toolUses: 0,
        durationMs: 130,
        summary: "Done: fake-tool-ok\n\n- a list",
      },
    ]);
  });

  it("runs in the background until it is told to have ended", () => {
    const stateOf = (...lines: string[]) => {
      const view = viewOf(asked("spawn_subagent", { prompt: "x", background: true }), ...lines);
      return view?.kind === "agent" && view.state;
    };
    const started = ended({ type: "Text", text: "started\nsubagent_id: a1" });
    const gone = (status: string, id = "a1") => update("subagent_finished", { subagent_id: id, status });
    assert.equal(stateOf(), "running");
    assert.equal(stateOf(started, over()), "running");
    assert.equal(stateOf(started, over(), gone("completed", "a2")), "running");
    assert.equal(stateOf(started, over(), gone("completed")), "done");
    assert.equal(stateOf(started, gone("failed")), "failed");
    assert.equal(stateOf(over("cancelled")), "failed");
    const [real] = views("background.jsonl", "Help later");
    assert.deepEqual(real?.kind === "agent" && [real.state, real.durationMs], ["done", 150]);
  });
});

describe("what a call that was not allowed shows", () => {
  it("is the tool and what it was for", () => {
    const [, denied] = views("refused.jsonl", "Run two");
    assert.deepEqual(denied, { kind: "denied", tool: RUN, subject: "ls /nope; exit 3" });
  });

  it("is what was asked when the person stopped the turn instead", () => {
    const stopped = ended(null, "User cancelled", { status: "failed", _meta: { toolNotRun: "cancelled" } });
    const [call] = callsOf(asked(RUN, { command: "a" }), stopped, over("cancelled"));
    assert.deepEqual([call?.view.kind, call?.result?.isError], ["command", true]);
  });
});
