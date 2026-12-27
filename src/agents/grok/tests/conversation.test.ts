// Test design: what is said, when a turn ends, what becomes of a call and what a step back leaves.
//
// | what       | case                                                    | expected                                     |
// | said       | by the person, in several parts; by Grok in their name  | one message; nothing                         |
// | by hand    | a command the person ran, one they stopped              | a call; a call and the stop                  |
// |            | after a turn ended; with no turn before; then a message | that turn as long as it was; its own length  |
// | a turn     | answered; a call; stopped; an error                     | ends when told, with the stop or the reason  |
// | a call     | told of later, in an earlier page, by nobody            | joined to it; joined; failed after a stop    |
// | going back | to a message held, to one before all held               | it and all after it gone; nothing left       |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import { GrokConversation } from "#grok/conversation.ts";
import { asked, callsIn, callsOf, drawnOf, ended, over, person, recorded, reply, saidIn, update } from "./lines.ts";

const FINAL = "Done: fake-tool-ok\n\n- a list";
const RUN = "run_terminal_command";
const read = (...texts: string[]) => saidIn(drawnOf(linesOfFile(texts)));
const finished = (...texts: string[]) => drawnOf(linesOfFile(texts)).map((turn) => turn.finished);
const back = (target: number) => update("rewind_marker", { target_prompt_index: target });

describe("what a Grok conversation holds", () => {
  it("is every turn of a real one, with why one failed and what was stopped", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("tools.jsonl"))), [
      ["Run the shell", RUN, FINAL],
      ["Run two", RUN, RUN, FINAL],
      ["Write it", "write", FINAL],
      ["Change it", "search_replace", FINAL],
      ["Break it", "search_replace", FINAL],
      ["Search it", "grep", "list_dir", "read_file", "read_file", FINAL],
      ["List it", "todo_write", FINAL],
      ["Fail it", "API error (status 400 Bad Request): invalid_request_error: The model refused this."],
      ["Help me", "spawn_subagent", FINAL],
      ["!echo mine", FINAL],
      ["Behind", RUN, FINAL],
      ["Wait here", RUN, "interrupted"],
      ["Ask me", "ask_user_question"],
    ]);
  });

  it("has a command the person ran as the call alone", () => {
    const [first, second] = drawnOf(recorded("shell.jsonl"));
    assert.deepEqual(saidIn([first!, second!]), [[RUN], ["Hello", FINAL, RUN, RUN, "interrupted"]]);
    const [mine] = callsIn(first!.items);
    assert.deepEqual(mine?.view, {
      kind: "command",
      command: { kind: "text", text: "echo mine; exit 4" },
      output: [{ kind: "text", text: "mine" }],
      exitCode: 4,
    });
  });

  it("does not count a command the person ran after the answer as time the agent worked", () => {
    const [first, second] = drawnOf(recorded("shell.jsonl"));
    assert.deepEqual([first?.startedAt, first?.endedAt], [1798397881693, 1798397881795]);
    assert.deepEqual([second?.startedAt, second?.endedAt], [1798397885838, 1798397885886]);
  });

  it("counts the time of the message after such a command, also one nothing ended", () => {
    const at = (text: string, ms: number) => JSON.stringify({ ...JSON.parse(text), timestamp_us: ms * 1000 });
    const byHand = update("user_message_chunk", {
      content: { type: "text", text: "ls", _meta: { bash_command: "ls" } },
    });
    const lines = [at(person("one"), 1), at(over(), 2), at(byHand, 5), at(asked("run", {}), 6)];
    const turns = drawnOf(linesOfFile([...lines, at(person("two", 1), 7), at(reply("2"), 8), at(over(), 9)]));
    assert.deepEqual(
      turns.map(({ startedAt, endedAt }) => [startedAt, endedAt]),
      [
        [1, 2],
        [7, 9],
      ],
    );
  });

  it("is one message for the parts of one, with its pictures as the helper leaves them", () => {
    const image = { line: 413, start: 637, end: 841, media_type: "image/png", bytes: 151 };
    const picture = update("user_message_chunk", { content: { image }, _meta: { promptIndex: 0 } });
    const [turn] = drawnOf(linesOfFile([person("[Image #1] "), picture, person("and this"), reply("Hi.")]));
    const [said, answer] = turn?.items ?? [];
    assert.deepEqual(said?.kind === "person" && [said.body, said.images], [
      [
        { kind: "text", text: "[Image #1] " },
        { kind: "text", text: "and this" },
      ],
      [{ kind: "image", line: 413, start: 637, end: 841, mediaType: "image/png", bytes: 151 }],
    ]);
    assert.equal(answer?.kind, "agent-text");
  });

  it("is without what Grok wrote in the person's name, and empty answers", () => {
    for (const meta of [{ syntheticPrompt: true }, { hideFromScrollback: true }])
      assert.deepEqual(read(person("one"), reply("1"), over(), person("it ended", 1, meta), reply(""), reply("2")), [
        ["one", "1", "2"],
      ]);
  });

  it("says where Grok made it shorter", () => {
    assert.deepEqual(read(person("one"), update("auto_compact_completed"), reply("1")), [["one", "compaction", "1"]]);
  });
});

describe("when a Grok turn ends", () => {
  it("is when Grok says so, however it went, and not with an answer or a call", () => {
    assert.deepEqual(finished(person("one"), reply("1")), [false]);
    assert.deepEqual(finished(person("one"), asked(RUN, { command: "a" }), ended({ exit_code: 0 })), [false]);
    for (const reason of ["end_turn", "cancelled", "error"])
      assert.deepEqual(finished(person("one"), over(reason)), [true], reason);
  });

  it("tells the stop or the reason", () => {
    assert.deepEqual(read(person("one"), over("cancelled")), [["one", "interrupted"]]);
    assert.deepEqual(read(person("one"), over("error", { agent_result: "No credit" })), [["one", "No credit"]]);
    assert.deepEqual(read(person("one"), over("end_turn", { agent_result: "1" })), [["one"]]);
  });
});

describe("what becomes of a call", () => {
  it("is what a later line tells of it, wherever the pages were cut", () => {
    const lines = linesOfFile([person("one"), asked(RUN, { command: "a" }), ended({ exit_code: 0 }, "x"), over()]);
    const source = new GrokConversation();
    source.reset(lines.slice(2));
    source.prepend(lines.slice(0, 2));
    assert.deepEqual(source.turns(), drawnOf(lines));
    assert.deepEqual(callsIn(source.turns()[0]?.items ?? [])[0]?.result?.body, [{ kind: "text", text: "x" }]);
  });

  it("is a failure for one that had not ended when its turn did, and for none asked after it", () => {
    const [stopped, running] = callsOf(
      person("one"),
      asked(RUN, { command: "a" }),
      over("cancelled"),
      person("two", 1),
      asked(RUN, { command: "b" }, "c2"),
    );
    assert.deepEqual([stopped?.result, running?.result], [{ body: [], isError: true, images: [] }, null]);
  });

  it("draws again only the turn of the call told of", () => {
    const lines = linesOfFile([
      person("one"),
      asked("spawn_subagent", { prompt: "x", background: true }),
      ended({ type: "Text", text: "started\nsubagent_id: a1\n" }),
      over(),
      person("two", 1),
      reply("2"),
      over(),
      update("subagent_finished", { subagent_id: "a1", status: "completed", output: "3" }),
    ]);
    const source = new GrokConversation();
    source.reset(lines.slice(0, 7));
    const before = source.turns();
    source.append(lines.slice(7));
    const after = source.turns();
    assert.notEqual(after[0], before[0]);
    assert.equal(after[1], before[1]);
    const view = callsIn(after[0]?.items ?? [])[0]?.view;
    assert.equal(view?.kind === "agent" && view.state, "done");
    assert.equal(after[0]?.endedAt, before[0]?.endedAt);
  });
});

describe("what a Grok conversation holds after the person went back", () => {
  it("is what stands of a real one, the message they went back to written again", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("rewound.jsonl"))), [
      ["Run the shell", RUN, FINAL],
      ["List itRun two", RUN, RUN, FINAL],
    ]);
  });

  it("is nothing from the message they went back to on, also when it comes after what is drawn", () => {
    const lines = linesOfFile([
      person("one", 0),
      reply("1"),
      over(),
      person("two", 1),
      reply("2"),
      over(),
      person("three", 2),
      over(),
      back(1),
      person("other", 1),
    ]);
    const source = new GrokConversation();
    source.reset(lines.slice(0, 8));
    assert.equal(source.turns().length, 3);
    source.append(lines.slice(8));
    assert.deepEqual(saidIn(source.turns()), [["one", "1"], ["other"]]);
    assert.deepEqual(source.turns(), drawnOf(lines));
  });

  it("is nothing of what is held when the message is in an earlier page", () => {
    const lines = linesOfFile([person("one", 0), over(), person("two", 1), over(), back(0), person("other", 0)]);
    const source = new GrokConversation();
    source.reset(lines.slice(2));
    assert.deepEqual(saidIn(source.turns()), [["other"]]);
    source.prepend(lines.slice(0, 2));
    assert.deepEqual(saidIn(source.turns()), [["other"]]);
  });
});

describe("the mode a Grok conversation is in", () => {
  const mode = (currentModeId: string) => update("current_mode_update", { currentModeId });
  const label = (...texts: string[]) => {
    const source = new GrokConversation();
    source.reset(linesOfFile(texts));
    return source.permissionLabel();
  };

  it("is the last one told, and none for the one it starts in", () => {
    assert.equal(label(person("one")), undefined);
    assert.equal(label(mode("plan")), "plan");
    assert.equal(label(mode("plan"), mode("default")), undefined);
  });

  it("is not taken from an earlier page", () => {
    const lines = linesOfFile([mode("plan"), mode("default")]);
    const source = new GrokConversation();
    source.reset(lines.slice(1));
    source.prepend(lines.slice(0, 1));
    assert.equal(source.permissionLabel(), undefined);
  });
});
