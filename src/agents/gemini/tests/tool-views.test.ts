// Test design: each tool's view, from the calls of a real conversation and from calls made here for what it did not hold.
//
// | what     | case                                                  | expected                                         |
// | command  | code 0, another, no output, a signal, running         | what it printed and its code, without the notes  |
// | edit     | a new file, one that was there, a change              | the lines around it when Gemini showed them      |
// | question | answered, waiting, let go                             | the answer beside its question; none             |
// | agent    | running, done, failed                                 | the task and what it brought                     |
// | denied   | the person said no; the person stopped the turn       | denied; the call as it is                        |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ToolView, TurnItem } from "@herdr-ade/agent-port";
import { calling, drawnOf, itemsOf, recorded } from "./lines.ts";

const viewsIn = (items: readonly TurnItem[]): ToolView[] =>
  items.flatMap((item) => (item.kind === "tool-call" ? [item.view] : []));

/** The views of a recorded turn, by what the person said. */
const recordedViews = (file: string, said: string): ToolView[] =>
  viewsIn(drawnOf(recorded(file)).find(({ items }) => JSON.stringify(items[0]).includes(`"${said}"`))?.items ?? []);

const text = (value: string) => ({ kind: "text", text: value });

const ended = (name: string, args: object, response: object, rest: object = {}) =>
  viewsIn(
    itemsOf(
      calling("g1", {
        id: "c1",
        name,
        args,
        status: "success",
        result: [{ functionResponse: { id: "c1", name, response } }],
        ...rest,
      }),
    ),
  )[0];
const running = (name: string, args: object) =>
  viewsIn(itemsOf(calling("g1", { id: "c1", name, args, status: "scheduled" })))[0];

const wrapped = (inner: string) => ({ output: `<untrusted_context>\n${inner}\n</untrusted_context>` });

describe("what a command of Gemini's shows", () => {
  it("is what it printed and its code, without the notes Gemini adds for the model", () => {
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

  it("is no output for a command that printed nothing, and no code for one a signal ended or that still runs", () => {
    const command = text("true");
    const shell = (inner: string) => ended("run_shell_command", { command: "true" }, wrapped(inner));
    assert.deepEqual(shell("Output: (empty)\nProcess Group PGID: 7"), {
      kind: "command",
      command,
      output: [],
      exitCode: 0,
    });
    assert.deepEqual(shell("Output: x\nSignal: 9\nProcess Group PGID: 7"), {
      kind: "command",
      command,
      output: [text("x")],
      exitCode: null,
    });
    assert.deepEqual(running("run_shell_command", { command: "true" }), {
      kind: "command",
      command,
      output: [],
      exitCode: null,
    });
  });
});

describe("what a change of a file shows", () => {
  it("is the new file, and the lines around a change", () => {
    const [written] = recordedViews("tools.jsonl", "Write it");
    const [changed] = recordedViews("tools.jsonl", "Change it");
    assert.equal(written?.kind === "edit" && written.path, "/tmp/work/y.txt");
    assert.deepEqual(JSON.stringify(written).match(/"(?:one|two|three)"/g), ['"one"', '"two"', '"three"']);
    assert.equal(changed?.kind === "edit" && changed.path, "/tmp/work/colors.txt");
    for (const line of ["red", "green", "yellow", "blue"])
      assert.match(JSON.stringify(changed), new RegExp(`"${line}"`));
  });

  it("is what was asked for while it waits", () => {
    const view = running("replace", { file_path: "/a", old_string: "green", new_string: "yellow" });
    assert.match(JSON.stringify(view), /"green".*"yellow"/);
  });

  it("is a change when the file written was there before", () => {
    const fileDiff = "Index: a\n===\n--- a\n+++ a\n@@ -1,2 +1,2 @@\n kept\n-old\n+new\n";
    const shown = { resultDisplay: { fileDiff, originalContent: "kept\nold\n", newContent: "kept\nnew\n" } };
    const view = ended("write_file", { file_path: "/a", content: "kept\nnew\n" }, { output: "ok" }, shown);
    assert.match(JSON.stringify(view), /"kept".*"old".*"new"/);
  });
});

describe("what a search or a read shows", () => {
  it("is what was looked for and Gemini's word on what it found", () => {
    assert.deepEqual(recordedViews("tools.jsonl", "Search it"), [
      { kind: "search", pattern: "yellow", detail: "Found 1 match" },
      { kind: "search", pattern: "*.txt", detail: "Found 4 matching file(s)" },
      { kind: "read", path: "/tmp/work", detail: "Found 4 item(s)." },
      { kind: "read", path: "colors.txt", detail: null },
      { kind: "read", path: "missing.txt", detail: "File not found." },
    ]);
  });
});

describe("what a question of Gemini's shows", () => {
  const stateOf = (view: ToolView | undefined) => (view?.kind === "questions" ? view.state : undefined);

  it("is the answer beside the question", () => {
    const [view] = recordedViews("tools.jsonl", "Ask me");
    assert.equal(stateOf(view), "answered");
    assert.equal(view?.kind === "questions" && view.questions[0]?.answer, "Red");
  });

  it("waits while there is no answer, and is let go when it ends without one", () => {
    const questions = [
      { question: "Which?", header: "Pick", type: "choice", options: [{ label: "A", description: "" }] },
    ];
    assert.equal(stateOf(running("ask_user", { questions })), "waiting");
    assert.equal(
      stateOf(ended("ask_user", { questions }, { error: "User dismissed" }, { status: "error" })),
      "declined",
    );
  });
});

describe("what a helper of Gemini's shows", () => {
  it("is its task, and what it brought when it ended", () => {
    const args = { agent_name: "codebase_investigator", prompt: "Find it" };
    const seen = [running("invoke_agent", args), ended("invoke_agent", args, { output: "Here" })].map((view) =>
      view?.kind === "agent" ? [view.agentType, view.task, view.state, view.summary] : [],
    );
    assert.deepEqual(seen, [
      ["codebase_investigator", "Find it", "running", null],
      ["codebase_investigator", "Find it", "done", "Here"],
    ]);
  });
});

describe("a call that was cancelled", () => {
  it("is denied when the person did not allow it, and stays a command when they stopped it", () => {
    assert.deepEqual(recordedViews("denied.jsonl", "Run two")[0], {
      kind: "denied",
      tool: "run_shell_command",
      subject: "printf 'a\\nb\\n' > x.txt; cat x.txt",
    });
    assert.equal(recordedViews("tools.jsonl", "Wait here")[0]?.kind, "command");
  });
});

describe("a tool that is not known here", () => {
  it("shows nothing of its own", () => {
    assert.deepEqual(ended("mcp_db_query", { sql: "select 1" }, { output: "1" }), { kind: "other" });
  });
});
