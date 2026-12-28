// Lines as Command Code writes them, for the tests that need a conversation the recorded ones do not hold.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine, ToolCallItem, ToolView, Turn, TurnItem } from "@herdr-ade/agent-port";
import { CommandCodeConversation } from "#command-code/conversation.ts";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

export const recorded = (name: string): FollowLine[] =>
  linesOfFile(readFileSync(join(FIXTURES, name), "utf8").split("\n").slice(0, -1));

/** What an entry holds beside its id and its place in the tree. */
export type Told = Record<string, unknown>;

const TIME = "2026-12-28T07:13:21.909Z";

/** Entries, each the next of the one before it: `e0`, `e1` and so on. */
export const written = (...entries: Told[]): string[] =>
  entries.map((entry, index) =>
    JSON.stringify({
      type: "message",
      id: `e${index}`,
      parentId: index === 0 ? null : `e${index - 1}`,
      timestamp: TIME,
      ...entry,
    }),
  );

export const said = (content: unknown, source?: string, more: Told = {}): Told => ({
  message: { role: "user", content, meta: { ...(source === undefined ? {} : { source }), ...more } },
});
export const person = (text: string, source = "user"): Told => said([{ type: "text", text }], source);
export const answer = (content: unknown, more: Told = {}): Told => ({
  message: { role: "assistant", content, meta: { source: "model" } },
  ...more,
});
export const reply = (text: string, more: Told = {}): Told => answer([{ type: "text", text }], more);
export const asked = (name: string, input: unknown, id = "c1"): Told => answer([{ type: "tool_use", id, name, input }]);
export const answered = (text: string, id = "c1"): Told =>
  said([{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }] }], "tool");

export const drawnOf = (lines: readonly FollowLine[]): readonly Turn[] => {
  const source = new CommandCodeConversation();
  source.reset(lines);
  return source.turns();
};

export const turnsOf = (...entries: Told[]): readonly Turn[] => drawnOf(linesOfFile(written(...entries)));

export const callsIn = (turns: readonly Turn[]): ToolCallItem[] =>
  turns.flatMap(({ items }) => items.flatMap((item: TurnItem) => (item.kind === "tool-call" ? [item] : [])));

export const callsOf = (...entries: Told[]): ToolCallItem[] => callsIn(turnsOf(...entries));

/** The view of a call and of the text that answered it. */
export const viewOf = (name: string, input: unknown, text?: string): ToolView | undefined =>
  callsOf(asked(name, input), ...(text === undefined ? [] : [answered(text)]))[0]?.view;

/** The calls of the recorded turns of a file, by what the person said in them. */
export const recordedCalls = (file: string, text: string): ToolCallItem[] =>
  callsIn(drawnOf(recorded(file)).filter(({ items }) => JSON.stringify(items[0]).includes(`"${text}"`)));

/** What was said, by whom, and the name of everything else. */
export const saidIn = (turns: readonly Turn[]): string[][] =>
  turns.map(({ items }) =>
    items.map((item) => {
      if (item.kind === "notice") return item.reason;
      if (item.kind === "tool-call") return item.name;
      const text = item.body.map((part) => (part.kind === "text" ? part.text : "")).join("");
      return item.kind === "person" ? `> ${text}` : text;
    }),
  );
