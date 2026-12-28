// Test design: the turns of recorded sessions, then what the recorded ones do not hold.
//
// | what            | case                                                   | expected                                   |
// | every message   | the recorded session of every tool                     | what the person sees in the terminal       |
// | asked about     | answered, cancelled, denied                            | the turn is over; no notice of a stop      |
// | growing         | a message written again, with no end, then with one    | one item; working, then over               |
// | the end of a turn | an answer, a call, a stop, an error                  | over, going on, over, over                 |
// | by hand         | a command while Crush works, and before anything       | the turn goes on; one that is over         |
// | reports         | a sub-agent's, failed, a job's, in any order           | the state of the call that started it      |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CrushConversation } from "#crush/conversation.ts";
import {
  answered,
  asked,
  callsIn,
  drawnOf,
  finish,
  message,
  person,
  ranByHand,
  recorded,
  reply,
  reported,
  saidIn,
  text,
} from "./lines.ts";

const statesOf = (...lines: Parameters<typeof drawnOf>[0][number][]) =>
  drawnOf(lines).flatMap(({ items }) =>
    callsIn(items).map(({ view }) => (view.kind === "agent" ? [view.state, view.summary] : view.kind)),
  );

describe("a Crush conversation", () => {
  it("draws what the person sees of every message, and none of what Crush tells the model by itself", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("tools.jsonl"))), [
      ["Run the shell", "Running.", "bash", "Done: fake-tool-ok"],
      ["Run two", "bash", "bash", "Both ran."],
      ["Write it", "write", "Written."],
      ["Change it", "view", "edit", "Changed."],
      ["Search it", "grep", "glob", "ls", "Searched."],
      ["Bad edit", "edit", "No such file."],
      ["Todo it", "todos", "Noted."],
      ["Think it", "Thought."],
      ["Send helper", "agent_dispatch", "Delegated.", "Nothing more."],
      ["Job it", "bash", "Started.", "Nothing more."],
      ["Fail it", "Bad Request: fake failure", "bash"],
      ["Sleep it", "bash", "interrupted"],
      ["Look then", "bash"],
      ["Hello two", "Hi two.", "compaction"],
    ]);
  });

  it("is over after a question the person cancelled and a call they denied", () => {
    const turns = drawnOf(recorded("asked.jsonl"));
    assert.deepEqual(saidIn(turns), [
      ["Deny it", "Trying.", "bash", "Fine."],
      ["dAsk me", "question", "You chose."],
      ["Ask me", "question"],
      ["Sleep it", "bash"],
      ["Hello one", "Hi one."],
    ]);
    const denied = drawnOf(recorded("asked.jsonl").slice(0, 14));
    assert.equal(denied.at(-1)?.finished, true);
  });

  it("takes a message again while it grows, and is over once it says so", () => {
    const source = new CrushConversation();
    source.reset([person(1, "a"), message("assistant", 2, [text("Hel")])]);
    assert.deepEqual([saidIn(source.turns()), source.turns()[0]?.finished], [[["a", "Hel"]], false]);
    source.append([reply(2, "Hello")]);
    assert.deepEqual([saidIn(source.turns()), source.turns()[0]?.finished], [[["a", "Hello"]], true]);
  });

  it("tells when a turn is over", () => {
    const open = [person(1, "a"), asked(2, "bash", { command: "x" })];
    const over = (...more: typeof open) =>
      drawnOf([...open, ...more]).map(({ finished, endedAt }) => (finished ? endedAt : "open"));
    assert.deepEqual(over(), ["open"]);
    assert.deepEqual(over(answered(3, "ok")), ["open"]);
    assert.deepEqual(over(answered(3, "ok"), reply(4, "done")), [1_004_000]);
    assert.deepEqual(over(message("assistant", 3, [finish("canceled", { time: 2000 })])), [2_000_000]);
    assert.deepEqual(over(message("assistant", 3, [finish("error", { message: "no" })])), [1_003_000]);
  });

  it("leaves a turn as it is beside a command the person runs, which is over by itself", () => {
    const ran = ranByHand(3, { command: "ls", output: "a\n", exit_code: 0 });
    const beside = drawnOf([person(1, "a"), asked(2, "bash", { command: "x" }), ran]);
    assert.deepEqual([saidIn(beside), beside[0]?.finished], [[["a", "bash", "bash"]], false]);
    const alone = drawnOf([ran]);
    assert.deepEqual([saidIn(alone), alone[0]?.finished], [[["bash"]], true]);
  });

  it("tells how a sub-agent ended by the name its report carries, in whatever order they are read", () => {
    const start = asked(2, "agent_dispatch", { prompt: "Look", label: "x" });
    const told = answered(3, "Started", { name: "agent_dispatch", metadata: { label: "ana-x" } });
    assert.deepEqual(statesOf(person(1, "a"), start, told), [["running", null]]);
    assert.deepEqual(statesOf(person(1, "a"), start, told, reported(4, { label: "ana-x", output: "Found." })), [
      ["done", "Found."],
    ]);
    assert.deepEqual(statesOf(person(1, "a"), start, told, reported(4, { label: "ana-x", output: "", failed: true })), [
      ["failed", null],
    ]);
    assert.deepEqual(
      statesOf(person(1, "a"), start, told, reported(4, { label: "ana-x", output: "ran", job: "004" })),
      [["running", null]],
    );
    const pages = new CrushConversation();
    pages.reset([reported(4, { label: "ana-x", output: "Found." })]);
    pages.prepend([told]);
    pages.prepend([person(1, "a"), start]);
    const lines = [person(1, "a"), start, told, reported(4, { label: "ana-x", output: "Found." })];
    assert.deepEqual(pages.turns(), drawnOf(lines));
  });

  it("shows that the person sent a file, and nothing of a text Crush hides from them", () => {
    const picture = ["binary", { Path: "a.png", MIMEType: "image/png", Data: "AAAA" }] as const;
    const file = ["binary", { Path: "a.txt", MIMEType: "text/plain", Data: "AAAA" }] as const;
    const hidden = ["text", { text: "go on", hidden: true }] as const;
    assert.deepEqual(
      saidIn(drawnOf([message("user", 1, [text("see "), picture, file]), message("user", 2, [hidden])])),
      [["see [image][file]"]],
    );
  });
});
