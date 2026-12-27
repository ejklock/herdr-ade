// Test design: what is said, when a turn ends, what becomes of a call and what a step back leaves.
//
// | what       | case                                                      | expected                                   |
// | said       | with what Antigravity adds, quoting its marks, left out    | the person's words alone; the part left out |
// | not said   | a message of the system, thoughts alone                   | nothing                                    |
// | a turn     | answered; calls; stopped, refused; an error; `/compact`   | ends; goes on; once stopped; the reason; ends |
// | a call     | answered out of order, by nobody, with no name             | to each its own; stopped; its step kept    |
// | later      | a command of the background and a sub-agent end            | told in the call that started them         |
// | going back | to a message held, to one before all held                  | it and all after it gone; nothing left     |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import { AntigravityConversation } from "#antigravity/conversation.ts";
import { answered, asked, callsOf, drawnOf, person, recorded, reply, saidIn, step, system } from "./lines.ts";

const FINAL = "Done: fake-tool-ok\n\n- a list";
const RUN = "run_command";
const read = (...texts: string[]) => saidIn(drawnOf(linesOfFile(texts)));
const finished = (...texts: string[]) => drawnOf(linesOfFile(texts)).map((turn) => turn.finished);
const run = (CommandLine: string): [string, unknown] => [RUN, { CommandLine }];
const printed = (index: number, text: string) =>
  answered(index, `Command exited with code 0.\n\nCommand output:\n${text}`, { exit_code: 0 });
const stopped = (index: number) => step(index, "GENERIC", { status: "CANCELED", content: "Step was canceled" });

describe("what an Antigravity conversation holds", () => {
  it("is every turn of a real one, with why one failed and what was stopped", () => {
    const [refusal] = recorded("tools.jsonl").flatMap(
      ({ text }) => JSON.parse(text).content?.match(/^Error: .*/) ?? [],
    );
    assert.deepEqual(saidIn(drawnOf(recorded("tools.jsonl"))), [
      ["Run the shell", RUN, FINAL],
      ["Run two", RUN, RUN, FINAL],
      ["Write it", "write_file", FINAL],
      ["Change it", "edit_file", FINAL],
      ["Break it", "edit_file", FINAL],
      ["Read it", "read_file", "read_file", FINAL],
      ["List it", "update_steps", FINAL],
      ["Think it", refusal, FINAL],
      ["Fail it"],
      ["Wait here", RUN, "interrupted"],
    ]);
  });

  it("is what the person wrote, whatever it quotes, without what Antigravity adds to it", () => {
    const quoting = "See <USER_REQUEST>\nthis\n</USER_REQUEST> here";
    assert.deepEqual(read(person(0, quoting)), [[quoting]]);
    assert.deepEqual(read(step(0, "USER_INPUT", { content: "bare" }, "USER_EXPLICIT")), [["bare"]]);
    assert.deepEqual(read(person(0, "")), []);
  });

  it("has a message the helper left out as the part it is", () => {
    const elided = { line: 7, start: 90, end: 70_090, bytes: 70_000 };
    const [turn] = drawnOf(linesOfFile([step(0, "USER_INPUT", { content: { elided } }, "USER_EXPLICIT")]));
    const [said] = turn?.items ?? [];
    assert.deepEqual(said?.kind === "person" && said.body, [{ kind: "elided", ...elided }]);
  });

  it("is without what the system told the model, and thoughts alone", () => {
    const lines = [person(0, "a"), system(1, "Anything"), step(2, "PLANNER_RESPONSE", { thinking: "Hm." })];
    assert.deepEqual(read(...lines), [["a"]]);
    assert.deepEqual(finished(...lines), [false]);
    assert.deepEqual(saidIn(drawnOf(recorded("sub-agent.jsonl"))), [[FINAL]]);
  });
});

describe("a turn of an Antigravity conversation", () => {
  it("ends when the model says something and asks for nothing more", () => {
    assert.deepEqual(finished(person(0, "a")), [false]);
    assert.deepEqual(finished(person(0, "a"), asked(1, run("a"))), [false]);
    assert.deepEqual(finished(person(0, "a"), asked(1, run("a")), printed(2, "a")), [false]);
    assert.deepEqual(finished(person(0, "a"), reply(1, "b")), [true]);
  });

  it("goes on once the model does, after an error too", () => {
    const failed = step(1, "ERROR_MESSAGE", { content: "Error: the model failed" }, "SYSTEM");
    assert.deepEqual(finished(person(0, "a"), failed), [true]);
    assert.deepEqual(finished(person(0, "a"), failed, asked(2, run("a"))), [false]);
    assert.deepEqual(read(person(0, "a"), failed, reply(2, "b")), [["a", "Error: the model failed", "b"]]);
  });

  it("is told to have been stopped once, whatever was running", () => {
    const both = [person(0, "a"), asked(1, run("a"), run("b")), stopped(2), stopped(3)];
    assert.deepEqual(read(...both), [["a", RUN, RUN, "interrupted"]]);
    assert.deepEqual(finished(...both), [true]);
    assert.deepEqual(read(...both, person(4, "b"), asked(5, run("c")), stopped(6))[1], ["b", RUN, "interrupted"]);
    assert.deepEqual(saidIn(drawnOf(recorded("refused.jsonl"))).slice(0, 2), [
      ["Deny me", RUN, "interrupted"],
      ["Run two", RUN, RUN, "interrupted"],
    ]);
  });

  it("keeps what the model said before the person stopped it, and why its server did", () => {
    const cut = drawnOf(recorded("usage.jsonl")).find(({ items }) => JSON.stringify(items[0]).includes('"Crawl"'));
    assert.deepEqual([saidIn(cut ? [cut] : []), cut?.finished], [[["Crawl", "Done: ", "interrupted"]], true]);
    const refused = step(1, "PLANNER_RESPONSE", { status: "ERROR", error: "quota is used up" });
    assert.deepEqual(read(person(0, "a"), refused), [["a", "quota is used up"]]);
    assert.deepEqual(finished(person(0, "a"), refused), [true]);
  });

  it("ends at once for a request to make the conversation shorter, and at no other time one is", () => {
    const shorter = (index: number) => step(index, "CHECKPOINT", { content: "# Resuming" }, "SYSTEM");
    assert.deepEqual(finished(person(0, "/compact keep the plan")), [true]);
    assert.deepEqual(read(person(0, "/compact"), shorter(1)), [["/compact", "compaction"]]);
    assert.deepEqual(finished(person(0, "/compact"), shorter(1)), [true]);
    assert.deepEqual(finished(person(0, "a"), asked(1, run("a")), printed(2, "a"), shorter(3)), [false]);
    assert.deepEqual(finished(person(0, "/compactor")), [false]);
  });
});

describe("a call of an Antigravity conversation", () => {
  const texts = (...lines: string[]) =>
    callsOf(...lines).map(({ result }) => result?.body.map((part) => (part.kind === "text" ? part.text : "")).join(""));

  it("is answered by the step as many places after its own as it is in the order asked", () => {
    const two = [person(0, "a"), asked(1, run("a"), run("b"))];
    assert.deepEqual(texts(...two), [undefined, undefined]);
    assert.deepEqual(texts(...two, printed(3, "second")), [undefined, "second"]);
    assert.deepEqual(texts(...two, printed(3, "second"), printed(2, "first")), ["first", "second"]);
    assert.deepEqual(texts(...two, printed(4, "of nobody")), [undefined, undefined]);
  });

  it("keeps its step when the one before it has no name", () => {
    const nameless = step(1, "PLANNER_RESPONSE", { tool_calls: [42, { name: RUN, args: { CommandLine: "b" } }] });
    assert.deepEqual(texts(person(0, "a"), nameless, printed(2, "first"), printed(3, "second")).at(-1), "second");
  });

  it("was stopped when nothing answered it before the person's next message", () => {
    const [call] = callsOf(person(0, "a"), asked(1, run("a")), person(3, "b"));
    assert.deepEqual(call?.result, { body: [], isError: true, images: [] });
  });

  it("is told of again when what it left in the background ends", () => {
    const left = "Tool is running as a background task with task id: x/task-2\nTask Description: a";
    const lines = [person(0, "a"), asked(1, run("a")), answered(2, left, { status: "RUNNING" }), reply(3, "b")];
    assert.deepEqual(texts(...lines), ["Tool is running as a background task"]);
    const ended =
      'Task id "x/task-2" finished with result:\nDuration: 1s\nCommand exited with code 7.\n\nCommand output:\nc\n';
    const [call] = callsOf(...lines, system(4, `${ended}\nLog: file:///x.log`));
    assert.deepEqual(call?.view.kind === "command" && [call.view.exitCode, call.view.output], [
      7,
      [{ kind: "text", text: "c" }],
    ]);
    assert.equal(call?.result?.isError, true);
  });
});

describe("going back in an Antigravity conversation", () => {
  const lines = linesOfFile([
    person(0, "one"),
    reply(1, "1"),
    person(2, "two"),
    asked(3, run("a")),
    printed(4, "a"),
    reply(5, "2"),
    person(2, "two again"),
    reply(3, "3"),
  ]);

  it("takes back the message gone back to and all after it", () => {
    assert.deepEqual(saidIn(drawnOf(lines)), [
      ["one", "1"],
      ["two again", "3"],
    ]);
    assert.deepEqual(saidIn(drawnOf(recorded("rewound.jsonl"))), [["In fork", FINAL]]);
  });

  it("does so as the lines arrive, and in a page that comes later", () => {
    const source = new AntigravityConversation();
    source.reset(lines.slice(3, 6));
    assert.equal(source.turns().length, 1);
    source.append(lines.slice(6));
    assert.deepEqual(saidIn(source.turns()), [["two again", "3"]]);
    source.prepend(lines.slice(0, 3));
    assert.deepEqual(saidIn(source.turns()), [
      ["one", "1"],
      ["two again", "3"],
    ]);
  });
});
