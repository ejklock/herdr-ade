import { checkConversation, linesOfFile } from "@herdr-ade/agent-kit/contract";
import { AntigravityConversation } from "#antigravity/conversation.ts";
import { answered, asked, person, recorded, reply, step, system } from "./lines.ts";

const lines = linesOfFile([person(0, "first"), reply(1, "reply one"), person(2, "second"), reply(3, "reply two")]);

/** Calls answered out of their order, never, and after the person went back. */
const late = linesOfFile([
  person(0, "one"),
  asked(1, ["run_command", { CommandLine: "a" }], ["run_command", { CommandLine: "b" }]),
  answered(3, "Command exited with code 0.\n\nCommand output:\nb", { exit_code: 0 }),
  answered(2, "Command exited with code 0.\n\nCommand output:\na", { exit_code: 0 }),
  reply(4, "1"),
  person(5, "two"),
  asked(6, ["run_command", { CommandLine: "c" }]),
  person(8, "three"),
  reply(9, "3"),
  person(5, "two again"),
  reply(6, "2"),
]);

checkConversation({
  name: "Antigravity",
  make: (options) => new AntigravityConversation(options),
  first: lines.slice(0, 2),
  second: lines.slice(2),
  noise: (from) =>
    linesOfFile(
      [
        "",
        "not json",
        "42",
        "null",
        "[]",
        '{"step_index":',
        '{"step_index":-1,"type":"PLANNER_RESPONSE","content":"x"}',
        '{"type":"PLANNER_RESPONSE","content":"x"}',
        step(900, "SOMETHING_ELSE", { content: "x" }, "SYSTEM"),
        system(901, "x"),
      ],
      from,
    ),
  sessions: {
    "every tool": recorded("tools.jsonl"),
    "what goes on in the background": recorded("background.jsonl"),
    "what the person stopped": recorded("usage.jsonl"),
    "what the person did not allow": recorded("refused.jsonl"),
    "two of a kind at once": recorded("two-at-once.jsonl"),
    "a conversation gone back in": recorded("rewound.jsonl"),
    "a sub-agent's own": recorded("sub-agent.jsonl"),
    "calls answered in any order": late,
  },
});
