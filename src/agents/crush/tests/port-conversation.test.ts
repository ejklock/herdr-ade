import { checkConversation } from "@herdr-ade/agent-kit/contract";
import { CrushConversation } from "#crush/conversation.ts";
import { line, person, recorded, reply } from "./lines.ts";

checkConversation({
  name: "Crush",
  make: (options) => new CrushConversation(options),
  first: [person(1, "first"), reply(2, "reply one")],
  second: [person(3, "second"), reply(4, "reply two")],
  noise: (from) => ["", "not json", "42", "null", "[]", '{"id":'].map((text, index) => line(text, from + index)),
  sessions: { "every tool": recorded("tools.jsonl"), "asked about": recorded("asked.jsonl") },
});
