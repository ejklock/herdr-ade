import { checkConversation } from "@herdr-ade/agent-kit/contract";
import { HermesConversation } from "#hermes/conversation.ts";
import { line, person, recorded, reply } from "./lines.ts";

checkConversation({
  name: "Hermes",
  make: (options) => new HermesConversation(options),
  first: [person(1, "first"), reply(2, "reply one")],
  second: [person(3, "second"), reply(4, "reply two")],
  noise: (from) => ["", "not json", "42", "null", "[]", '{"role":'].map((text, index) => line(text, from + index)),
  sessions: { "every tool": recorded("tools.jsonl"), "asked about": recorded("asked.jsonl") },
});
