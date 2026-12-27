import { checkConversation, linesOfFile } from "@herdr-ade/agent-kit/contract";
import { CopilotConversation } from "#copilot/conversation.ts";
import { STOPPED, asked, ended, event, permission, person, recorded, reply } from "./lines.ts";

const lines = linesOfFile([person("first"), reply("reply one"), person("second"), reply("reply two")]);

/** Calls told of long after they were asked, and never. */
const late = linesOfFile([
  person("one"),
  asked("bash", { command: "a" }, "c1"),
  asked("bash", { command: "b" }, "c2"),
  person("two"),
  ended({ result: { content: "x" } }, "c1"),
  permission("denied-by-rules", "c2"),
  STOPPED,
  person("three"),
  reply("3"),
]);

checkConversation({
  name: "Copilot CLI",
  make: (options) => new CopilotConversation(options),
  first: lines.slice(0, 2),
  second: lines.slice(2),
  noise: (from) =>
    linesOfFile(["", "not json", "42", "null", "[]", '{"type":', '{"type":"user.message"}', event("x", {})], from),
  sessions: {
    "every tool": recorded("tools.jsonl"),
    "patches of several files": recorded("patches.jsonl"),
    "what the person did not allow": recorded("denied.jsonl"),
    "what the person ran": recorded("by-hand.jsonl"),
    "a conversation gone back in": recorded("rewound.jsonl"),
    "calls told of later": late,
  },
});
