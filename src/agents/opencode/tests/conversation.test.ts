// OpenCode's conversation. Test design:
//
// | Case                      | Input                                                         | Asserts                                  |
// | a whole session           | every-tool.jsonl                                              | a turn per message of the person's, ended |
// | each tool                 | the calls of every-tool.jsonl                                 | its view and result                      |
// | a stopped turn            | the step stopped with Esc                                     | the call's error and an interrupted notice |
// | a sub-agent's end         | the call, then the message that tells it ended                | running, then done with its last words   |
// | taken up again            | the same sub-agent called twice, one end after each           | each end on its own call                 |
// | a message written again   | a call that runs, then the same message with the call ended   | one call, with its result                |
// | the turn that runs        | no idle message yet, then one                                 | not finished, then finished              |
// | pages                     | the session split at every place, the end first               | the turns of the whole session           |
// | what stays                | a line added at the end; nothing added                        | the other turns, the same array          |
// | an error of the provider  | a step that ended in an error                                 | the message as the agent's words         |
// | a compaction              | one completed, one failed                                     | a notice; nothing                        |
// | the agent's mode          | build, then plan                                              | nothing, then "plan"                     |
// | lines of another shape    | no JSON, no id, parts and state of other types                | nothing thrown, the rest kept            |
// | a long conversation       | one line at the end of 200 and of 2000 turns                  | the same number of messages drawn again  |
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { FollowLine, ToolCallItem, Turn, TurnItem } from "@herdr-ade/agent-port";
import { OpenCodeConversation } from "#opencode/index.ts";

const linesOf = (name: string): FollowLine[] =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8")
    .trimEnd()
    .split("\n")
    .map((text) => {
      const { seq }: { seq: number } = JSON.parse(text);
      return { start: seq, end: seq + 1, text };
    });

const row = (seq: number, type: string, data: object = {}, parts: object[] = []): FollowLine => ({
  start: seq,
  end: seq + 1,
  text: JSON.stringify({
    id: `msg_${seq}`,
    type,
    seq,
    data: { time: { created: seq * 1000 }, ...data },
    parts: parts.map((part, ordinal) => ({ ordinal, data: part })),
  }),
});

const person = (seq: number, text = "hi"): FollowLine => row(seq, "user", { text });
const words = (seq: number, text: string): FollowLine => row(seq, "assistant", {}, [{ type: "text", text }]);
const tool = (name: string, state: object, id = "call"): object => ({ type: "tool", id, name, state });

const conversationOf = (lines: readonly FollowLine[]): OpenCodeConversation => {
  const conversation = new OpenCodeConversation();
  conversation.reset(lines);
  return conversation;
};

const callsIn = (turns: readonly Turn[]): ToolCallItem[] =>
  turns.flatMap(({ items }) => items).filter((item: TurnItem): item is ToolCallItem => item.kind === "tool-call");

const textOf = (item: TurnItem | undefined): string =>
  item !== undefined && "body" in item
    ? item.body.map((part) => (part.kind === "text" ? part.text : "…")).join("")
    : "";

const everyTool = linesOf("every-tool.jsonl");

describe("OpenCode's conversation", () => {
  it("draws a turn for each message of the person's, with what the agent did and when", () => {
    const turns = conversationOf(everyTool).turns();
    assert.deepEqual(
      turns.map(({ items }) => textOf(items[0])),
      ["RUN-SHELL", "RUN-FAIL", "RUN-FILES", "RUN-MISSING", "RUN-ASK", "RUN-AGENT", "RUN-HOLD", "last words"],
    );
    assert.ok(turns.every(({ finished }) => finished));
    assert.deepEqual(
      turns[0]?.items.map(({ kind }) => kind),
      ["person", "tool-call", "agent-text"],
    );
    assert.equal(textOf(turns[0]?.items[2]), "All done.");
    assert.equal((turns[0]?.endedAt ?? 0) - (turns[0]?.startedAt ?? 0), 379);
  });

  it("reads what each tool did", () => {
    const calls = callsIn(conversationOf(everyTool).turns());
    const text = (value: string): object => ({ kind: "text", text: value });
    const shell = "sh_2b67c1a3f001AHwxgKX6vkaYcu";
    const kept = `/tmp/h/.local/share/opencode/shell/bc7447dce6aa45fd13129230dddc6abeb62cb974/${shell}.out`;
    assert.deepEqual(
      calls.map(({ name, view }) => [name, view]),
      [
        [
          "shell",
          { kind: "command", command: text("echo one; echo two"), output: [text("one"), text("two")], exitCode: 0 },
        ],
        ["shell", { kind: "command", command: text("echo bad >&2; exit 3"), output: [text("bad")], exitCode: 3 }],
        [
          "write",
          {
            kind: "edit",
            path: "/work/a.txt",
            change: "create",
            hunks: [
              {
                oldStart: null,
                newStart: 1,
                lines: ["one", "two", "three"].map((line) => ({ op: "add", text: text(line) })),
              },
            ],
            added: 3,
            removed: 0,
            omitted: 0,
            written: text("one\ntwo\nthree\n"),
          },
        ],
        ["read", { kind: "read", path: "/work/a.txt", detail: "3 lines" }],
        [
          "edit",
          {
            kind: "edit",
            path: "/work/a.txt",
            change: "update",
            hunks: [
              {
                oldStart: 1,
                newStart: 1,
                lines: [
                  { op: "context", text: text("one") },
                  { op: "remove", text: text("two") },
                  { op: "add", text: text("TWO") },
                  { op: "add", text: text("and more") },
                  { op: "context", text: text("three") },
                ],
              },
            ],
            added: 2,
            removed: 1,
            omitted: 0,
          },
        ],
        ["grep", { kind: "search", pattern: "TWO", detail: "1 match" }],
        ["glob", { kind: "search", pattern: "*.txt", detail: "1 file" }],
        ["read", { kind: "read", path: "/work/none.txt", detail: null }],
        [
          "question",
          {
            kind: "questions",
            questions: [{ header: "Color", question: "Which color?", answer: "Blue" }],
            state: "answered",
          },
        ],
        [
          "subagent",
          {
            kind: "agent",
            agentType: "general",
            task: "Say hello",
            background: true,
            agentId: "ses_d4983eafaffeVKY3haKktjm0en",
            state: "done",
            toolUses: null,
            durationMs: null,
            summary: "Hello from the child.",
          },
        ],
        [
          "shell",
          {
            kind: "command",
            command: text("sleep 40"),
            output: [
              text(`[no output; output file: ${kept}]`),
              text(""),
              text(`Command interrupted by the user (shell ID: ${shell}).`),
            ],
            exitCode: null,
          },
        ],
      ],
    );
    const failed = calls
      .filter(({ result }) => result?.isError === true)
      .map(({ input }) => input.command ?? input.path);
    assert.deepEqual(failed, ["echo bad >&2; exit 3", "/work/none.txt", "sleep 40"]);
  });

  it("says a turn the person stopped was interrupted", () => {
    const stopped = conversationOf(everyTool).turns()[6];
    assert.deepEqual(
      stopped?.items.flatMap((item) => (item.kind === "notice" ? [[item.reason, item.text]] : [])),
      [["interrupted", "Interrupted"]],
    );
  });

  it("draws a sub-agent's own session", () => {
    const [turn] = conversationOf(linesOf("sub-agent.jsonl")).turns();
    assert.equal(textOf(turn?.items.at(-1)), "Hello from the child.");
  });

  const started = (seq: number, id: string): FollowLine =>
    row(seq, "assistant", {}, [
      tool(
        "subagent",
        { status: "completed", input: { description: "Look" }, metadata: { sessionID: "ses_b", status: "running" } },
        id,
      ),
    ]);
  const ended = (seq: number, state: string, said: string): FollowLine =>
    row(seq, "synthetic", {
      metadata: { source: "subagent", childID: "ses_b", state },
      text: `<background-result kind="subagent">\n${said}\n</background-result>`,
    });
  const agentsOf = (conversation: OpenCodeConversation): unknown[] =>
    callsIn(conversation.turns()).map(({ view }) => (view.kind === "agent" ? [view.state, view.summary] : []));

  it("shows a background sub-agent running until the message that tells its end, in the turn that started it", () => {
    const conversation = conversationOf([person(1), started(2, "a"), row(3, "idle"), person(4)]);
    assert.deepEqual(agentsOf(conversation), [["running", null]]);
    conversation.append([ended(5, "completed", "Found it")]);
    assert.deepEqual(agentsOf(conversation), [["done", "Found it"]]);
  });

  it("gives each end to the last call before it that started the sub-agent or took it up again", () => {
    const lines = [person(1), started(2, "a"), ended(3, "completed", "One"), started(4, "b")];
    const conversation = conversationOf(lines);
    assert.deepEqual(agentsOf(conversation), [
      ["done", "One"],
      ["running", null],
    ]);
    conversation.append([ended(5, "error", "Two")]);
    assert.deepEqual(agentsOf(conversation), [
      ["done", "One"],
      ["failed", "Two"],
    ]);
  });

  it("puts a message that is written again in the place of the one before", () => {
    const call = (state: object): FollowLine => row(2, "assistant", {}, [tool("shell", state)]);
    const conversation = conversationOf([person(1), call({ status: "streaming", input: "" })]);
    assert.deepEqual(
      callsIn(conversation.turns()).map(({ result, view }) => [result, view.kind]),
      [[null, "other"]],
    );
    conversation.append([call({ status: "running", input: { command: "ls" } })]);
    assert.equal(callsIn(conversation.turns())[0]?.view.kind, "command");
    const content = [{ type: "text", text: "a\n" }];
    conversation.append([call({ status: "completed", input: { command: "ls" }, content, metadata: { exit: 0 } })]);
    const calls = callsIn(conversation.turns());
    assert.deepEqual(
      calls.map(({ result }) => result),
      [{ body: [{ kind: "text", text: "a\n" }], isError: false, images: [] }],
    );
  });

  it("holds the last turn open until OpenCode is idle", () => {
    const conversation = conversationOf([person(1), words(2, "Well")]);
    assert.equal(conversation.turns()[0]?.finished, false);
    conversation.append([row(3, "idle", { outcome: "succeeded" })]);
    assert.equal(conversation.turns()[0]?.finished, true);
    conversation.append([words(4, "One more thing")]);
    assert.equal(conversation.turns()[0]?.finished, false);
  });

  it("draws the same turns however the session is split in pages", () => {
    const whole = conversationOf(everyTool).turns();
    for (let at = 1; at < everyTool.length; at += 1) {
      const conversation = conversationOf(everyTool.slice(at));
      conversation.turns();
      conversation.prepend(everyTool.slice(0, at));
      assert.deepEqual(conversation.turns(), whole, `split at ${at}`);
    }
  });

  it("draws the same turns when they come one line at a time", () => {
    const conversation = conversationOf([]);
    for (const line of everyTool) {
      conversation.append([line]);
      conversation.turns();
    }
    assert.deepEqual(conversation.turns(), conversationOf(everyTool).turns());
  });

  it("keeps the array while nothing arrives and every turn nothing changed", () => {
    const conversation = conversationOf(everyTool);
    const before = conversation.turns();
    assert.equal(conversation.turns(), before);
    conversation.append([words(300, "More")]);
    const after = conversation.turns();
    assert.deepEqual(
      after.map((turn, index) => turn === before[index]),
      after.map((_, index) => index < after.length - 1),
    );
  });

  it("shows what went wrong when a step ended in an error of the provider's", () => {
    const failed = row(2, "assistant", { error: { type: "provider.quota", message: "Out of credit" } });
    assert.equal(textOf(conversationOf([person(1), failed]).turns()[0]?.items[1]), "Out of credit");
  });

  it("notes a compaction that was done and not one that failed", () => {
    const lines = [
      person(1),
      row(2, "compaction", { status: "failed" }),
      row(3, "compaction", { status: "completed" }),
    ];
    const notices = conversationOf(lines).turns()[0]?.items.slice(1);
    assert.deepEqual(notices, [{ kind: "notice", id: "msg_3", reason: "compaction", text: "Conversation compacted" }]);
  });

  it("names the agent the person works with when it is not the ordinary one", () => {
    const conversation = conversationOf([person(1), row(2, "assistant", { agent: "build" })]);
    assert.equal(conversation.permissionLabel(), undefined);
    conversation.append([row(3, "assistant", { agent: "plan" }), row(4, "idle")]);
    assert.equal(conversation.permissionLabel(), "plan");
    conversation.reset([]);
    assert.equal(conversation.permissionLabel(), undefined);
  });

  it("leaves out what it cannot read and keeps the rest", () => {
    const broken = [
      { start: 2, end: 3, text: "{" },
      { start: 3, end: 4, text: "[]" },
      { start: 4, end: 5, text: '{"type":"user"}' },
      {
        start: 5,
        end: 6,
        text: '{"id":"m","type":"assistant","data":null,"parts":[null,{"ordinal":0,"data":{"type":"tool"}},7]}',
      },
      row(6, "assistant", { error: 3 }, [
        tool("shell", { status: "completed", input: 7, content: "x" }),
        { type: "new" },
      ]),
      row(7, "assistant", {}, [tool("question", { status: "running", input: { questions: [3, {}] } })]),
      row(8, "synthetic", { metadata: { source: "subagent" } }),
      row(9, "new-kind", {}),
    ];
    const conversation = conversationOf([person(1), ...broken, words(10, "Still here")]);
    const [turn, ...others] = conversation.turns();
    assert.equal(others.length, 0);
    assert.deepEqual(
      turn?.items.map((item) => (item.kind === "tool-call" ? item.view.kind : item.kind)),
      ["person", "other", "other", "agent-text"],
    );
  });

  it("reads one line for a line that arrives, however long the conversation is", () => {
    const reads = [200, 2000].map((count) => {
      let read = 0;
      const conversation = new OpenCodeConversation({ parse: (text) => ((read += 1), JSON.parse(text)) });
      const lines = Array.from({ length: count }, (_, n) => [
        person(n * 3 + 1),
        words(n * 3 + 2, "x"),
        row(n * 3 + 3, "idle"),
      ]);
      conversation.reset(lines.flat());
      const before = conversation.turns();
      read = 0;
      conversation.append([words(count * 3 + 1, "y")]);
      const after = conversation.turns();
      return [read, after.filter((turn, index) => turn !== before[index]).length];
    });
    assert.deepEqual(reads, [
      [1, 1],
      [1, 1],
    ]);
  });
});
