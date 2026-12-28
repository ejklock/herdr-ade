import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import { CommandCodeConversation } from "#command-code/conversation.ts";
import {
  answer,
  answered,
  asked,
  callsIn,
  callsOf,
  drawnOf,
  person,
  recorded,
  reply,
  said,
  saidIn,
  turnsOf,
  written,
} from "./lines.ts";

// The conversation of a Command Code session, from ones the real Command Code wrote and from lines made here in the same shape.

describe("the conversation of a Command Code session", () => {
  it("is what was said and done, a turn for each message of the person", () => {
    const turns = drawnOf(recorded("tools.jsonl"));
    assert.deepEqual(saidIn(turns).slice(0, 3), [
      ["> Run the shell", "Running.", "shell_command", "Done: fake-tool-ok"],
      ["> Run two", "shell_command", "shell_command", "Both ran."],
      ["> Write it", "write_file", "Written."],
    ]);
    assert.ok(turns.every(({ finished }) => finished));
    assert.equal(turns[0]?.startedAt, Date.parse("2026-12-28T07:13:21.909Z"));
  });

  it("tells a request that failed as the agent's words, not the person's", () => {
    const [failed] = drawnOf(recorded("tools.jsonl")).slice(-2);
    const [asks, ...rest] = saidIn(failed === undefined ? [] : [failed])[0] ?? [];
    assert.equal(asks, "> Fail it");
    assert.equal(rest.length, 1);
    assert.match(rest[0] ?? "", /^Error: 400 Invalid_request_error fake failure/);
    assert.equal(failed?.finished, true);
  });

  it("shows neither the agent's thoughts nor what it was told beside the conversation", () => {
    assert.deepEqual(
      saidIn(
        turnsOf(
          person("Think it"),
          answer([
            { type: "thinking", thinking: "Let me think.", signature: "" },
            { type: "text", text: "Thought." },
          ]),
          person("A stop hook requested that you keep working.", "stop_hook"),
          person("hidden", "mod:x"),
          said([{ type: "text", text: "hidden too" }], "user", { isMeta: true }),
          reply("Kept on."),
        ),
      ),
      [["> Think it", "Thought.", "Kept on."]],
    );
  });

  it("holds a message sent while it works, and one sent after, as the person's", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("stopped.jsonl"))).slice(1, 3), [
      ["> Look then", "shell_command"],
      ["> Hello two", "Hi two."],
    ]);
    assert.deepEqual(saidIn(turnsOf(person("one"), reply("1"), person("two", "followup"), reply("2"))), [
      ["> one", "1"],
      ["> two", "2"],
    ]);
  });

  it("goes on while a step asks for tools, and is over with the answer that asks for none", () => {
    const step = [person("Go"), asked("shell_command", { command: "a" })];
    assert.equal(turnsOf(...step).at(-1)?.finished, false);
    assert.equal(turnsOf(...step, answered("x")).at(-1)?.finished, false);
    assert.equal(turnsOf(...step, answered("x"), reply("done")).at(-1)?.finished, true);
  });

  it("says that the person stopped the agent, and ends the turn", () => {
    const stopped = drawnOf(recorded("stopped.jsonl"))[3];
    assert.deepEqual(saidIn(stopped === undefined ? [] : [stopped]), [["> Sleep it", "shell_command", "interrupted"]]);
    for (const text of ["Command aborted", "Skipped — the run was interrupted."]) {
      const [turn] = turnsOf(person("Go"), asked("shell_command", { command: "a" }), answered(text));
      assert.equal(turn?.items.at(-1)?.kind, "notice", text);
      assert.equal(turn?.finished, true, text);
    }
    const two = [
      { type: "tool_result", tool_use_id: "c1", content: [{ type: "text", text: "Command aborted" }] },
      { type: "tool_result", tool_use_id: "c2", content: [{ type: "text", text: "Command aborted" }] },
    ];
    const both = turnsOf(asked("shell_command", { command: "a" }), said(two, "tool"));
    assert.equal(both[0]?.items.filter(({ kind }) => kind === "notice").length, 1);
  });

  it("is over once the person did not allow a call, unless the agent goes on", () => {
    const refused = [
      person("Go"),
      asked("shell_command", { command: "a" }),
      answered("Permission denied by the user."),
    ];
    assert.equal(turnsOf(...refused)[0]?.finished, true);
    assert.equal(turnsOf(...refused, asked("shell_command", { command: "b" }, "c2"))[0]?.finished, false);
  });

  it("is the branch of the message written last, after the person went back to an earlier one", () => {
    assert.deepEqual(saidIn(drawnOf(recorded("rewound.jsonl"))).slice(0, 3), [
      ["> Hello one", "Hi one."],
      ["> Hello threeHello two", "Hi two."],
      ["> Think it", "Thought."],
    ]);
  });

  it("goes on after it was made shorter, with a word on that", () => {
    const turns = saidIn(drawnOf(recorded("compact.jsonl")));
    assert.equal(turns.at(-2)?.at(-1), "compaction");
    assert.deepEqual(turns.at(-1), ["> Hello two", "Hi two."]);
  });

  it("holds the pictures the helper left out", () => {
    const reference = { image: { line: 0, start: 10, end: 20, media_type: "image/png", bytes: 8 } };
    const [turn] = turnsOf(said([{ type: "text", text: "Look" }, reference], "user"));
    const [item] = turn?.items ?? [];
    assert.equal(item?.kind === "person" && item.images.length, 1);
  });

  it("asks a shell command of no one, for a mark before it is only text", () => {
    assert.equal(new CommandCodeConversation().permissionLabel(), undefined);
  });
});

const LAUNCHED = "Background agent launched.\nagent_id: a-1\nThe agent is working in the background.";
const REPORT = "Hi three.\n\n<usage>total_tokens: 135\ntool_uses: 2\nturns: 1\nduration_ms: 13</usage>";
const launch = asked("agent", {
  description: "Say hello",
  subagent_type: "general",
  prompt: "Hello",
  run_in_background: true,
});
const woken = (status: string, id = "a-1"): Record<string, unknown> =>
  said(
    [
      {
        type: "text",
        text: `Background agent finished: Say hello\nagent_id: ${id}\nagent: general\nstatus: ${status}\n\n${REPORT}`,
      },
    ],
    `background-agent:${id}`,
    { isMeta: true },
  );

describe("a sub-agent of Command Code in the background", () => {
  const stateIn = (...entries: Record<string, unknown>[]) => {
    const [view] = callsOf(...entries).map((call) => call.view);
    return view?.kind === "agent" ? [view.background, view.state, view.summary] : undefined;
  };

  it("works on after its call was answered, until the message that says how it ended", () => {
    const started = [person("Go"), launch, answered(LAUNCHED), reply("Started.")];
    assert.deepEqual(stateIn(...started), [true, "running", null]);
    assert.deepEqual(stateIn(...started, woken("completed")), [true, "done", "Hi three."]);
    assert.deepEqual(stateIn(...started, woken("failed")), [true, "failed", "Hi three."]);
    assert.deepEqual(stateIn(...started, woken("completed", "a-2")), [true, "running", null]);
    assert.equal(saidIn(turnsOf(...started, woken("completed"))).length, 1);
  });

  it("is over too once the agent asked for its result", () => {
    const told = (status: string) =>
      answered(`agent_id: a-1\nagent: general\ndescription: Say hello\nstatus: ${status}\n\n${REPORT}`, "c2");
    const waited = [launch, answered(LAUNCHED), asked("agent_output", { agent_id: "a-1" }, "c2")];
    assert.deepEqual(stateIn(...waited, told("running")), [true, "running", null]);
    assert.deepEqual(stateIn(...waited, told("completed")), [true, "done", "Hi three."]);
    assert.deepEqual(stateIn(...waited, told("killed")), [true, "failed", "Hi three."]);
  });

  it("is the same whether its end arrives after or with the rest", () => {
    const lines = linesOfFile(written(launch, answered(LAUNCHED), woken("completed")));
    const source = new CommandCodeConversation();
    source.reset(lines.slice(0, 2));
    source.turns();
    source.append(lines.slice(2));
    assert.deepEqual(callsIn(source.turns()), callsIn(drawnOf(lines)));
  });
});
