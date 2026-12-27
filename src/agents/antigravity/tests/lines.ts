// Lines as Antigravity CLI writes them, for the tests that need a conversation the recorded ones do not hold.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine, ToolCallItem, ToolView, Turn, TurnItem } from "@herdr-ade/agent-port";
import { AntigravityConversation } from "#antigravity/conversation.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

export const recorded = (name: string): FollowLine[] =>
  linesOfFile(readFileSync(join(FIXTURES, name), "utf8").split("\n").slice(0, -1));

export const step = (step_index: number, type: string, told: object = {}, source = "MODEL"): string =>
  JSON.stringify({ step_index, source, type, status: "DONE", created_at: "2026-12-27T20:33:55Z", ...told });
export const person = (index: number, text: string): string =>
  step(
    index,
    "USER_INPUT",
    { content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nNow.\n</ADDITIONAL_METADATA>` },
    "USER_EXPLICIT",
  );
export const reply = (index: number, content: string, more: object = {}): string =>
  step(index, "PLANNER_RESPONSE", { content, ...more });
/** A step of the model that makes calls, each a tool's name and its input. */
export const asked = (index: number, ...calls: [string, unknown][]): string =>
  step(index, "PLANNER_RESPONSE", { tool_calls: calls.map(([name, args]) => ({ name, args })) });
/** The answer to a call: what the tool says below its times. */
export const answered = (index: number, says: string, more: object = {}): string =>
  step(index, "GENERIC", {
    content: `Created At: 2026-12-27T20:33:55Z\nCompleted At: 2026-12-27T20:33:57Z\n${says}`,
    ...more,
  });
/** A message to the model that nobody said. */
export const system = (index: number, content: string): string =>
  step(
    index,
    "SYSTEM_MESSAGE",
    {
      content: `Not actually sent by the user.\n\n<SYSTEM_MESSAGE>\n[Message] sender=system content=${content}\n</SYSTEM_MESSAGE>`,
    },
    "SYSTEM",
  );

export const drawnOf = (lines: readonly FollowLine[]): readonly Turn[] => {
  const source = new AntigravityConversation();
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
