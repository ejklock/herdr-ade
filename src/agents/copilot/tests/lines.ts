// Lines as Copilot CLI writes them, for the tests that need a conversation the recorded ones do not hold.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine, ToolCallItem, ToolView, Turn, TurnItem } from "@herdr-ade/agent-port";
import { CopilotConversation } from "#copilot/conversation.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

export const recorded = (name: string): FollowLine[] =>
  linesOfFile(readFileSync(join(FIXTURES, name), "utf8").split("\n").slice(0, -1));

export const event = (type: string, data: object, rest: object = {}): string =>
  JSON.stringify({ type, data, id: "e", timestamp: "2026-12-27T15:00:00.000Z", parentId: null, ...rest });
export const person = (content: string, rest: object = {}): string => event("user.message", { content, ...rest });
export const reply = (content: string, ...toolRequests: object[]): string =>
  event("assistant.message", { content, toolRequests });
export const asked = (name: string, args: unknown, toolCallId = "c1"): string =>
  reply("", { toolCallId, name, arguments: args });
export const ended = (data: object, toolCallId = "c1"): string =>
  event("tool.execution_complete", { toolCallId, success: true, ...data });
export const permission = (kind: string, toolCallId = "c1"): string =>
  event("permission.completed", { toolCallId, result: { kind } });
export const answered = (response: object, toolCallId = "c1"): string =>
  event("human_response.recorded", { toolCallId, response });
export const STOPPED = event("abort", { reason: "user_initiated" });

export const drawnOf = (lines: readonly FollowLine[]): readonly Turn[] => {
  const source = new CopilotConversation();
  source.reset(lines);
  return source.turns();
};

export const callsIn = (items: readonly TurnItem[]): ToolCallItem[] =>
  items.flatMap((item) => (item.kind === "tool-call" ? [item] : []));

export const callsOf = (...texts: string[]): ToolCallItem[] =>
  callsIn(drawnOf(linesOfFile(texts)).flatMap(({ items }) => items));

/** The view of the only call of some lines. */
export const viewOf = (...texts: string[]): ToolView | undefined => callsOf(...texts)[0]?.view;

/** The views of a recorded turn, by what the person said. */
export const recordedViews = (file: string, said: string): ToolView[] => {
  const turn = drawnOf(recorded(file)).find(({ items }) => JSON.stringify(items[0]).includes(`"${said}"`));
  return callsIn(turn?.items ?? []).map(({ view }) => view);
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
