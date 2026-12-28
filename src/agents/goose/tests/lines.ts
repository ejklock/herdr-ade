// Messages as goose's reader gives them, for the tests that need a conversation the recorded ones do not hold.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FollowLine, ToolCallItem, ToolView, Turn, TurnItem } from "@herdr-ade/agent-port";
import { GooseConversation } from "#goose/conversation.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** A line starts at its message's number in the session. */
export const line = (text: string, seq: number): FollowLine => ({ start: seq, end: seq + 1, text });

export const recorded = (name: string): FollowLine[] =>
  readFileSync(join(FIXTURES, name), "utf8")
    .split("\n")
    .slice(0, -1)
    .map((text) => {
      const { seq, line: record } = JSON.parse(text);
      return line(JSON.stringify(record), seq);
    });

export const message = (role: string, seq: number, content: unknown, metadata: object = {}): FollowLine =>
  line(
    JSON.stringify({ id: `m${seq}`, role, at: 1000 + seq, content, metadata: { userVisible: true, ...metadata } }),
    seq,
  );
const text = (value: string) => ({ type: "text", text: value });

export const person = (seq: number, said: string): FollowLine => message("user", seq, [text(said)]);
export const reply = (seq: number, said: string, metadata?: object): FollowLine =>
  message("assistant", seq, [text(said)], metadata);
export const asked = (seq: number, name: string, input: unknown, id = "c1"): FollowLine =>
  message("assistant", seq, [
    { type: "toolRequest", id, toolCall: { status: "success", value: { name, arguments: input } } },
  ]);
export const answered = (seq: number, said: string, more: object = {}, id = "c1"): FollowLine =>
  message("user", seq, [
    { type: "toolResponse", id, toolResult: { status: "success", value: { content: [text(said)], ...more } } },
  ]);
/** The message in which goose tells the model how a sub-agent ended. */
export const agentEnded = (seq: number, said: string, ends: object): FollowLine =>
  message("user", seq, [text(said)], { userVisible: false, operations: { foreground_subagent: ends } });

export const drawnOf = (lines: readonly FollowLine[]): readonly Turn[] => {
  const source = new GooseConversation();
  source.reset(lines);
  return source.turns();
};

export const callsIn = (items: readonly TurnItem[]): ToolCallItem[] =>
  items.flatMap((item) => (item.kind === "tool-call" ? [item] : []));

export const callsOf = (lines: readonly FollowLine[]): ToolCallItem[] =>
  callsIn(drawnOf(lines).flatMap(({ items }) => items));

/** The view of the only call of some messages. */
export const viewOf = (...lines: FollowLine[]): ToolView | undefined => callsOf([person(1, "one"), ...lines])[0]?.view;

/** The views of the calls of the recorded turns in which the person said something. */
export const recordedViews = (file: string, said: string): ToolView[] =>
  drawnOf(recorded(file))
    .filter(({ items }) => JSON.stringify(items[0]).includes(`"${said}"`))
    .flatMap(({ items }) => callsIn(items).map(({ view }) => view));

/** What was said, and the name of everything else. */
export const saidIn = (turns: readonly Turn[]): string[][] =>
  turns.map(({ items }) =>
    items.map((item) => {
      if (item.kind === "notice") return item.reason;
      if (item.kind === "tool-call") return item.name;
      return item.body.map((part) => (part.kind === "text" ? part.text : "")).join("");
    }),
  );
