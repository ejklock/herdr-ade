// Test design: what is said, when a turn ends, what becomes of a call, what is taken back and the mode.
//
// | what       | case                                                        | expected                                    |
// | said       | by the person; a command they typed; by Kimi in their name  | the message; the command; nothing           |
// |            | a picture; a message with no origin                         | that it was there; the message              |
// | by hand    | after a turn; before any; with marks in it                  | the turn as long as it was; over; as typed  |
// | a turn     | answered; a call; stopped; an error; a compaction after it  | ends when told, with the stop or the reason |
// | a call     | allowed later; in an earlier page; told by nobody           | in its place; joined; failed after a stop   |
// | taken back | one of a real session, several, more than held; `/clear`    | gone with all after; nothing left           |
// | the mode   | plan, the permission, both, an earlier page                 | plan first; the last one written            |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import { KimiConversation } from "#kimi/conversation.ts";
import {
  asked,
  callsIn,
  callsOf,
  drawnOf,
  ended,
  event,
  line,
  over,
  permitted,
  person,
  recorded,
  reply,
  requested,
  said,
  saidIn,
} from "./lines.ts";

const read = (...texts: string[]) => saidIn(drawnOf(linesOfFile(texts)));
const timesOf = (...texts: string[]) =>
  drawnOf(linesOfFile(texts)).map(({ startedAt, endedAt, finished }) => [startedAt, endedAt, finished]);
const undo = (count: number) => line("context.undo", { count });
const byHand = (phase: string, text: string, more: object = {}, time?: number) =>
  said([{ type: "text", text }], { kind: "shell_command", phase, ...more }, time);
const typed = (command: string, time?: number) => byHand("input", `<bash-input>\n${command}\n</bash-input>`, {}, time);
const printed = (out: string, err = "", more: object = {}, time?: number) =>
  byHand("output", `<bash-stdout>${out}</bash-stdout><bash-stderr>${err}</bash-stderr>`, more, time);

describe("what a Kimi Code conversation holds", () => {
  it("is every turn of a real one, with why one failed and what was stopped", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("tools.jsonl"))), [
      ["Run two", "Bash", "Bash", "Both ran."],
      ["Read it", "Read", "Read."],
      ["Write it", "Write", "Written."],
      ["Change it", "Edit", "Changed."],
      ["Find it", "Grep", "Glob", "Read", "Found."],
      ["List it", "TodoList", "Listed."],
      ["Think it", "Thought."],
      ["Send helper", "Agent", "Delegated."],
      ["Fail it", "fake failure"],
      ["Sleep it", "Bash", "interrupted"],
      ["Ask it", "AskUserQuestion"],
    ]);
  });

  it("has a message sent on while Kimi worked, and an answer as far as it came", () => {
    const [, sentOn, slow] = saidIn(drawnOf(recorded("steered.jsonl")));
    assert.deepEqual(sentOn, ["Hello two", "Hi two."]);
    assert.deepEqual([slow?.[1]?.startsWith("Slow Slow"), slow?.[2]], [true, "interrupted"]);
  });

  it("is without what Kimi wrote in the person's name", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("asked.jsonl"))).at(-1), [
      "Back helper",
      "Agent",
      "Left it.",
      "Nothing more.",
    ]);
    for (const kind of ["injection", "task", "cron_job", "hook_result", "retry", "system_trigger"])
      assert.deepEqual(read(person("one"), said([{ type: "text", text: "x" }], { kind })), [["one"]], kind);
  });

  it("has a command as the person typed it, not the text it stands for", () => {
    const skill = { kind: "skill_activation", skillName: "review", skillArgs: "all of it", trigger: "user-slash" };
    const plugin = { kind: "plugin_command", pluginId: "p", commandName: "go", trigger: "user-slash" };
    const text = [{ type: "text", text: "Long words." }];
    assert.deepEqual(read(said(text, skill), said(text, plugin)), [["/review all of it"], ["/p:go"]]);
    assert.deepEqual(read(person("one"), said(text, { ...skill, trigger: "model-tool" })), [["one"]]);
  });

  it("says a picture was there, and takes a message with no origin as the person's", () => {
    const picture = { type: "image_url", imageUrl: { url: "blobref:image/png;0" } };
    assert.deepEqual(read(said([{ type: "text", text: "See " }, picture])), [["See [image]"]]);
    const bare = line("context.append_message", { message: { role: "user", content: [{ type: "text", text: "a" }] } });
    assert.deepEqual(read(bare), [["a"]]);
  });
});

describe("a command the person ran in Kimi Code", () => {
  it("is the call alone, as they typed it, and what it printed", () => {
    const [call] = callsOf(typed("echo &quot;&amp;lt;&quot; &gt; a", 1), printed("1 &lt; 2\n", "no\n", {}, 2));
    assert.deepEqual(call?.view, {
      kind: "command",
      command: { kind: "text", text: 'echo "&lt;" > a' },
      output: [
        { kind: "text", text: "1 < 2" },
        { kind: "text", text: "no" },
      ],
      exitCode: 0,
    });
    assert.equal(callsOf(typed("a"), printed("", "x", { isError: true }))[0]?.result?.isError, true);
  });

  it("is no time Kimi worked, after a turn or before any", () => {
    const [, , third] = drawnOf(recorded("plan.jsonl"));
    assert.deepEqual(saidIn([third!]), [["Fail it", "fake failure", "Bash"]]);
    assert.deepEqual([third?.finished, third?.endedAt], [true, 1798421789076]);
    assert.deepEqual(timesOf(person("one", 1), over("completed", {}, 2), typed("a", 5), printed("", "", {}, 6)), [
      [1, 2, true],
    ]);
    assert.deepEqual(timesOf(typed("a", 5), printed("", "", {}, 6), person("one", 7)), [
      [5, 6, true],
      [7, 7, false],
    ]);
  });
});

describe("when a Kimi Code turn ends", () => {
  it("is when Kimi says so, however it went, and not with an answer or a call", () => {
    const finished = (...texts: string[]) => timesOf(...texts).map(([, , is]) => is);
    assert.deepEqual(finished(person("one"), reply("1"), event("step.end", { finishReason: "end_turn" })), [false]);
    assert.deepEqual(finished(person("one"), asked("Bash", { command: "a" }), ended("x")), [false]);
    for (const reason of ["completed", "cancelled", "failed"])
      assert.deepEqual(finished(person("one"), over(reason)), [true], reason);
    assert.deepEqual(finished(person("one"), over(), reply("more")), [false]);
  });

  it("tells the stop or the reason", () => {
    assert.deepEqual(read(person("one"), over("cancelled")), [["one", "interrupted"]]);
    assert.deepEqual(read(person("one"), over("failed", { error: { message: "No credit" } })), [["one", "No credit"]]);
    assert.deepEqual(read(person("one"), over()), [["one"]]);
  });

  it("stays when Kimi makes the conversation shorter after it, or a sub-agent ends", () => {
    const [, second] = drawnOf(recorded("compact.jsonl"));
    assert.deepEqual(saidIn([second!]), [["Run it", "Nothing more.", "compaction"]]);
    assert.deepEqual([second?.finished, second?.endedAt], [true, 1798422025662]);
    const started = line("subagent.spawned", { subagentId: "a", parentToolCallId: "c1" }, 2);
    const later = line("subagent.completed", { subagentId: "a" }, 9);
    const call = asked("Agent", { prompt: "p", run_in_background: true });
    assert.deepEqual(timesOf(person("one", 1), call, started, over("completed", {}, 3), later), [[1, 3, true]]);
  });
});

describe("what becomes of a call of Kimi Code", () => {
  it("keeps the place and the name it had while the person was asked", () => {
    const source = new KimiConversation();
    const lines = linesOfFile([
      person("one"),
      requested("Bash", { kind: "command", command: "a", cwd: "/w" }),
      asked("Bash", { command: "b" }, "c2"),
      permitted("approved"),
      asked("Bash", { command: "a", description: "why" }),
      ended("x"),
    ]);
    source.reset(lines.slice(0, 3));
    const before = callsIn(source.turns()[0]?.items ?? []);
    source.append(lines.slice(3));
    const after = callsIn(source.turns()[0]?.items ?? []);
    assert.deepEqual(
      after.map(({ id, callId }) => [id, callId]),
      before.map(({ id, callId }) => [id, callId]),
    );
    assert.deepEqual(after[0]?.input, { command: "a", description: "why" });
    assert.deepEqual([after[0]?.result?.body, after[1]?.result], [[{ kind: "text", text: "x" }], null]);
  });

  it("is what a later line tells of it, wherever the pages were cut", () => {
    const lines = recorded("asked.jsonl");
    for (const cut of [10, 14, 30, 62, 93]) {
      const source = new KimiConversation();
      source.reset(lines.slice(cut));
      source.turns();
      source.prepend(lines.slice(0, cut));
      assert.deepEqual(source.turns(), drawnOf(lines), `cut at ${cut}`);
    }
  });

  it("is a failure for one that had not ended when its turn did, and for none asked after it", () => {
    const [stopped, running] = callsOf(
      person("one"),
      asked("Bash", { command: "a" }),
      over("cancelled"),
      person("two"),
      asked("Bash", { command: "b" }, "c2"),
    );
    assert.deepEqual([stopped?.result, running?.result], [{ body: [], isError: true, images: [] }, null]);
  });
});

describe("what the person takes back in Kimi Code", () => {
  it("is gone with all after it in a real session", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("undone.jsonl"))), [
      ["Hello one", "Hi one."],
      ["Read itHello two", "Hi two."],
      ["Hello three", "Hi three."],
    ]);
  });

  it("is as many messages as Kimi says, those of its own not counted", () => {
    const own = said([{ type: "text", text: "x" }], { kind: "task" });
    const lines = [person("one"), reply("1"), person("two"), reply("2"), own, reply("2b"), person("three")];
    assert.deepEqual(read(...lines, undo(1)), [
      ["one", "1"],
      ["two", "2", "2b"],
    ]);
    assert.deepEqual(read(...lines, undo(2), reply("more")), [["one", "1", "more"]]);
    assert.deepEqual(read(...lines, undo(9), person("four")), [["four"]]);
    assert.deepEqual(read(...lines, line("context.clear"), person("four")), [["four"]]);
  });

  it("is drawn so as it arrives, and with an earlier page", () => {
    const lines = linesOfFile([person("one"), reply("1"), person("two"), undo(2), person("three")]);
    const arriving = new KimiConversation();
    arriving.reset(lines.slice(0, 3));
    arriving.turns();
    arriving.append(lines.slice(3));
    assert.deepEqual(saidIn(arriving.turns()), [["three"]]);
    const paged = new KimiConversation();
    paged.reset(lines.slice(2));
    paged.prepend(lines.slice(0, 2));
    assert.deepEqual(saidIn(paged.turns()), [["three"]]);
  });
});

describe("the mode Kimi Code works in", () => {
  const labelOf = (...texts: string[]) => {
    const source = new KimiConversation();
    source.reset(linesOfFile(texts));
    return source.permissionLabel();
  };
  const runs = (mode: string) => line("permission.set_mode", { mode });

  it("is in the words Kimi shows, a plan before the rest", () => {
    assert.equal(labelOf(runs("manual")), undefined);
    assert.equal(labelOf(runs("yolo")), "Ask When Needed");
    assert.equal(labelOf(runs("auto")), "Never Ask");
    assert.equal(labelOf(runs("other")), "other");
    assert.equal(labelOf(runs("auto"), line("plan_mode.enter")), "plan");
    for (const kind of ["exit", "cancel"])
      assert.equal(labelOf(runs("auto"), line("plan_mode.enter"), line(`plan_mode.${kind}`)), "Never Ask", kind);
  });

  it("is the one written last, also with an earlier page", () => {
    const source = new KimiConversation();
    const lines = linesOfFile([runs("yolo"), line("plan_mode.enter"), line("plan_mode.exit"), runs("auto")]);
    source.reset(lines.slice(2));
    source.prepend(lines.slice(0, 2));
    assert.equal(source.permissionLabel(), "Never Ask");
    source.reset([]);
    assert.equal(source.permissionLabel(), undefined);
  });
});
