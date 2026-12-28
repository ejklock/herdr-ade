import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import { PiConversation } from "#pi/transcript.ts";
import type { Body, FollowLine, ToolCallItem, Turn, TurnItem } from "@herdr-ade/agent-port";

// The adapter on the session files of the agents that keep Pi's format: PiG 0.9.6, oh-my-pi 19.8.15 and Prime 0.10.10
// wrote the fixtures offline (fixtures/README.md says how). The hand-written lines hold what those sessions do not:
// each has the shape one of the three writes.

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fixtureLines = (name: string): FollowLine[] =>
  linesOfFile(readFileSync(join(FIXTURES, name), "utf8").split("\n").slice(0, -1));
const linesOf = (records: readonly object[], from = 0): FollowLine[] =>
  linesOfFile(
    records.map((record) => JSON.stringify(record)),
    from,
  );

const conversationOf = (lines: readonly FollowLine[]): PiConversation => {
  const source = new PiConversation();
  source.reset(lines);
  return source;
};

const flat = (body: Body): string => body.map((part) => (part.kind === "text" ? part.text : "[left out]")).join("");

function shown(item: TurnItem): string {
  if (item.kind === "person") return `person: ${flat(item.body)}`;
  if (item.kind === "agent-text") return `agent: ${flat(item.body)}`;
  return item.kind === "tool-call" ? `tool: ${item.name}` : `notice: ${item.reason}`;
}

const outline = (source: PiConversation): string[][] => source.turns().map((turn) => turn.items.map(shown));
const callsOf = (turns: readonly Turn[]): ToolCallItem[] =>
  turns.flatMap((turn) => turn.items.filter((item): item is ToolCallItem => item.kind === "tool-call"));
const viewsOf = (name: string, tool: string) =>
  callsOf(conversationOf(fixtureLines(name)).turns()).flatMap((call) => (call.name === tool ? [call.view] : []));

const message = (id: string, parentId: string | null, held: object) => ({
  type: "message",
  id,
  parentId,
  message: held,
});
const person = (id: string, parentId: string | null, content: string, more: object = {}) =>
  message(id, parentId, { role: "user", content, ...more });
const reply = (id: string, parentId: string | null, words: string) =>
  message(id, parentId, { role: "assistant", content: [{ type: "text", text: words }], stopReason: "stop" });
const beside = (id: string, parentId: string | null, activeLeafId: string | null) => ({
  type: "model_usage",
  id,
  parentId,
  activeLeafId,
});
const text = (value: string) => ({ kind: "text", text: value });

describe("a session of oh-my-pi", () => {
  it("is every message of the person, although the entries of its side calls hang off earlier ones", () => {
    assert.deepEqual(outline(conversationOf(fixtureLines("oh-my-pi.jsonl"))), [
      ["person: Omp edit", "tool: edit", "agent: Edited."],
      ["person: Omp find", "tool: grep", "tool: glob", "tool: read", "agent: Found."],
      ["person: Omp eval", "tool: eval", "tool: todo", "agent: Evaluated.", "agent: Nothing more."],
      ["person: Omp task", "tool: task", "agent: Delegated.", "agent: Nothing more.", "agent: Nothing more."],
      ["person: Omp ask", "tool: ask", "agent: Asked.", "agent: Nothing more."],
      ["person: Nothing more.", "agent: Nothing more.", "agent: Nothing more."],
    ]);
  });

  it("begins after the last time it was cleared", () => {
    assert.deepEqual(outline(conversationOf(fixtureLines("oh-my-pi-cleared.jsonl"))), [
      ["person: Hello two", "agent: Hi two."],
      ["person: Slow one"],
    ]);
  });

  it("empties when it is cleared, and shows what is said next", () => {
    const first = linesOf([person("u1", null, "one"), reply("a1", "u1", "yes")]);
    const source = conversationOf(first);
    assert.equal(source.turns().length, 1);
    const cleared = linesOf([{ type: "reset_boundary", id: "r1", parentId: "a1" }], first.at(-1)?.end);
    source.append(cleared);
    assert.deepEqual(outline(source), []);
    source.append(linesOf([person("u2", "r1", "two")], cleared.at(-1)?.end));
    assert.deepEqual(outline(source), [["person: two"]]);
  });

  it("goes back to the entry another one names as the tip, and is empty when it names none", () => {
    const lines = linesOf([person("u1", null, "one"), reply("a1", "u1", "yes"), person("u2", "a1", "two")]);
    const end = lines.at(-1)?.end;
    const source = conversationOf(lines);
    source.append(linesOf([beside("b1", "u2", "a1")], end));
    assert.deepEqual(outline(source), [["person: one", "agent: yes"]]);
    assert.deepEqual(outline(conversationOf([...lines, ...linesOf([beside("b1", "u2", null)], end)])), []);
  });

  it("ends at the latest message when the tip another entry names is not loaded", () => {
    const lines = linesOf([person("u1", null, "one"), reply("a1", "u1", "yes"), beside("b1", "u1", "gone")]);
    assert.deepEqual(outline(conversationOf(lines)), [["person: one", "agent: yes"]]);
  });

  it("keeps the turns as they are for an entry that names the tip it already has", () => {
    const lines = linesOf([person("u1", null, "one"), reply("a1", "u1", "yes")]);
    const source = conversationOf(lines);
    const before = source.turns();
    source.append(linesOf([beside("b1", "u1", "a1")], lines.at(-1)?.end));
    assert.equal(source.turns(), before);
  });

  it("leaves out a message under the person's name that the agent wrote", () => {
    const lines = linesOf([
      person("u1", null, "one"),
      person("u2", "u1", "go on", { attribution: "agent" }),
      person("u3", "u2", "a reminder", { synthetic: true }),
      person("u4", "u3", "two", { attribution: "user" }),
    ]);
    assert.deepEqual(outline(conversationOf(lines)), [["person: one"], ["person: two"]]);
  });

  it("shows an edit as the diff recorded, under the name its call gave the file", () => {
    assert.deepEqual(viewsOf("oh-my-pi.jsonl", "edit"), [
      {
        kind: "edit",
        path: "colors.txt",
        change: "update",
        hunks: [
          {
            oldStart: 1,
            newStart: 1,
            lines: [
              { op: "context", text: text("red") },
              { op: "remove", text: text("green") },
              { op: "add", text: text("yellow") },
              { op: "context", text: text("blue") },
            ],
          },
        ],
        added: 1,
        removed: 1,
        omitted: 0,
      },
    ]);
  });

  it("splits the diff where its numbers jump, and has no view for an edit of two files", () => {
    const [far, many] = viewsOf("oh-my-pi-edits.jsonl", "edit");
    assert.equal(far?.kind, "edit");
    if (far?.kind === "edit") {
      const places = far.hunks.map(({ oldStart, newStart, lines }) => [oldStart, newStart, lines.length]);
      assert.deepEqual(places, [
        [1, 1, 7],
        [36, 37, 6],
      ]);
      assert.deepEqual([far.added, far.removed], [3, 2]);
    }
    assert.deepEqual(many, { kind: "other" });
  });

  it("shows a search for files by its pattern, and a read by the file without the lines asked for", () => {
    assert.deepEqual(viewsOf("oh-my-pi.jsonl", "glob"), [{ kind: "search", pattern: "*.txt", detail: null }]);
    assert.deepEqual(viewsOf("oh-my-pi.jsonl", "read"), [{ kind: "read", path: "colors.txt", detail: null }]);
  });

  it("shows code it ran as a command with what it printed", () => {
    assert.deepEqual(viewsOf("oh-my-pi.jsonl", "eval"), [
      { kind: "command", command: text("console.log(1+1)"), output: [text("2")], exitCode: null },
    ]);
  });

  it("takes the exit code of a command that failed off its output", () => {
    const view = viewsOf("oh-my-pi-commands.jsonl", "bash")[1];
    assert.equal(view?.kind, "command");
    if (view?.kind === "command") {
      assert.equal(view.exitCode, 3);
      assert.deepEqual(view.output[0], text("second"));
      assert.equal(JSON.stringify(view.output).includes("exit code"), false);
    }
  });

  it("shows an edit that replaces one text by another while it runs", () => {
    const input = { path: "a.txt", old_string: "red", new_string: "blue" };
    const content = [{ type: "toolCall", id: "c1", name: "edit", arguments: input }];
    const lines = linesOf([message("a1", null, { role: "assistant", content, stopReason: "toolUse" })]);
    const view = callsOf(conversationOf(lines).turns())[0]?.view;
    assert.equal(view?.kind === "edit" && view.path === "a.txt" && view.added === 1 && view.removed === 1, true);
  });
});

describe("a session of PiG", () => {
  it("is read as one of Pi, and what the system message says is left out", () => {
    const source = conversationOf(fixtureLines("pig.jsonl"));
    assert.deepEqual(outline(source).slice(0, 4), [
      ["person: Run two", "tool: bash", "tool: bash", "agent: Both ran."],
      ["person: Read it", "tool: read", "agent: Read."],
      ["person: Write it", "tool: write", "agent: Written."],
      ["person: Change it", "tool: edit", "agent: Changed."],
    ]);
    const kinds = callsOf(source.turns()).map((call) => call.view.kind);
    assert.deepEqual(kinds, ["command", "command", "read", "edit", "edit", "command"]);
  });
});

describe("a session of Prime", () => {
  it("is every message of the person and what Prime answered", () => {
    const turns = outline(conversationOf(fixtureLines("prime.jsonl")));
    assert.deepEqual(turns[0], ["person: Run two", "tool: bash", "tool: bash", "agent: Both ran."]);
    assert.deepEqual(turns.at(-1), ["person: Sleep it", "tool: bash", "agent: Woke."]);
  });

  it("shows the Python it ran as a command with what it printed", () => {
    const content = [{ type: "toolCall", id: "c1", name: "python_repl", arguments: { code: "print('hi')" } }];
    const lines = linesOf([
      message("a1", null, { role: "assistant", content, stopReason: "toolUse" }),
      message("r1", "a1", {
        role: "toolResult",
        toolCallId: "c1",
        toolName: "python_repl",
        content: [{ type: "text", text: "hi\n" }],
        details: { status: "ok", durationMs: 3, stdout: "hi\n" },
        isError: false,
      }),
    ]);
    assert.deepEqual(callsOf(conversationOf(lines).turns())[0]?.view, {
      kind: "command",
      command: text("print('hi')"),
      output: [text("hi")],
      exitCode: null,
    });
  });
});
