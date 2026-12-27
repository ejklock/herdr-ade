// Test design: which lines are something said, and when a turn ends.
//
// | what       | case                                                 | expected                                      |
// | taken back | a message; one that is not there                     | it and all after it; everything               |
// | copies     | messages written again before the line that shortens  | not drawn; those said stay                    |
// | not said   | context, a tool's answer, a list of parts           | nothing drawn                                 |
// | shown text | the person's text with what a file held added        | what the person saw                           |
// | a turn's   | text; a call; all calls cancelled; stopped; an error | ends; goes on; ends; ends; ends               |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import { PATCH, calling, drawnOf, itemsOf, message, person, recorded, reply, rewindTo, said, saidIn } from "./lines.ts";

const TWO_TURNS = said(person("p1", "one"), reply("g1", "1"), person("p2", "two"), reply("g2", "2"));
const read = (...texts: string[]) => saidIn(drawnOf(linesOfFile(texts)));

describe("what a Gemini conversation holds", () => {
  it("is every turn of a real one, with what was stopped and made shorter, and no copy", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("tools.jsonl"))), [
      ["Run the shell", "run_shell_command", "Done: fake-tool-ok\n\n- a list"],
      ["Run two", "run_shell_command", "run_shell_command", "Done: fake-tool-ok\n\n- a list"],
      ["Write it", "write_file", "Done: fake-tool-ok\n\n- a list"],
      ["Change it", "replace", "Done: fake-tool-ok\n\n- a list"],
      [
        "Search it",
        "grep_search",
        "glob",
        "list_directory",
        "read_file",
        "read_file",
        "Done: fake-tool-ok\n\n- a list",
      ],
      ["Plan it", "write_todos", "Done: fake-tool-ok\n\n- a list"],
      ["Ask me", "ask_user", "Done: fake-tool-ok\n\n- a list"],
      ["Wait here", "run_shell_command", "interrupted", "compaction"],
      ["Run the shell again", "run_shell_command", "Done: fake-tool-ok\n\n- a list"],
    ]);
  });

  it("is without a message taken back and all after it, or without any when that message is not there", () => {
    assert.deepEqual(read(...TWO_TURNS, rewindTo("p2")), [["one", "1"]]);
    assert.deepEqual(read(...TWO_TURNS, rewindTo("nobody"), ...said(person("p3", "three"))), [["three"]]);
  });

  it("is without the copies written before the conversation is made shorter", () => {
    const copies = [person("p9", "two"), reply("g9", "2")];
    assert.deepEqual(read(...TWO_TURNS, ...copies, PATCH, ...said(person("p3", "three"))), [
      ["one", "1"],
      ["two", "2"],
      ["three"],
    ]);
  });

  it("is without what Gemini writes in the person's name", () => {
    for (const content of [
      [{ text: "<session_context>\nThis is the Gemini CLI." }],
      [{ text: "<state_snapshot>x</state_snapshot>" }],
      [{ functionResponse: { id: "c1", name: "glob", response: { output: "x" } } }],
      [],
    ])
      assert.deepEqual(read(...said(message("p1", "user", { content }))), [], JSON.stringify(content));
  });

  it("has what the person says of a path, which begins as a command does", () => {
    assert.deepEqual(read(...said(person("p1", "/etc/hosts is wrong"))), [["/etc/hosts is wrong"]]);
  });

  it("is without what the model is given as its own, which is a list of parts", () => {
    assert.deepEqual(read(...said(person("p1", "one"), reply("g1", [{ text: "Got it." }]))), [["one"]]);
  });

  it("shows the person's text as they wrote it, without the files Gemini added to it", () => {
    const content = [{ text: "See @a.txt" }, { text: "\n--- Content from a.txt ---\nhi" }];
    const shown = message("p1", "user", { content, displayContent: [{ text: "See @a.txt" }] });
    assert.deepEqual(read(...said(shown)), [["See @a.txt"]]);
  });
});

describe("a turn of a Gemini conversation", () => {
  const call = (status: string) => ({ id: "c1", name: "glob", args: { pattern: "*" }, status });
  const isFinished = (...texts: string[]) => drawnOf(linesOfFile(said(person("p1", "one"), ...texts)))[0]?.finished;

  it("goes on after a call and after a thought", () => {
    assert.equal(isFinished(calling("g1", call("scheduled"))), false);
    assert.equal(isFinished(calling("g1", call("success"))), false);
    assert.equal(isFinished(reply("g1", "")), false);
  });

  it("ends with a text, with every call cancelled, when stopped and with an error", () => {
    assert.equal(isFinished(reply("g1", "done")), true);
    assert.equal(isFinished(calling("g1", call("cancelled"))), true);
    assert.equal(isFinished(calling("g1", call("cancelled"), call("success"))), false);
    assert.equal(isFinished(message("i1", "info", { content: "Request cancelled." })), true);
    assert.equal(isFinished(message("e1", "error", { content: "[API Error: quota]" })), true);
  });

  it("shows an error as the agent's text, and no warning or other word of Gemini's", () => {
    assert.deepEqual(read(...said(person("p1", "one"), message("e1", "error", { content: "[API Error: quota]" }))), [
      ["one", "[API Error: quota]"],
    ]);
    assert.deepEqual(
      itemsOf(message("w1", "warning", { content: "Slow" }), message("i1", "info", { content: "Hi" })),
      [],
    );
  });
});
