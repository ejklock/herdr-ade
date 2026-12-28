import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { callsOf, answered, asked, recordedCalls, viewOf } from "./lines.ts";

// What each tool of Command Code did, from the calls of a real one and from calls made here in the same shape.

const text = (value: string) => ({ kind: "text", text: value });
const recordedView = (file: string, said: string, index = 0) => recordedCalls(file, said)[index]?.view;

describe("a command", () => {
  it("is what it printed, with the code it ended with", () => {
    const [first, second] = recordedCalls("tools.jsonl", "Run two");
    assert.deepEqual(first?.view, {
      kind: "command",
      command: text("echo first"),
      output: [text("first")],
      exitCode: 0,
    });
    assert.deepEqual(second?.view, {
      kind: "command",
      command: text("echo second; exit 3"),
      output: [text("second")],
      exitCode: 3,
    });
    assert.deepEqual([first?.result?.isError, second?.result?.isError], [false, true]);
  });

  it("has no code while it runs, when it was stopped and when it runs on in the background", () => {
    const at = (input: object, answer?: string) => {
      const view = viewOf("shell_command", { command: "a", ...input }, answer);
      return view?.kind === "command"
        ? [view.output.map((part) => part.kind === "text" && part.text), view.exitCode]
        : [];
    };
    assert.deepEqual(at({}), [[], null]);
    assert.deepEqual(at({}, "(no output)"), [[], 0]);
    assert.deepEqual(at({}, "zz\n\nCommand aborted"), [["zz", ""], null]);
    assert.deepEqual(at({}, "Command timed out after 5ms (exit code 124). Retry."), [
      ["Command timed out after 5ms (exit code 124). Retry."],
      null,
    ]);
    assert.deepEqual(at({ run_in_background: true }, "Started shell command in the background.\nTask: x")[1], null);
  });

  it("failed when it was stopped", () => {
    const [call] = callsOf(asked("shell_command", { command: "a" }), answered("zz\n\nCommand aborted"));
    assert.equal(call?.result?.isError, true);
  });
});

describe("a file", () => {
  it("is made, or written over", () => {
    const [made] = recordedCalls("tools.jsonl", "Write it");
    assert.deepEqual(made?.view.kind === "edit" && [made.view.path, made.view.change, made.view.added], [
      "/tmp/work/new.txt",
      "create",
      2,
    ]);
    const over = recordedView("tools.jsonl", "Write over", 1);
    assert.deepEqual(over?.kind === "edit" && [over.change, over.added], ["update", 2]);
  });

  it("is changed by the replacement asked for", () => {
    assert.deepEqual(recordedView("tools.jsonl", "Change it", 1), {
      kind: "edit",
      path: "/tmp/work/colors.txt",
      change: "update",
      hunks: [
        {
          oldStart: null,
          newStart: null,
          lines: [
            { op: "remove", text: text("green") },
            { op: "add", text: text("yellow") },
          ],
        },
      ],
      added: 1,
      removed: 1,
      omitted: 0,
    });
    const made = viewOf("edit_file", { file_path: "/a", old_string: "", new_string: "x\n" }, "Created /a (2 lines)");
    assert.equal(made?.kind === "edit" && made.change, "create");
  });

  it("tells the change that failed as a failure", () => {
    assert.equal(recordedCalls("tools.jsonl", "Bad edit")[0]?.result?.isError, true);
    assert.equal(recordedCalls("tools.jsonl", "Change it")[1]?.result?.isError, false);
    assert.equal(recordedCalls("tools.jsonl", "Write it")[0]?.result?.isError, false);
    assert.equal(recordedCalls("tools.jsonl", "Write over")[1]?.result?.isError, false);
  });

  it("is read, with how many lines", () => {
    assert.deepEqual(recordedView("tools.jsonl", "Change it"), {
      kind: "read",
      path: "/tmp/work/colors.txt",
      detail: "3 lines",
    });
    const several = viewOf("read_file", { paths: ["/a", "/b"] }, "Read 1/2 files\n1: one");
    assert.deepEqual(several, { kind: "read", path: "/a, /b", detail: null });
    assert.deepEqual(viewOf("read_file", { file_path: "/a" }), { kind: "read", path: "/a", detail: null });
  });
});

describe("a search", () => {
  it("tells how much it found", () => {
    const [grep, glob, folder] = recordedCalls("tools.jsonl", "Search it").map((call) => call.view);
    assert.deepEqual(grep, { kind: "search", pattern: "red", detail: "1 file" });
    assert.deepEqual(glob, { kind: "search", pattern: "*.txt", detail: "3 files" });
    assert.deepEqual(folder, { kind: "read", path: "/tmp/work", detail: "5 items" });
  });

  it("tells that it found nothing, and no amount for lines it does not count", () => {
    const detail = (answer: string) => {
      const view = viewOf("grep", { pattern: "x" }, answer);
      return view?.kind === "search" ? view.detail : undefined;
    };
    assert.equal(detail("No files found"), "0 files");
    assert.equal(detail("No matches found"), "0 matches");
    assert.equal(detail("a.txt:1:x"), null);
  });

  it("is of the web too", () => {
    assert.deepEqual(viewOf("web_search", { query: "x" }), { kind: "search", pattern: "x", detail: null });
    assert.deepEqual(viewOf("web_fetch", { url: "https://a" }), { kind: "read", path: "https://a", detail: null });
  });
});

describe("what the person was asked", () => {
  const questions = [
    { question: "Which color?", header: "Color" },
    { question: "Which size?", header: "Size" },
  ];
  const answers = (told: string) => {
    const view = viewOf("ask_user_question", { questions }, told);
    return view?.kind === "questions" ? [view.state, ...view.questions.map((asks) => asks.answer)] : undefined;
  };

  it("is answered, waits or was dismissed", () => {
    assert.deepEqual(recordedView("asked.jsonl", "Ask me"), {
      kind: "questions",
      questions: [{ header: "Color", question: "Which color?", answer: "Red" }],
      state: "answered",
    });
    assert.deepEqual(answers("Which size? → Big (notes: x)\n\nContinue with the user's answers in mind."), [
      "answered",
      null,
      "Big (notes: x)",
    ]);
    assert.deepEqual(answers("User declined to answer questions"), ["declined", null, null]);
    const waiting = viewOf("ask_user_question", { questions });
    assert.equal(waiting?.kind === "questions" && waiting.state, "waiting");
  });

  it("is denied, with what the call was for", () => {
    const [call] = recordedCalls("asked.jsonl", "Run the shell");
    assert.deepEqual(call?.view, {
      kind: "denied",
      tool: "shell_command",
      subject: "echo fake-tool-ok | tee said.txt",
    });
    assert.equal(call?.result?.isError, true);
  });

  it("is a plan, that waits, is approved or not", () => {
    const plan = { plan: "# Fix the parser\n\nFirst" };
    const state = (told?: string) => viewOf("exit_plan_mode", plan, told);
    assert.deepEqual(state(), { kind: "plan", title: "Fix the parser", state: "waiting" });
    assert.deepEqual(state("Plan approved — proceeding."), {
      kind: "plan",
      title: "Fix the parser",
      state: "approved",
    });
    assert.deepEqual(state("User has approved exiting plan mode. You can now proceed."), {
      kind: "plan",
      title: "Fix the parser",
      state: "approved",
    });
    assert.deepEqual(state("Plan not approved — staying in plan mode."), {
      kind: "plan",
      title: "Fix the parser",
      state: "rejected",
    });
    const kept = viewOf("exit_plan_mode", {}, "Plan approved — proceeding.\n\n## Approved Plan:\n# From the file\nx");
    assert.equal(kept?.kind === "plan" && kept.title, "From the file");
  });
});

describe("a sub-agent", () => {
  it("is what it was asked, what it said and what it took", () => {
    assert.deepEqual(recordedView("tools.jsonl", "Send helper"), {
      kind: "agent",
      agentType: "general",
      task: "Say hello",
      background: false,
      agentId: null,
      state: "done",
      toolUses: 0,
      durationMs: 13,
      summary: "Hi three.",
    });
  });

  it("failed when it did not finish", () => {
    const input = { description: "x", subagent_type: "general", prompt: "y" };
    const view = viewOf("agent", input, "[sub-agent interrupted before finishing]\n\nHalf\n\n<usage>x</usage>");
    assert.equal(view?.kind === "agent" && view.state, "failed");
    const waits = viewOf("agent", input);
    assert.equal(waits?.kind === "agent" && waits.state, "running");
  });
});

describe("any other tool", () => {
  it("is shown by its name", () => {
    assert.deepEqual(recordedView("tools.jsonl", "Todo it"), { kind: "other" });
    assert.equal(recordedCalls("compact.jsonl", "Fetch it")[1]?.result?.isError, true);
    for (const name of ["shell_command", "read_file", "edit_file", "write_file", "grep", "agent", "ask_user_question"])
      for (const input of [undefined, {}, { file_path: 1, command: [], questions: {} }])
        assert.deepEqual(viewOf(name, input, "x"), { kind: "other" }, name);
  });
});
