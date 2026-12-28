import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkConversation, linesOfFile } from "@herdr-ade/agent-kit/contract";
import { PiConversation } from "#pi/transcript.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const session = (name: string) => linesOfFile(readFileSync(join(FIXTURES, name), "utf8").split("\n").slice(0, -1));

const entry = (id: string, parentId: string | null, second: number, message: object) =>
  JSON.stringify({ type: "message", id, parentId, timestamp: `2026-12-19T02:00:0${second}.000Z`, message });
const say = (text: string) => ({ role: "assistant", content: [{ type: "text", text }], stopReason: "stop" });

const lines = linesOfFile([
  entry("u1", null, 0, { role: "user", content: "first" }),
  entry("a1", "u1", 1, say("reply one")),
  entry("u2", "a1", 2, { role: "user", content: "second" }),
  entry("a2", "u2", 3, say("reply two")),
]);

checkConversation({
  name: "Pi",
  make: (options) => new PiConversation(options),
  first: lines.slice(0, 2),
  second: lines.slice(2),
  noise: (from) => linesOfFile(["", "not json", "42", "null", "[]", '{"type":'], from),
  sessions: {
    "a turn with no tool": session("plain.jsonl"),
    edits: session("edit.jsonl"),
    "a session resumed": session("bash-resumed.jsonl"),
    "a session of PiG": session("pig.jsonl"),
    "a session of oh-my-pi": session("oh-my-pi.jsonl"),
    "a session of oh-my-pi cleared": session("oh-my-pi-cleared.jsonl"),
    "a session of Prime": session("prime.jsonl"),
  },
});
