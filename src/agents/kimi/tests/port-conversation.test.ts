import { checkConversation, linesOfFile } from "@herdr-ade/agent-kit/contract";
import { KimiConversation } from "#kimi/conversation.ts";
import { asked, ended, line, over, permitted, person, recorded, reply, requested } from "./lines.ts";

const lines = linesOfFile([person("first"), reply("reply one"), over(), person("second"), reply("reply two"), over()]);

/** Calls told of long after they were asked, and never. */
const late = linesOfFile([
  person("one"),
  requested("Bash", { kind: "command", command: "a" }, "c1"),
  asked("Bash", { command: "b" }, "c2"),
  person("two"),
  permitted("approved", "c1"),
  asked("Bash", { command: "a" }, "c1"),
  ended("x", {}, "c1"),
  over("cancelled"),
  person("three"),
  reply("3"),
]);

checkConversation({
  name: "Kimi Code",
  make: (options) => new KimiConversation(options),
  first: lines.slice(0, 3),
  second: lines.slice(3),
  noise: (from) =>
    linesOfFile(
      ["", "not json", "42", "null", "[]", '{"type":"turn.ended"', '{"type":"context.append_message"}', line("x")],
      from,
    ),
  sessions: {
    "every tool": recorded("tools.jsonl"),
    "what the person was asked": recorded("asked.jsonl"),
    "a plan": recorded("plan.jsonl"),
    "a message taken back": recorded("undone.jsonl"),
    "a compaction": recorded("compact.jsonl"),
    "a message sent on": recorded("steered.jsonl"),
    "calls told of later": late,
  },
});
