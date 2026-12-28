import { checkConversation, linesOfFile } from "@herdr-ade/agent-kit/contract";
import { CommandCodeConversation } from "#command-code/conversation.ts";
import { person, recorded, reply, written } from "./lines.ts";

const lines = linesOfFile(written(person("first"), reply("reply one"), person("second"), reply("reply two")));

checkConversation({
  name: "Command Code",
  make: (options) => new CommandCodeConversation(options),
  first: lines.slice(0, 2),
  second: lines.slice(2),
  noise: (from) =>
    linesOfFile(
      ["", "not json", "42", "null", "[]", '{"type":"message"', '{"type":"message"}', '{"type":"session","id":"x"}'],
      from,
    ),
  sessions: {
    "every tool": recorded("tools.jsonl"),
    "what the person was asked": recorded("asked.jsonl"),
    "a command stopped": recorded("stopped.jsonl"),
    "a session gone back in": recorded("rewound.jsonl"),
    "a compaction": recorded("compact.jsonl"),
  },
});
