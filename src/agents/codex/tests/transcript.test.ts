import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { Body, ToolCallItem, Turn, TurnItem } from "@herdr-ade/agent-port";
import { CodexConversation } from "#codex/transcript.ts";

// The adapter on the session file Codex 0.180.0 wrote against a fake model server (fixtures/README.md says how), and on
// lines written by hand, in the shapes of Codex's source, for what that session does not hold.

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "fixtures", "tools.jsonl");
const recorded = linesOfFile(readFileSync(FIXTURE, "utf8").split("\n").slice(0, -1));

const flat = (body: Body): string => body.map((part) => (part.kind === "text" ? part.text : "…")).join("");

/** One short text per item, so a whole conversation reads as one list. */
function outlineOf(item: TurnItem): string {
  if (item.kind === "person") return `person: ${flat(item.body)}`;
  if (item.kind === "agent-text") return `agent: ${flat(item.body).split("\n")[0]}`;
  return item.kind === "notice" ? `notice: ${item.reason}` : `${item.name}: ${item.view.kind}`;
}
const outline = (turns: readonly Turn[]): string[][] => turns.map((turn) => turn.items.map(outlineOf));

const line = (type: string, payload: object, second = 0) =>
  JSON.stringify({ timestamp: `2026-12-27T15:00:${String(second).padStart(2, "0")}.000Z`, type, payload });
const event = (payload: object, second = 0) => line("event_msg", payload, second);
const item = (value: object, second = 0) => event({ type: "item_completed", item: value }, second);
const person = (text: string) => item({ type: "UserMessage", id: text, content: [{ type: "text", text }] });
const call = (id: string, name: string, input: object, more: object = {}) =>
  line("response_item", { type: "function_call", call_id: id, name, arguments: JSON.stringify(input), ...more });
const output = (id: string, text: unknown) =>
  line("response_item", { type: "function_call_output", call_id: id, output: text });
const command = (id: string, more: object) =>
  item({
    type: "CommandExecution",
    id,
    command: ["/bin/bash", "-lc", "ls"],
    parsed_cmd: [],
    status: "completed",
    exit_code: 0,
    aggregated_output: "",
    ...more,
  });

function drawn(...texts: string[]): readonly Turn[] {
  const source = new CodexConversation();
  source.reset(linesOfFile(texts));
  return source.turns();
}
const callsOf = (turns: readonly Turn[]): ToolCallItem[] =>
  turns.flatMap((turn) => turn.items.filter((each) => each.kind === "tool-call"));

describe("a session Codex wrote", () => {
  const source = new CodexConversation();
  source.reset(recorded);
  const turns = source.turns();

  it("is drawn with each message once, every tool, the interruption and the compaction", () => {
    assert.deepEqual(outline(turns), [
      ["person: Run the shell", "exec_command: command", "agent: Done: fake-tool-ok"],
      ["person: Run two", "exec_command: command", "exec_command: command", "agent: Done: fake-tool-ok"],
      [
        "person: Search it",
        "exec_command: search",
        "exec_command: read",
        "exec_command: command",
        "agent: Done: fake-tool-ok",
      ],
      ["person: Edit it", "exec_command: edit", "apply_patch: edit", "agent: Done: fake-tool-ok"],
      ["person: See it", "view_image: read", "agent: Done: fake-tool-ok"],
      ["person: Wait here", "exec_command: command", "notice: interrupted"],
      ["person: Help me", "spawn_agent: other", "agent: Done: fake-tool-ok", "notice: compaction"],
      ["person: Run the shell", "exec_command: command", "agent: Done: fake-tool-ok"],
    ]);
    assert.ok(turns.every((turn) => turn.finished));
  });

  it("tells what a command printed and how it ended", () => {
    const [good, listed, failed] = callsOf(turns);
    assert.deepEqual(good?.view, {
      kind: "command",
      command: { kind: "text", text: "echo fake-tool-ok" },
      output: [{ kind: "text", text: "fake-tool-ok" }],
      exitCode: 0,
    });
    assert.equal(listed?.result?.isError, false);
    assert.equal(failed?.view.kind === "command" && failed.view.exitCode, 3);
    assert.equal(failed?.result?.isError, true);
  });

  it("draws a patch of two files as a change of each, and the image by its path", () => {
    const views = callsOf(turns).map((each) => each.view);
    const edits = views.filter((view) => view.kind === "edit");
    assert.deepEqual(
      edits.map(({ path, change, added, removed }) => ({ path, change, added, removed })),
      [
        { path: "/tmp/work/x.txt", change: "update", added: 1, removed: 1 },
        { path: "/tmp/work/y.txt", change: "create", added: 1, removed: 0 },
      ],
    );
    assert.ok(views.some((view) => view.kind === "read" && view.path === "/tmp/work/p.png"));
  });

  it("marks the command the person stopped as failed", () => {
    const stopped = turns[5]?.items[1];
    assert.equal(stopped?.kind === "tool-call" && stopped.result?.isError, true);
  });

  it("says that nothing limits the agent when it runs with full access", () => {
    assert.equal(source.permissionLabel(), "full access");
  });
});

describe("a call", () => {
  it("runs until its output comes", () => {
    const [running] = callsOf(drawn(person("go"), call("c1", "exec_command", { cmd: "ls" })));
    assert.equal(running?.result, null);
    assert.equal(running?.view.kind, "command");
  });

  it("is read from its output alone in a session that keeps no item of it", () => {
    const [ran] = callsOf(
      drawn(
        person("go"),
        call("c1", "exec_command", { cmd: "false" }),
        output("c1", "Chunk ID: 1\nWall time: 0 seconds\nProcess exited with code 1\nOutput:\nOutput:\nno\n"),
      ),
    );
    assert.deepEqual(ran?.view.kind === "command" && [ran.view.exitCode, ran.view.output.length], [1, 2]);
    assert.equal(ran?.result?.isError, true);
  });

  it("takes the end of a command left in the background, and leaves the turn that ended as it was", () => {
    const source = new CodexConversation();
    source.reset(
      linesOfFile([
        person("go"),
        call("c1", "exec_command", { cmd: "ls" }),
        output("c1", "Wall time: 10 seconds\nProcess running with session ID 7\nOutput:\nhalf\n"),
        event({ type: "task_complete" }, 5),
        command("c1", { status: "failed", exit_code: 2, aggregated_output: "half\nwhole\n" }),
      ]),
    );
    const [turn] = source.turns();
    const ran = callsOf(source.turns())[0];
    assert.deepEqual(ran?.view.kind === "command" && [ran.view.exitCode, ran.view.output.length], [2, 2]);
    assert.equal(turn?.finished, true);
    assert.equal(turn?.endedAt, Date.parse("2026-12-27T15:00:05.000Z"));
  });

  it("keeps what its item told when the output comes after", () => {
    const [ran] = callsOf(
      drawn(
        person("go"),
        call("c1", "exec_command", { cmd: "ls" }),
        command("c1", { aggregated_output: "a\n" }),
        output("c1", "aborted by user"),
      ),
    );
    assert.equal(ran?.result?.isError, false);
  });

  it("is not drawn when it only looks at a command that goes on", () => {
    const turns = drawn(
      person("go"),
      call("c1", "write_stdin", { session_id: 7, chars: "" }),
      output("c1", "Output:\n"),
      call("c2", "write_stdin", { session_id: 7, chars: "y\n" }),
    );
    assert.deepEqual(outline(turns), [["person: go", "write_stdin: other"]]);
  });

  it("the person did not allow is told as denied", () => {
    const [denied] = callsOf(
      drawn(person("go"), call("c1", "exec_command", { cmd: "ls" }), command("c1", { status: "declined" })),
    );
    assert.deepEqual(denied?.view, { kind: "denied", tool: "shell", subject: "ls" });
  });

  it("of the person's own is drawn though the model asked nothing", () => {
    assert.deepEqual(outline(drawn(person("go"), command("u1", { source: "user_shell" }))), [
      ["person: go", "exec_command: command"],
    ]);
  });

  it("to a tool of a server carries the server's name and its result", () => {
    const [asked] = callsOf(
      drawn(
        person("go"),
        call("c1", "find", { q: 1 }, { namespace: "mcp__docs" }),
        item({
          type: "McpToolCall",
          id: "c1",
          server: "docs",
          tool: "find",
          arguments: { q: 1 },
          status: "completed",
          result: { content: [{ type: "text", text: "found" }] },
        }),
      ),
    );
    assert.equal(asked?.name, "mcp__docs__find");
    assert.deepEqual(asked?.input, { q: 1 });
    assert.equal(flat(asked?.result?.body ?? []), "found");
  });
});

describe("a patch", () => {
  const patched = (more: object) =>
    callsOf(drawn(person("go"), item({ type: "FileChange", id: "c1", status: "completed", changes: {}, ...more })));

  it("tells a file deleted, with ten of its lines, and one moved by its new path", () => {
    const held = Array.from({ length: 12 }, (_, index) => `line ${index}\n`).join("");
    const views = patched({
      changes: {
        "/w/b": { type: "update", unified_diff: "@@ -1 +1 @@\n-a\n+b\n", move_path: "/w/c" },
        "/w/a": { type: "delete", content: held },
      },
    }).map((each) => each.view);
    assert.equal(views[0]?.kind === "edit" && views[0].removed, 12);
    assert.equal(views[0]?.kind === "edit" && views[0].omitted, 2);
    assert.equal(views[1]?.kind === "edit" && views[1].path, "/w/c");
  });

  it("that failed says why and claims no change", () => {
    const changes = { "/w/a": { type: "add", content: "x" } };
    const [failed] = patched({ status: "failed", stderr: "no such line", changes });
    assert.equal(failed?.view.kind, "other");
    assert.equal(failed?.result?.isError, true);
    assert.equal(flat(failed?.result?.body ?? []), "no such line");
  });
});

describe("the questions to the person", () => {
  const questions = [
    { id: "a", header: "Color", question: "Which color?" },
    { id: "b", header: "Size", question: "Which size?" },
  ];
  const asked = (...after: string[]) =>
    callsOf(drawn(person("go"), call("c1", "request_user_input", { questions }), ...after))[0]?.view;

  it("wait, are answered one by one, or are declined", () => {
    const waiting = asked();
    const answered = asked(output("c1", JSON.stringify({ answers: { a: { answers: ["red", "blue"] } } })));
    const declined = asked(output("c1", "request_user_input was cancelled"));
    assert.equal(waiting?.kind === "questions" && waiting.state, "waiting");
    assert.equal(declined?.kind === "questions" && declined.state, "declined");
    assert.deepEqual(answered?.kind === "questions" && answered.questions.map(({ answer }) => answer), [
      "red, blue",
      null,
    ]);
  });
});

describe("a turn", () => {
  it("that failed ends with the error the terminal shows", () => {
    const turns = drawn(person("go"), event({ type: "task_complete", error: { message: "No key." } }));
    assert.deepEqual(outline(turns), [["person: go", "agent: No key."]]);
    assert.equal(turns[0]?.finished, true);
  });

  it("another message took the place of ends with no notice", () => {
    const turns = drawn(person("go"), event({ type: "turn_aborted", reason: "replaced" }));
    assert.deepEqual(outline(turns), [["person: go"]]);
    assert.equal(turns[0]?.finished, true);
  });

  it("of an image alone still shows the person's message", () => {
    const image = { type: "image", image_url: "data:image/png;base64,AAAA" };
    assert.deepEqual(outline(drawn(item({ type: "UserMessage", id: "u", content: [image] }))), [["person: [Image]"]]);
  });
});

describe("a message taken back", () => {
  const back = (turns: number) => event({ type: "thread_rolled_back", num_turns: turns });
  const three = [person("one"), person("two"), person("three")];

  it("leaves with all that came after it", () => {
    assert.deepEqual(outline(drawn(...three, back(1))), [["person: one"], ["person: two"]]);
    assert.deepEqual(outline(drawn(...three, back(2), person("four"))), [["person: one"], ["person: four"]]);
    assert.deepEqual(outline(drawn(...three, back(2), back(1))), []);
  });

  it("before the part of the file held takes all of that part", () => {
    assert.deepEqual(outline(drawn(...three, back(9), person("four"))), [["person: four"]]);
  });

  it("leaves what is drawn when its line arrives", () => {
    const source = new CodexConversation();
    const lines = linesOfFile([...three, back(1)]);
    source.reset(lines.slice(0, 3));
    assert.equal(source.turns().length, 3);
    source.append(lines.slice(3));
    assert.equal(source.turns().length, 2);
  });
});

describe("the permission mode", () => {
  const settings = (mode: string, approval: string, profile: string) =>
    event({
      type: "thread_settings_applied",
      thread_settings: {
        collaboration_mode: { mode },
        approval_policy: approval,
        permission_profile: { type: profile },
      },
    });

  it("is the one told last, also when an earlier page comes in after", () => {
    const source = new CodexConversation();
    const lines = linesOfFile([settings("default", "never", "disabled"), settings("plan", "on-request", "managed")]);
    source.reset(lines.slice(1));
    assert.equal(source.permissionLabel(), "plan");
    source.prepend(lines.slice(0, 1));
    assert.equal(source.permissionLabel(), "plan");
  });

  it("is not told when it is the ordinary one", () => {
    const source = new CodexConversation();
    source.reset(linesOfFile([settings("default", "on-request", "managed")]));
    assert.equal(source.permissionLabel(), undefined);
  });
});
