// Messages as Crush's reader gives them, for the tests that need a conversation the recorded ones do not hold.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FollowLine, ToolCallItem, ToolView, Turn, TurnItem } from "@herdr-ade/agent-port";
import { CrushConversation } from "#crush/conversation.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** A line starts at the number of its message's row. */
export const line = (text: string, seq: number): FollowLine => ({ start: seq, end: seq + 1, text });

export const recorded = (name: string): FollowLine[] =>
  readFileSync(join(FIXTURES, name), "utf8")
    .split("\n")
    .slice(0, -1)
    .map((text) => {
      const { seq, line: record } = JSON.parse(text);
      return line(JSON.stringify(record), seq);
    });

type Part = readonly [type: string, data: object];

export const message = (role: string, seq: number, parts: readonly Part[], more: object = {}): FollowLine =>
  line(
    JSON.stringify({
      id: `m${seq}`,
      role,
      at: 1000 + seq,
      model: role === "assistant" ? "a-model" : "",
      summary: false,
      session: { prompt: 0, completion: 0, cost: 0 },
      parts: parts.map(([type, data]) => ({ type, data })),
      ...more,
    }),
    seq,
  );

export const text = (value: string): Part => ["text", { text: value }];
export const finish = (reason: string, more: object = {}): Part => ["finish", { reason, time: 0, ...more }];

export const person = (seq: number, said: string): FollowLine => message("user", seq, [text(said), finish("stop")]);
export const reply = (seq: number, said: string, more?: object): FollowLine =>
  message("assistant", seq, [text(said), finish("end_turn")], more);
export const asked = (seq: number, name: string, input: unknown, id = "c1"): FollowLine =>
  message("assistant", seq, [["tool_call", { id, name, input, finished: true }], finish("tool_use")]);
export const answered = (seq: number, content: unknown, more: object = {}, id = "c1"): FollowLine =>
  message("tool", seq, [["tool_result", { tool_call_id: id, content, is_error: false, metadata: "", ...more }]]);
/** The message in which Crush tells the model what a sub-agent, or a command in the background, ended with. */
export const reported = (seq: number, report: object): FollowLine =>
  message("user", seq, [["sub_agent_report", report], finish("stop")]);
export const ranByHand = (seq: number, ran: object): FollowLine =>
  message("user", seq, [["shell_command", ran], finish("stop")]);

export const drawnOf = (lines: readonly FollowLine[]): readonly Turn[] => {
  const source = new CrushConversation();
  source.reset(lines);
  return source.turns();
};

export const callsIn = (items: readonly TurnItem[]): ToolCallItem[] =>
  items.flatMap((item) => (item.kind === "tool-call" ? [item] : []));

/** The view of the only call of some messages. */
export const viewOf = (...lines: FollowLine[]): ToolView | undefined =>
  callsIn(drawnOf([person(1, "one"), ...lines]).flatMap(({ items }) => items))[0]?.view;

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
