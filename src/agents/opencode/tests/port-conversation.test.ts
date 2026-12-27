import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkConversation } from "@herdr-ade/agent-kit/contract";
import type { FollowLine } from "@herdr-ade/agent-port";
import { OpenCodeConversation } from "#opencode/conversation.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** A line starts at its message's position in the session. */
const line = (text: string, seq: number): FollowLine => ({ start: seq, end: seq + 1, text });
const session = (name: string): FollowLine[] =>
  readFileSync(join(FIXTURES, name), "utf8")
    .split("\n")
    .slice(0, -1)
    .map((text) => line(text, JSON.parse(text).seq));

const message = (type: string, seq: number, data: object, parts: object[] = []): FollowLine =>
  line(JSON.stringify({ id: `msg_${seq}`, type, seq, data: { time: { created: 1000 * seq }, ...data }, parts }), seq);
const say = (text: string) => [{ ordinal: 0, data: { type: "text", text } }];

const lines = [
  message("user", 1, { text: "first" }),
  message("assistant", 2, {}, say("reply one")),
  message("idle", 3, {}),
  message("user", 4, { text: "second" }),
  message("assistant", 5, {}, say("reply two")),
  message("idle", 6, {}),
];

checkConversation({
  name: "OpenCode",
  make: (options) => new OpenCodeConversation(options),
  first: lines.slice(0, 3),
  second: lines.slice(3),
  noise: (from) => ["", "not json", "42", "null", "[]", '{"type":'].map((text, index) => line(text, from + index)),
  sessions: {
    "every tool": session("every-tool.jsonl"),
    "a sub-agent's own": session("sub-agent.jsonl"),
  },
});
