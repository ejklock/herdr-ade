// Test design: the turns of recorded sessions, then what the recorded ones do not hold.
//
// | what            | case                                                   | expected                                   |
// | every message   | the recorded session of every tool                     | what the person sees in the terminal       |
// | refused calls   | denied, stopped while asked, cancelled                 | the model goes on; the notice of a stop    |
// | the end of a turn | an answer, a call, a stop, an error                  | over, going on, over, over                 |
// | earlier pages   | a result read before its call, an end before its call  | joined to the call, as when read in order  |
// | what changed    | a result, a sub-agent's end                            | only the turn of the call is another one   |
// | cleared         | reset with nothing, then messages                      | none of what was before                    |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { GooseConversation } from "#goose/conversation.ts";
import { agentEnded, answered, asked, callsIn, drawnOf, message, person, recorded, reply, saidIn } from "./lines.ts";

const LONG = /(The person said hello and it was answered\. ?)+/;

describe("a goose conversation", () => {
  it("draws what the person sees of every message, and none of what goose tells the model by itself", () => {
    const said = saidIn(drawnOf(recorded("tools.jsonl"))).map((turn) =>
      turn.map((words) => words.replace(LONG, "(long)").replace(/^(Slow )+$/, "(slow)")),
    );
    assert.deepEqual(said, [
      ["Run the shell", "Running.", "shell", "Done: fake-tool-ok"],
      ["Run two", "shell", "shell", "Both ran."],
      ["Write it", "write", "Written."],
      ["Change it", "edit", "Changed."],
      ["List it", "tree", "Listed."],
      ["Bad edit", "edit", "No such file."],
      ["Think it", "Thought."],
      ["Send helper", "delegate", "(long)"],
      ["Sleep it", "shell", "interrupted"],
      [
        "Fail it",
        "Ran into this error: Request failed: Bad request (400): fake failure.\n\nPlease retry if you think this is a transient or recoverable error.",
      ],
      ["/compact", "compaction"],
      ["Slow one", "(slow)"],
      ["Hello one", "Hi one."],
    ]);
  });

  it("goes on after a call the person denied, and says that they stopped one", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("refused.jsonl"))), [
      ["Run the shell", "Running.", "shell", "Done: fake-tool-ok"],
      ["Run the shell", "Running.", "shell", "interrupted"],
      ["Write it", "write", "interrupted"],
    ]);
  });

  it("tells when a turn is over", () => {
    const open = [person(1, "a"), asked(2, "shell", { command: "x" })];
    const over = (...more: typeof open) =>
      drawnOf([...open, ...more]).map(({ finished, endedAt }) => (finished ? endedAt : "open"));
    assert.deepEqual(over(), ["open"]);
    assert.deepEqual(over(answered(3, "ok")), ["open"]);
    assert.deepEqual(over(answered(3, "ok"), reply(4, "done")), [1_004_000]);
    assert.deepEqual(over(answered(3, "Tool call was interrupted before completing")), [1_003_000]);
    assert.deepEqual(over(message("assistant", 3, [{ type: "error", message: "no" }])), [1_003_000]);
  });

  it("shows that the person sent a picture, and nothing for a message with nothing to see", () => {
    const picture = { type: "image", data: "AAAA", mimeType: "image/png" };
    const drawn = drawnOf([message("user", 1, [picture]), message("user", 2, [])]);
    assert.deepEqual(saidIn(drawn), [["[image]"]]);
  });

  it("joins what earlier pages bring, as when it is read in order", () => {
    const lines = recorded("tools.jsonl");
    const pages = new GooseConversation();
    pages.reset(lines.slice(-7));
    for (let end = lines.length - 7; end > 0; end -= 7) {
      pages.turns();
      pages.prepend(lines.slice(Math.max(0, end - 7), end));
    }
    assert.deepEqual(pages.turns(), drawnOf(lines));
  });

  it("draws again only the turn whose call was answered or whose sub-agent ended", () => {
    const source = new GooseConversation();
    const meta = { _meta: { subagent_session_id: "s2" } };
    source.reset([person(1, "b"), reply(2, "c"), person(3, "a"), asked(4, "delegate", { instructions: "x" })]);
    const before = source.turns();
    source.append([answered(5, "Delegated", meta)]);
    const started = source.turns();
    source.append([agentEnded(6, "Subagent s2 completed: ok", { delivered: "s2" })]);
    const ended = source.turns();
    assert.notEqual(started[1], before[1]);
    assert.notEqual(ended[1], started[1]);
    assert.equal(ended[0], before[0]);
    assert.deepEqual(
      callsIn(ended[1]?.items ?? []).map(({ view }) => view.kind === "agent" && view.state),
      ["done"],
    );
  });

  it("keeps nothing of a conversation that was cleared", () => {
    const source = new GooseConversation();
    source.reset([person(1, "a"), asked(2, "shell", { command: "x" }), answered(3, "old")]);
    source.reset([]);
    assert.deepEqual(source.turns(), []);
    source.append([person(4, "b"), asked(5, "shell", { command: "y" })]);
    assert.deepEqual(
      callsIn(source.turns()[0]?.items ?? []).map(({ result }) => result),
      [null],
    );
  });
});
