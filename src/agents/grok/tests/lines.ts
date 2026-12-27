// Lines as Grok writes them, for the tests that need a conversation the recorded ones do not hold.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine, ToolCallItem, ToolView, Turn, TurnItem } from "@herdr-ade/agent-port";
import { GrokConversation } from "#grok/conversation.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

export const recorded = (name: string): FollowLine[] =>
  linesOfFile(readFileSync(join(FIXTURES, name), "utf8").split("\n").slice(0, -1));

export const update = (sessionUpdate: string, told: object = {}): string =>
  JSON.stringify({
    timestamp: 1798395958,
    timestamp_us: 1798395958221432,
    method: "session/update",
    params: { sessionId: "s", update: { sessionUpdate, ...told } },
  });
export const person = (text: string, promptIndex = 0, meta: object = {}): string =>
  update("user_message_chunk", { content: { type: "text", text }, _meta: { modelId: "m", promptIndex, ...meta } });
export const reply = (text: string): string => update("agent_message_chunk", { content: { type: "text", text } });
export const asked = (name: string, rawInput: unknown, toolCallId = "c1"): string =>
  update("tool_call", { toolCallId, title: name, rawInput, _meta: { "x.ai/tool": { name } } });
export const ended = (rawOutput: unknown, text = "", more: object = {}, toolCallId = "c1"): string =>
  update("tool_call_update", {
    toolCallId,
    status: "completed",
    content: [{ type: "content", content: { type: "text", text } }],
    rawOutput,
    ...more,
  });
export const over = (stop_reason = "end_turn", more: object = {}): string =>
  update("turn_completed", { stop_reason, ...more });

export const drawnOf = (lines: readonly FollowLine[]): readonly Turn[] => {
  const source = new GrokConversation();
  source.reset(lines);
  return source.turns();
};

export const callsIn = (items: readonly TurnItem[]): ToolCallItem[] =>
  items.flatMap((item) => (item.kind === "tool-call" ? [item] : []));

export const callsOf = (...texts: string[]): ToolCallItem[] =>
  callsIn(drawnOf(linesOfFile(texts)).flatMap(({ items }) => items));

/** The view of the only call of some lines. */
export const viewOf = (...texts: string[]): ToolView | undefined => callsOf(...texts)[0]?.view;

/** The calls of a recorded turn, by what the person said. */
export const recordedCalls = (file: string, said: string): ToolCallItem[] => {
  const turn = drawnOf(recorded(file)).find(({ items }) => JSON.stringify(items[0]).includes(`"${said}"`));
  return callsIn(turn?.items ?? []);
};

/** What was said, by whom, and the name of everything else. */
export const saidIn = (turns: readonly Turn[]): string[][] =>
  turns.map(({ items }) =>
    items.map((item) => {
      if (item.kind === "notice") return item.reason;
      if (item.kind === "tool-call") return item.name;
      return item.body.map((part) => (part.kind === "text" ? part.text : "")).join("");
    }),
  );
