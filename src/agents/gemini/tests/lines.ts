// Lines as Gemini CLI writes them, for the tests that need a conversation the recorded ones do not hold.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine, Turn, TurnItem } from "@herdr-ade/agent-port";
import { GeminiConversation } from "#gemini/conversation.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

export const recorded = (name: string): FollowLine[] =>
  linesOfFile(readFileSync(join(FIXTURES, name), "utf8").split("\n").slice(0, -1));

export const message = (id: string, type: string, rest: object): string =>
  JSON.stringify({ id, timestamp: "2026-12-27T15:00:00.000Z", type, ...rest });
export const person = (id: string, text: string): string => message(id, "user", { content: [{ text }] });
export const reply = (id: string, content: unknown): string => message(id, "gemini", { content });
export const calling = (id: string, ...toolCalls: object[]): string =>
  message(id, "gemini", { content: "", toolCalls });

/** What follows each message that was said. */
export const SAID = JSON.stringify({ $set: { lastUpdated: "2026-12-27T15:00:00.000Z" } });
export const PATCH = JSON.stringify({ $patch: { updates: [], removeIds: ["p1"], orderIds: [] } });
export const rewindTo = (id: string): string => JSON.stringify({ $rewindTo: id });

/** Messages that were said, each with the line that says so. */
export const said = (...messages: string[]): string[] => messages.flatMap((text) => [text, SAID]);

export const drawnOf = (lines: readonly FollowLine[]): readonly Turn[] => {
  const source = new GeminiConversation();
  source.reset(lines);
  return source.turns();
};

export const itemsOf = (...texts: string[]): readonly TurnItem[] =>
  drawnOf(linesOfFile(texts)).flatMap(({ items }) => items);

/** What was said, by whom, and the kind of everything else. */
export const saidIn = (turns: readonly Turn[]): string[][] =>
  turns.map(({ items }) =>
    items.map((item) => {
      if (item.kind === "notice") return item.reason;
      if (item.kind === "tool-call") return item.name;
      return item.body.map((part) => (part.kind === "text" ? part.text : "")).join("");
    }),
  );
