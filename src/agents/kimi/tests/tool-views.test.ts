// Test design: the view of each tool from a recorded call, then the shapes the recorded ones do not hold.
//
// | tool      | case                                                       | expected                                     |
// | Bash      | ended, failed, stopped, in the background, in the helper's place for a long text | output and code; none known |
// | Read      | a file, a part of one with Kimi's words after it, none     | the lines read; no count                     |
// | Grep      | matches, files, none, more than shown, lines around, counts | what was found; no count                    |
// | Glob      | files, none                                                | what was found                               |
// | Write     | a new file, text put after a file's                        | every line added                             |
// | Edit      | asked, failed                                              | the replacement                              |
// | questions | waiting, answered, one of two answered, dismissed          | the state and the answers                    |
// | a plan    | waiting, approved, sent back                               | the state and the title                      |
// | Agent     | waited for, in the background, failed, cancelled, stopped  | the state, the time and the words            |
// | refused   | a command, an edit, a tool with no subject                 | denied                                       |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ToolView } from "@herdr-ade/agent-port";
import { asked, ended, line, over, permitted, person, recordedCalls, requested, viewOf } from "./lines.ts";

const views = (file: string, text: string) => recordedCalls(file, text).map(({ view }) => view);
const text = (value: string) => ({ kind: "text", text: value }) as const;
const one = (name: string, args: object, ...after: string[]) => viewOf(person("one"), asked(name, args), ...after);
const detailOf = (view: ToolView | undefined) =>
  view?.kind === "search" || view?.kind === "read" ? view.detail : assert.fail(JSON.stringify(view));

describe("a command of Kimi Code", () => {
  it("is what it printed and the code it ended with, without Kimi's words", () => {
    assert.deepEqual(views("tools.jsonl", "Run two"), [
      { kind: "command", command: text("echo first"), output: [text("first")], exitCode: 0 },
      { kind: "command", command: text("echo second; exit 3"), output: [text("second")], exitCode: 3 },
    ]);
    assert.deepEqual(views("asked.jsonl", "Run touch")[0], {
      kind: "command",
      command: text("touch made.txt"),
      output: [],
      exitCode: 0,
    });
  });

  it("has no code while it runs, when it was stopped or timed out, and in the background", () => {
    const command = { kind: "command", command: text("a") } as const;
    assert.deepEqual(one("Bash", { command: "a" }), { ...command, output: [], exitCode: null });
    assert.deepEqual(one("Bash", { command: "a" }, over("cancelled")), { ...command, output: [], exitCode: null });
    const killed = ended("x\nCommand killed by timeout (60s)", { isError: true });
    assert.deepEqual(one("Bash", { command: "a" }, killed), {
      ...command,
      output: [text("x"), text("Command killed by timeout (60s)")],
      exitCode: null,
    });
    const left = one("Bash", { command: "a", run_in_background: true }, ended("task_id: bash-1\nstatus: running"));
    assert.equal(left?.kind === "command" && left.exitCode, null);
  });

  it("keeps a line that only looks like Kimi's words", () => {
    const printed = "Command failed with exit code: 3.";
    const view = one("Bash", { command: "a" }, ended(printed));
    assert.deepEqual(view, { kind: "command", command: text("a"), output: [text(printed)], exitCode: 0 });
  });

  it("has the part the helper left out in its place", () => {
    const elided = { line: 0, start: 5, end: 99_000, bytes: 98_995 };
    const view = one("Bash", { command: "a" }, ended({ elided }));
    assert.deepEqual(view, {
      kind: "command",
      command: text("a"),
      output: [{ kind: "elided", ...elided }],
      exitCode: 0,
    });
  });
});

describe("a read or a search of Kimi Code", () => {
  it("is of a real session", () => {
    assert.deepEqual(views("tools.jsonl", "Read it"), [{ kind: "read", path: "colors.txt", detail: "3 lines" }]);
    assert.deepEqual(views("tools.jsonl", "Find it"), [
      { kind: "search", pattern: "red", detail: "1 match" },
      { kind: "search", pattern: "*.txt", detail: "2 files" },
      { kind: "read", path: "none.txt", detail: null },
    ]);
  });

  it("counts the numbered lines of a file alone", () => {
    assert.equal(detailOf(one("Read", { path: "a" }, ended("  9\tx\n 10\ty\n\nRead 2 of 40 lines."))), "2 lines");
    assert.equal(detailOf(one("Read", { path: "a" }, ended([{ type: "text", text: "1\tx" }]))), "1 line");
    assert.equal(detailOf(one("Read", { path: "a" })), null);
  });

  it("counts what a search found, when its result tells it", () => {
    const grep = (args: object, output: string) => detailOf(one("Grep", { pattern: "a", ...args }, ended(output)));
    assert.equal(grep({}, "a.ts\nb.ts"), "2 files");
    assert.equal(grep({}, "No matches found"), "0 files");
    assert.equal(grep({ output_mode: "content" }, "a.ts:1:a\na.ts:2:a\n\nResults truncated to 2 lines"), "2 matches");
    assert.equal(grep({ output_mode: "content" }, "a.ts:1:a\nResults truncated to 1 lines"), "1 match");
    assert.equal(grep({ output_mode: "content", "-C": 1 }, "a.ts:1:a\na.ts-2-b"), null);
    assert.equal(grep({ output_mode: "count_matches" }, "a.ts:9"), null);
    assert.equal(detailOf(one("Glob", { pattern: "*" }, ended("No matches found"))), "0 files");
    assert.equal(detailOf(one("Glob", { pattern: "*" }, ended("x", { isError: true }))), null);
  });

  it("is of the web too", () => {
    assert.deepEqual(one("WebSearch", { query: "a" }), { kind: "search", pattern: "a", detail: null });
    assert.deepEqual(one("FetchURL", { url: "http://a" }), { kind: "read", path: "http://a", detail: null });
  });
});

describe("a change of a file by Kimi Code", () => {
  it("is of a real session", () => {
    const [written] = views("tools.jsonl", "Write it");
    assert.deepEqual(written?.kind === "edit" && [written.path, written.change, written.added], [
      "new.txt",
      "create",
      2,
    ]);
    const [changed] = views("tools.jsonl", "Change it");
    assert.deepEqual(changed?.kind === "edit" && [changed.change, changed.hunks], [
      "update",
      [
        {
          oldStart: null,
          newStart: null,
          lines: [
            { op: "remove", text: text("green") },
            { op: "add", text: text("yellow") },
          ],
        },
      ],
    ]);
  });

  it("adds to a file that is there", () => {
    const view = one("Write", { path: "a", content: "x\ny\n", mode: "append" }, ended("Appended"));
    assert.deepEqual(view?.kind === "edit" && [view.change, view.added, view.removed], ["update", 2, 0]);
  });
});

describe("what Kimi Code asked the person", () => {
  const questions = [
    { question: "Which?", header: "H", options: [] },
    { question: "Why?", header: "", options: [] },
  ];

  it("is waiting, answered or dismissed in a real session", () => {
    const states = [...views("tools.jsonl", "Ask it"), ...views("asked.jsonl", "Ask it")].map((view) =>
      view.kind === "questions" ? [view.state, view.questions[0]?.answer] : [],
    );
    assert.deepEqual(states, [
      ["waiting", null],
      ["answered", "SQLite"],
      ["declined", null],
    ]);
  });

  it("has an answer for each question that got one", () => {
    const view = one("AskUserQuestion", { questions }, ended('{"answers":{"Which?":"A, B"}}'));
    assert.deepEqual(view?.kind === "questions" && view.questions.map(({ answer }) => answer), ["A, B", null]);
    for (const output of ["not json", "[]", '{"answers":[]}']) {
      const none = one("AskUserQuestion", { questions }, ended(output));
      assert.equal(none?.kind === "questions" && none.state, "declined", output);
    }
    assert.deepEqual(one("AskUserQuestion", { questions: [] }), { kind: "other" });
  });

  it("is a plan, waiting until it is approved or sent back", () => {
    const display = { kind: "plan_review", plan: "# Paint it\n\nOne." };
    const waiting = [person("one"), requested("ExitPlanMode", display)];
    const plan = (state: string) => ({ kind: "plan", title: "Paint it", state });
    assert.deepEqual(viewOf(...waiting), plan("waiting"));
    const call = asked("ExitPlanMode", {}, "c1", display);
    assert.deepEqual(viewOf(...waiting, permitted("approved"), call, ended("Exited")), plan("approved"));
    assert.deepEqual(viewOf(...waiting, permitted("rejected"), call, ended("No", { isError: true })), plan("rejected"));
    assert.deepEqual(views("plan.jsonl", "Plan it")[1], { kind: "plan", title: "Paint the town", state: "approved" });
  });
});

describe("a call the person is asked to allow", () => {
  it("shows what it would do while it waits", () => {
    const shown = (name: string, display: object) => viewOf(person("one"), requested(name, display));
    const command = shown("Bash", { kind: "command", command: "rm x", cwd: "/w" });
    assert.deepEqual(command, { kind: "command", command: text("rm x"), output: [], exitCode: null });
    const change = { path: "/w/a", before: "x", after: "y" };
    for (const display of [
      { kind: "file_io", operation: "edit", ...change },
      { kind: "diff", ...change },
    ]) {
      const edit = shown("Edit", display);
      assert.deepEqual(edit?.kind === "edit" && [edit.path, edit.added, edit.removed], ["/w/a", 1, 1]);
    }
    assert.deepEqual(shown("Other", { kind: "generic", summary: "x" }), { kind: "other" });
  });

  it("is denied when they do not", () => {
    const denied = { kind: "denied", tool: "Bash", subject: "touch made.txt" };
    assert.deepEqual(views("asked.jsonl", "Run touch").slice(1), [denied, denied]);
    const refused = (name: string, args: object, decision: string) =>
      viewOf(person("one"), requested(name, {}), permitted(decision), asked(name, args));
    assert.deepEqual(refused("Edit", { path: "a" }, "cancelled"), { kind: "denied", tool: "Edit", subject: "a" });
    assert.deepEqual(refused("CronCreate", {}, "rejected"), { kind: "denied", tool: "CronCreate", subject: "" });
  });
});

describe("a sub-agent of Kimi Code", () => {
  const agent = { kind: "agent", agentType: "coder", agentId: null, toolUses: null };
  const started = line("subagent.spawned", { subagentId: "agent-0", parentToolCallId: "c1" });
  const stateOf = (...after: string[]) => {
    const view = one("Agent", { prompt: "p", run_in_background: true }, started, ...after);
    return view?.kind === "agent" && view.state;
  };

  it("is of a real session, waited for and in the background", () => {
    assert.deepEqual(views("tools.jsonl", "Send helper"), [
      { ...agent, task: "say hello", background: false, state: "done", durationMs: 316, summary: "Hi three." },
    ]);
    assert.deepEqual(views("asked.jsonl", "Back helper"), [
      { ...agent, task: "say hello later", background: true, state: "done", durationMs: null, summary: "Hi three." },
    ]);
  });

  it("goes on in the background after its call and the turn, until a line tells how it went", () => {
    const left = [ended("status: running"), over()];
    assert.equal(stateOf(), "running");
    assert.equal(stateOf(...left), "running");
    const how = (kind: string) => line(`subagent.${kind}`, { subagentId: "agent-0" });
    assert.equal(stateOf(...left, how("completed")), "done");
    assert.equal(stateOf(...left, how("failed")), "failed");
    assert.equal(stateOf(...left, how("cancelled")), "failed");
    assert.equal(stateOf(...left, line("subagent.completed", { subagentId: "agent-1" })), "running");
  });

  it("failed when the turn was stopped before it", () => assert.equal(stateOf(over("cancelled")), "failed"));
});
