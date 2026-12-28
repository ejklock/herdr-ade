// Test design: the turns of recorded sessions, then what the recorded ones do not hold.
//
// | what              | case                                                 | expected                                   |
// | every message     | the recorded session of every tool                   | what the person sees in the terminal       |
// | asked about       | denied, answered, cancelled                          | the turn goes on; is over with a notice    |
// | the end of a turn | an answer, a call, a stop, a failure                 | over, going on, over, over                 |
// | whose words       | a skill, a refused message, what Hermes tells        | the person's; nothing of Hermes' own       |
// | a sub-agent       | one, several, failed, in any order                   | the state of the call that started it      |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { HermesConversation } from "#hermes/conversation.ts";
import { answered, asked, callsIn, drawnOf, message, person, recorded, reply, reported, saidIn } from "./lines.ts";

const statesOf = (...lines: Parameters<typeof drawnOf>[0][number][]) =>
  drawnOf(lines).flatMap(({ items }) =>
    callsIn(items).map(({ view }) => (view.kind === "agent" ? [view.state, view.summary] : view.kind)),
  );

describe("a Hermes conversation", () => {
  it("draws what the person sees of every message, and none of what Hermes tells the model by itself", () => {
    const turns = drawnOf(recorded("tools.jsonl"));
    const listed = saidIn(turns).filter(([said]) => said !== "Todo it");
    assert.deepEqual(listed, [
      ["Run the shell", "Running.", "terminal", "Done: fake-tool-ok"],
      ["Run two", "terminal", "terminal", "Both ran."],
      ["Write it", "write_file", "Written."],
      ["Change it", "read_file", "patch", "Changed."],
      ["Search it", "search_files", "search_files", "Searched."],
      ["Bad edit", "patch", "No such file."],
      ["Code it", "execute_code", "It is 42."],
      ["Skill it", "skill_view", "memory", "Skilled."],
      ["Think it", "Thought."],
      ["Job it", "terminal", "Started.", "Nothing more."],
      ["Web it", "web_search", "web_extract", "No web."],
      ["Send helper", "delegate_task", "Delegated.", "Hi three."],
      [
        "Fail it",
        "HTTP 400: fake failure\n\nYour request was not processed. Send it again if you still want me to carry it out.",
      ],
      ["Sleep it", "terminal", "interrupted"],
      ["Slow one", "Slow ".repeat(25).trim(), "interrupted"],
      ["Look then", "terminal"],
      ["Hello two", "Hi two.", "Nothing more.", "compaction"],
      ["Hello one", "Hi one."],
    ]);
    assert.equal(
      turns.every(({ finished }) => finished),
      true,
    );
  });

  it("goes on after a call the person denied, and is over once they cancel a question", () => {
    const turns = drawnOf(recorded("asked.jsonl"));
    const [denied, ...others] = saidIn(turns);
    assert.deepEqual(denied?.slice(0, 3), ["Deny it", "Trying.", "terminal"]);
    assert.deepEqual(others, [
      ["Ask me", "clarify", "You chose."],
      ["Ask me", "clarify", "interrupted"],
      ["Hello two", "Hi two."],
    ]);
    assert.equal(drawnOf(recorded("asked.jsonl").slice(0, 10)).at(-1)?.finished, false);
    assert.equal(drawnOf(recorded("asked.jsonl").slice(0, 12)).at(-1)?.finished, true);
  });

  it("tells when a turn is over", () => {
    const open = [person(1, "a"), asked(2, "terminal", { command: "x" })];
    const over = (...more: typeof open) =>
      drawnOf([...open, ...more]).map(({ finished, endedAt }) => finished && endedAt);
    assert.deepEqual(over(), [false]);
    assert.deepEqual(over(answered(3, "ok")), [false]);
    assert.deepEqual(over(answered(3, "ok"), reply(4, "done")), [1004]);
    assert.deepEqual(over(message("assistant", 3, "", { finish: "interrupted" })), [1003]);
    assert.deepEqual(over(reply(3, "Send it again.", { kind: "failed_turn", note: { error: "no" } })), [1003]);
  });

  it("shows the words of the person alone, whatever Hermes writes in their name", () => {
    const skill = '[IMPORTANT: The user has invoked the "maps" skill, ...]\n\n# Maps';
    const lines = [
      person(1, skill, "skill_invocation"),
      person(2, "[IMPORTANT: a job ended]", "process_complete"),
      person(3, "[a note]", "hidden"),
      person(4, "refused", "content_refused"),
      message("system", 5, "You are Hermes"),
    ];
    assert.deepEqual(saidIn(drawnOf(lines)), [["/maps"], ["refused"]]);
  });

  it("shows that the person sent a picture", () => {
    const content = [
      { type: "text", text: "see " },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
    ];
    assert.deepEqual(saidIn(drawnOf([message("user", 1, content)])), [["see [image]"]]);
  });

  it("tells how the sub-agents of a call ended, in whatever order they are read", () => {
    const start = asked(2, "delegate_task", { tasks: [{ goal: "Look" }] });
    const told = answered(3, { status: "dispatched", mode: "background", delegation_id: "d1" });
    const ended = (...tasks: (readonly [string, string])[]) =>
      statesOf(person(1, "a"), start, told, reported(4, "d1", ...tasks));
    assert.deepEqual(statesOf(person(1, "a"), start, told), [["running", null]]);
    assert.deepEqual(statesOf(person(1, "a"), start, told, reported(4, "d2", ["completed", "x"])), [["running", null]]);
    assert.deepEqual(ended(["completed", "Found."]), [["done", "Found."]]);
    assert.deepEqual(ended(["completed", "One."], ["completed", "Two."]), [["done", "One.\n\nTwo."]]);
    assert.deepEqual(ended(["completed", "One."], ["failed", ""]), [["failed", "One."]]);
    const pages = new HermesConversation();
    pages.reset([reported(4, "d1", ["completed", "Found."])]);
    pages.prepend([told]);
    pages.prepend([person(1, "a"), start]);
    const lines = [person(1, "a"), start, told, reported(4, "d1", ["completed", "Found."])];
    assert.deepEqual(pages.turns(), drawnOf(lines));
  });
});
