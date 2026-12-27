import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkConversation, linesOfFile } from "@herdr-ade/agent-kit/contract";
import { ClaudeCodeConversation } from "#claude-code/transcript.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const session = (name: string) => linesOfFile(readFileSync(join(FIXTURES, name), "utf8").split("\n").slice(0, -1));

const record = (type: string, uuid: string, parent: string | null, second: number, message: object) =>
  JSON.stringify({
    type,
    uuid,
    parentUuid: parent,
    isSidechain: false,
    timestamp: `2026-12-17T10:00:0${second}.000Z`,
    message,
  });
const say = (id: string, text: string) => ({
  id,
  role: "assistant",
  content: [{ type: "text", text }],
  stop_reason: "end_turn",
});

const lines = linesOfFile([
  record("user", "u1", null, 0, { role: "user", content: "first" }),
  record("assistant", "a1", "u1", 1, say("m1", "reply one")),
  record("user", "u2", "a1", 2, { role: "user", content: "second" }),
  record("assistant", "a2", "u2", 3, say("m2", "reply two")),
]);

checkConversation({
  name: "Claude Code",
  make: (options) => new ClaudeCodeConversation(options),
  first: lines.slice(0, 2),
  second: lines.slice(2),
  noise: (from) => linesOfFile(["", "not json", "42", "null", "[]", '{"type":'], from),
  sessions: {
    "a turn with a tool": session("harness-turn.jsonl"),
    "sub-agents in the background": session("harness-subagents.jsonl"),
    "parallel calls": session("parallel-tools.jsonl"),
    "a compaction": session("compaction.jsonl"),
    branches: session("branches.jsonl"),
  },
});
