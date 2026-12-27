import { checkConversation, linesOfFile } from "@herdr-ade/agent-kit/contract";
import { GrokConversation } from "#grok/conversation.ts";
import { asked, ended, over, person, recorded, reply, update } from "./lines.ts";

const lines = linesOfFile([
  person("first", 0),
  reply("reply one"),
  over(),
  person("second", 1),
  reply("reply two"),
  over(),
]);

/** Calls told of long after they were asked, and never. */
const late = linesOfFile([
  person("one", 0),
  asked("run_terminal_command", { command: "a" }, "c1"),
  asked("run_terminal_command", { command: "b" }, "c2"),
  person("two", 1),
  ended({ exit_code: 0 }, "x", {}, "c1"),
  over("cancelled"),
  person("three", 2),
  reply("3"),
]);

checkConversation({
  name: "Grok",
  make: (options) => new GrokConversation(options),
  first: lines.slice(0, 3),
  second: lines.slice(3),
  noise: (from) =>
    linesOfFile(
      ["", "not json", "42", "null", "[]", '{"params":', '{"params":{}}', '{"params":{"update":{}}}', update("x")],
      from,
    ),
  sessions: {
    "every tool": recorded("tools.jsonl"),
    "what the person stopped": recorded("stopped.jsonl"),
    "what the person did not allow": recorded("refused.jsonl"),
    "a plan": recorded("plan.jsonl"),
    "a sub-agent in the background": recorded("background.jsonl"),
    "a conversation gone back in": recorded("rewound.jsonl"),
    "what the person ran": recorded("shell.jsonl"),
    "a conversation too long for the model": recorded("compact.jsonl"),
    "calls told of later": late,
  },
});
