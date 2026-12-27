// Test design: which lines are something said, when a turn ends, and what becomes of a call.
//
// | what       | case                                                  | expected                                       |
// | said       | by the person; by a skill, an agent, Copilot itself   | drawn; nothing                                 |
// | a turn's   | text; a call; stopped; an error; closed and resumed   | ends; goes on; ends; ends; ends when it did    |
// | by hand    | `!` before, in and after a turn                       | a call, and the turn is over once it ended     |
// | a call     | told of later, in an earlier page, by nobody          | joined to it; joined; failed after a stop only |
// | sub-agents | what one said and did                                 | nothing but how it went                        |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import { CopilotConversation } from "#copilot/conversation.ts";
import { STOPPED, asked, callsIn, callsOf, drawnOf, ended, event, person, recorded, reply, saidIn } from "./lines.ts";

const FINAL = "Done: fake-tool-ok\n\n- a list";
const read = (...texts: string[]) => saidIn(drawnOf(linesOfFile(texts)));
const finished = (...texts: string[]) => drawnOf(linesOfFile(texts)).map((turn) => turn.finished);
const label = (...texts: string[]) => {
  const source = new CopilotConversation();
  source.reset(linesOfFile(texts));
  return source.permissionLabel();
};

describe("what a Copilot conversation holds", () => {
  it("is every turn of a real one, with what was stopped and made shorter, and nothing of its sub-agent's own", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("tools.jsonl"))), [
      ["Run the shell", "bash", FINAL],
      ["Run two", "bash", "bash", FINAL],
      ["Write it", "create", FINAL],
      ["Change it", "edit", FINAL],
      ["Search it", "grep", "glob", "view", "view", "view", FINAL],
      ["Plan it", "sql", FINAL],
      ["Help me", "task", FINAL],
      ["Ask me", "ask_user", FINAL],
      ["Wait here", "bash", "interrupted", "compaction"],
      ["Run the shell again", "bash", FINAL],
    ]);
  });

  it("is what stands after the person went back, as the file then holds it", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("rewound.jsonl"))), [
      ["Run the shellGrep it", "bash", FINAL],
      ["Leave plan", "exit_plan_mode", FINAL],
    ]);
  });

  it("has what the person ran, what they attached and why a request failed", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("by-hand.jsonl"))), [
      ["Run the shell", "bash", FINAL, "local_shell", "local_shell"],
      ["Look at @colors.txt please", FINAL],
      ["Fail it", "400 The model refused this."],
    ]);
    const attachments = [{ type: "blob", displayName: "image.png", mimeType: "image/png" }];
    assert.deepEqual(read(person("", { attachments })), [["[image.png]"]]);
  });

  it("is without what a skill, another agent or Copilot wrote in the person's name, and empty messages", () => {
    for (const rest of [{ source: "skill-pdf" }, { source: "agent-1" }, { isAutopilotContinuation: true }])
      assert.deepEqual(read(person("one"), person("two", rest), reply("1")), [["one", "1"]]);
    assert.deepEqual(read(person("one"), person(""), reply(""), reply("1")), [["one", "1"]]);
  });

  it("is without what a sub-agent said and did", () => {
    const own = { agentId: "a1" };
    const lines = [
      event("user.message", { content: "Count" }, own),
      event("assistant.message", { content: "3", toolRequests: [] }, own),
      event("abort", { reason: "user_initiated" }, own),
    ];
    assert.deepEqual(read(person("one"), asked("task", {}), ...lines), [["one", "task"]]);
    assert.deepEqual(finished(person("one"), asked("task", {}), ...lines), [false]);
  });
});

describe("when a Copilot turn ends", () => {
  it("is with a message that asks for no tool, a stop or an error, and not with a call", () => {
    assert.deepEqual(finished(person("one"), reply("1")), [true]);
    assert.deepEqual(finished(person("one"), asked("bash", { command: "a" })), [false]);
    assert.deepEqual(finished(person("one"), asked("bash", { command: "a" }), ended({})), [false]);
    assert.deepEqual(finished(person("one"), STOPPED), [true]);
    assert.deepEqual(finished(person("one"), event("session.error", { message: "no" })), [true]);
  });

  it("is once a command the person ran ended, also with nothing said before it", () => {
    const run = event("tool.user_requested", {
      toolCallId: "c1",
      toolName: "local_shell",
      arguments: { command: "a" },
    });
    assert.deepEqual(finished(run), [false]);
    assert.deepEqual(finished(run, ended({ isUserRequested: true })), [true]);
    assert.deepEqual(finished(person("one"), reply("1"), run), [false]);
  });

  it("is when Copilot was closed, at the time of its last line, once it is opened again", () => {
    const later = { timestamp: "2026-12-28T15:00:00.000Z" };
    const lines = linesOfFile([person("one"), asked("bash", { command: "a" }), event("session.resume", {}, later)]);
    const [turn] = drawnOf(lines);
    assert.deepEqual([turn?.finished, turn?.endedAt], [true, Date.parse("2026-12-27T15:00:00.000Z")]);
    assert.equal(callsIn(turn?.items ?? [])[0]?.result?.isError, true);
  });
});

describe("what becomes of a call", () => {
  it("is what a later line tells of it, wherever the pages were cut", () => {
    const lines = linesOfFile([person("one"), asked("bash", { command: "a" }), ended({ result: { content: "x" } })]);
    const source = new CopilotConversation();
    source.reset(lines.slice(2));
    source.prepend(lines.slice(0, 2));
    assert.deepEqual(source.turns(), drawnOf(lines));
    assert.deepEqual(callsIn(source.turns()[0]?.items ?? [])[0]?.result?.body, [{ kind: "text", text: "x" }]);
  });

  it("is a failure for one that had not ended when the person stopped the turn, and for none asked after it", () => {
    const call = asked("bash", { command: "a" });
    const results = callsOf(person("one"), call, STOPPED, person("two"), asked("bash", { command: "b" }, "c2"));
    assert.deepEqual(
      results.map(({ result }) => result),
      [{ body: [], isError: true, images: [] }, null],
    );
  });

  it("draws again only the turn of the call told of", () => {
    const lines = linesOfFile([
      person("one"),
      asked("task", { agent_type: "explore", prompt: "x", mode: "background" }),
      ended({ result: { content: "started" } }),
      reply("1"),
      person("two"),
      reply("2"),
      event("subagent.completed", { toolCallId: "c1", totalToolCalls: 2, durationMs: 5 }, { agentId: "a1" }),
    ]);
    const source = new CopilotConversation();
    source.reset(lines.slice(0, 6));
    const before = source.turns();
    source.append(lines.slice(6));
    const after = source.turns();
    assert.notEqual(after[0], before[0]);
    assert.equal(after[1], before[1]);
    assert.equal(callsIn(after[0]?.items ?? [])[0]?.view.kind, "agent");
  });
});

describe("the mode a Copilot conversation is in", () => {
  const mode = (newMode: string) => event("session.mode_changed", { newMode, previousMode: "interactive" });
  const allowed = (allowAllPermissionMode: string) => event("session.permissions_changed", { allowAllPermissionMode });

  it("is the last one told, and what is allowed without asking", () => {
    assert.equal(label(person("one")), undefined);
    assert.equal(label(mode("plan")), "plan");
    assert.equal(label(allowed("on"), mode("autopilot")), "autopilot · allow all");
    assert.equal(label(allowed("on"), mode("plan"), mode("interactive")), "allow all");
    assert.equal(label(allowed("on"), allowed("off")), undefined);
    assert.equal(label(event("session.permissions_changed", { mode: "allow-all" })), "allow all");
  });

  it("is not taken from an earlier page", () => {
    const lines = linesOfFile([mode("plan"), mode("autopilot")]);
    const source = new CopilotConversation();
    source.reset(lines.slice(1));
    source.prepend(lines.slice(0, 1));
    assert.equal(source.permissionLabel(), "autopilot");
  });
});
