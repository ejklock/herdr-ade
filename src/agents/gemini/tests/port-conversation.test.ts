import { checkConversation, linesOfFile } from "@herdr-ade/agent-kit/contract";
import { GeminiConversation } from "#gemini/conversation.ts";
import { PATCH, calling, person, recorded, reply, rewindTo, said } from "./lines.ts";

const lines = linesOfFile(
  said(person("p1", "first"), reply("g1", "reply one"), person("p2", "second"), reply("g2", "reply two")),
);

const call = (status: string) => ({ id: "c1", name: "glob", args: { pattern: "*" }, status });

/** Messages taken back, by one the lines hold and by one they do not, and a call that goes on after a later message. */
const takenBack = linesOfFile([
  ...said(person("p1", "one"), reply("g1", "1"), person("p2", "two"), reply("g2", "2")),
  rewindTo("p2"),
  ...said(
    person("p3", "three"),
    calling("g3", call("scheduled")),
    person("p4", "four"),
    calling("g3", call("success")),
  ),
  rewindTo("nobody"),
  ...said(person("p5", "five"), reply("g5", "5")),
]);

/** The conversation made shorter: the messages kept come a second time, with new ids. */
const shortened = linesOfFile([
  ...said(person("p1", "one"), reply("g1", "1"), person("p2", "two"), reply("g2", "2")),
  person("p9", "two"),
  reply("g9", [{ text: "2" }]),
  PATCH,
  ...said(person("p3", "three"), reply("g3", "3")),
]);

checkConversation({
  name: "Gemini CLI",
  make: (options) => new GeminiConversation(options),
  first: lines.slice(0, 4),
  second: lines.slice(4),
  noise: (from) => linesOfFile(["", "not json", "42", "null", "[]", '{"id":', '{"$set":{}}', '{"id":"x"}'], from),
  sessions: {
    "every tool": recorded("tools.jsonl"),
    "a command the person did not allow": recorded("denied.jsonl"),
    "messages taken back": takenBack,
    "a conversation made shorter": shortened,
  },
});
