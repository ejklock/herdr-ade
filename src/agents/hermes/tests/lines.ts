// Messages as Hermes' reader gives them, for the tests that need a conversation the recorded ones do not hold.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FollowLine, ToolCallItem, ToolView, Turn, TurnItem } from "@herdr-ade/agent-port";
import { HermesConversation } from "#hermes/conversation.ts";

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

const NOT_SPENT = { model: "a-model", input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: null };

export const message = (role: string, seq: number, content: unknown, more: object = {}): FollowLine =>
  line(
    JSON.stringify({
      role,
      at: 1000 + seq,
      finish: null,
      kind: null,
      note: null,
      summary: false,
      session: NOT_SPENT,
      callId: null,
      tool: null,
      calls: [],
      content,
      ...more,
    }),
    seq,
  );

export const person = (seq: number, said: string, kind: string | null = null): FollowLine =>
  message("user", seq, said, { kind });
export const reply = (seq: number, said: string, more: object = {}): FollowLine =>
  message("assistant", seq, said, { finish: "stop", ...more });
export const asked = (seq: number, name: string, input: unknown, id = "c1"): FollowLine =>
  message("assistant", seq, "", { finish: "tool_calls", calls: [{ id, name, input }] });
export const answered = (seq: number, content: unknown, id = "c1"): FollowLine =>
  message("tool", seq, content, { callId: id });

/** The message in which Hermes tells the model how the sub-agents of a call ended, each by its status and its last words. */
export const reported = (
  seq: number,
  delegation: string,
  ...tasks: (readonly [status: string, said: string])[]
): FollowLine => {
  const told = tasks.map(
    ([status, said], index) =>
      `--- ✓ TASK ${index + 1}/${tasks.length}: Look  (status=${status}, api_calls=1, 0.83s) ---\n${said}\nFull live transcript: /a/task-${index}.log`,
  );
  return message("user", seq, `[ASYNC DELEGATION BATCH COMPLETE — ${delegation}]\nRole: leaf\n\n${told.join("\n\n")}`, {
    kind: "async_delegation_complete",
    note: { submission_id: JSON.stringify(["async_delegation", delegation, ""]) },
  });
};

export const drawnOf = (lines: readonly FollowLine[]): readonly Turn[] => {
  const source = new HermesConversation();
  source.reset(lines);
  return source.turns();
};

export const callsIn = (items: readonly TurnItem[]): ToolCallItem[] =>
  items.flatMap((item) => (item.kind === "tool-call" ? [item] : []));

/** The view of the only call of some messages. */
export const viewOf = (...lines: FollowLine[]): ToolView | undefined =>
  callsIn(drawnOf([person(1, "one"), ...lines]).flatMap(({ items }) => items))[0]?.view;

/** The calls of the recorded turns in which the person said something. */
export const recordedCalls = (file: string, said: string): ToolCallItem[] =>
  drawnOf(recorded(file))
    .filter(({ items }) => JSON.stringify(items[0]).includes(`"${said}"`))
    .flatMap(({ items }) => callsIn(items));

export const recordedViews = (file: string, said: string): ToolView[] =>
  recordedCalls(file, said).map(({ view }) => view);

/** What was said, and the name of everything else. */
export const saidIn = (turns: readonly Turn[]): string[][] =>
  turns.map(({ items }) =>
    items.map((item) => {
      if (item.kind === "notice") return item.reason;
      if (item.kind === "tool-call") return item.name;
      return item.body.map((part) => (part.kind === "text" ? part.text : "")).join("");
    }),
  );
