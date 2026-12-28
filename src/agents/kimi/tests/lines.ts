// Lines as Kimi Code writes them, for the tests that need a conversation the recorded ones do not hold.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine, ToolCallItem, ToolView, Turn, TurnItem } from "@herdr-ade/agent-port";
import { KimiConversation } from "#kimi/conversation.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

export const recorded = (name: string): FollowLine[] =>
  linesOfFile(readFileSync(join(FIXTURES, name), "utf8").split("\n").slice(0, -1));

export const line = (type: string, told: object = {}, time = 1798421632002): string =>
  JSON.stringify({ type, agentId: "main", ...told, time });
export const event = (type: string, told: object = {}, time?: number): string =>
  line("context.append_loop_event", { event: { type, turnId: "0", step: 1, ...told } }, time);
export const said = (content: unknown, origin: object | undefined = { kind: "user" }, time?: number): string =>
  line("context.append_message", { message: { role: "user", content, toolCalls: [], origin } }, time);
export const person = (text: string, time?: number): string => said([{ type: "text", text }], undefined, time);
export const reply = (text: string, time?: number): string =>
  event("content.part", { block: 0, part: { type: "text", text } }, time);
export const asked = (name: string, args: unknown, toolCallId = "c1", display?: object): string =>
  event("tool.call", { toolCallId, name, args, display });
export const ended = (output: unknown, more: object = {}, toolCallId = "c1"): string =>
  event("tool.result", { toolCallId, result: { output, ...more } });
export const over = (reason = "completed", more: object = {}, time?: number): string =>
  line("turn.ended", { turnId: 0, reason, ...more }, time);

/** The question whether a call may be made, and the answer. */
export const requested = (toolName: string, display: object, toolCallId = "c1"): string =>
  line("interaction.request", { id: "a1", kind: "approval", toolCallId, request: { toolCallId, toolName, display } });
export const permitted = (decision: string, toolCallId = "c1"): string =>
  line("permission.record_approval_result", { toolCallId, result: { decision } });

export const drawnOf = (lines: readonly FollowLine[]): readonly Turn[] => {
  const source = new KimiConversation();
  source.reset(lines);
  return source.turns();
};

export const callsIn = (items: readonly TurnItem[]): ToolCallItem[] =>
  items.flatMap((item) => (item.kind === "tool-call" ? [item] : []));

export const callsOf = (...texts: string[]): ToolCallItem[] =>
  callsIn(drawnOf(linesOfFile(texts)).flatMap(({ items }) => items));

/** The view of the only call of some lines. */
export const viewOf = (...texts: string[]): ToolView | undefined => callsOf(...texts)[0]?.view;

/** The calls of the recorded turns of a file, by what the person said in them. */
export const recordedCalls = (file: string, text: string): ToolCallItem[] =>
  drawnOf(recorded(file))
    .filter(({ items }) => JSON.stringify(items[0]).includes(`"${text}"`))
    .flatMap(({ items }) => callsIn(items));

/** What was said, by whom, and the name of everything else. */
export const saidIn = (turns: readonly Turn[]): string[][] =>
  turns.map(({ items }) =>
    items.map((item) => {
      if (item.kind === "notice") return item.reason;
      if (item.kind === "tool-call") return item.name;
      return item.body.map((part) => (part.kind === "text" ? part.text : "")).join("");
    }),
  );
