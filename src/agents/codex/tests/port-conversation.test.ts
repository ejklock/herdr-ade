import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkConversation, linesOfFile } from "@herdr-ade/agent-kit/contract";
import { CodexConversation } from "#codex/transcript.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const session = (name: string) => linesOfFile(readFileSync(join(FIXTURES, name), "utf8").split("\n").slice(0, -1));

const event = (second: number, payload: object) =>
  JSON.stringify({ timestamp: `2026-12-27T15:00:0${second}.000Z`, type: "event_msg", payload });
const item = (second: number, type: string, text: string) =>
  event(second, { type: "item_completed", item: { type, id: `${type}-${second}`, content: [{ type: "Text", text }] } });

const lines = linesOfFile([
  item(0, "UserMessage", "first"),
  item(1, "AgentMessage", "reply one"),
  event(2, { type: "task_complete", turn_id: "t1" }),
  item(3, "UserMessage", "second"),
  item(4, "AgentMessage", "reply two"),
  event(5, { type: "task_complete", turn_id: "t2" }),
]);

const legacy = linesOfFile([
  event(0, { type: "user_message", message: "first" }),
  event(1, { type: "agent_message", message: "reply one" }),
  event(2, { type: "task_complete", turn_id: "t1" }),
  event(3, { type: "user_message", message: "second" }),
  event(4, { type: "thread_rolled_back", num_turns: 1 }),
  event(5, { type: "user_message", message: "third" }),
]);

checkConversation({
  name: "Codex",
  make: (options) => new CodexConversation(options),
  first: lines.slice(0, 3),
  second: lines.slice(3),
  noise: (from) => linesOfFile(["", "not json", "42", "null", "[]", '{"type":', '{"type":"event_msg"}'], from),
  sessions: { "every tool": session("tools.jsonl"), "a message taken back": legacy },
});
