// What a selection in the messages outlives: a draw with more in it than the one before. Herdr knows a text from one draw to
// the next by the ids of the elements around it, and one it does not find again loses its selection.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ElementNode } from "@herdr-ade/view-program/testing";
import { drawn, resetBench, subAgentTranscript } from "./bench-mounted.ts";
import { idOf, openChat, quiet, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { withSubAgentOpen } from "./sub-agent-driver.ts";

afterEach(resetBench);

/**
 * What makes Herdr 0.1.21 give an element with no id one of its own, which is its place in the draw: anything drawn before
 * it moves that.
 */
const TAKES_AN_ID =
  /^(on_(?!window_)|track_focus$|key_context$|tooltip$|tab_|role$|aria_|drag_paths$|active$|focus$|overflow_\w*scroll)/;

const isText = (node: ElementNode): boolean => node.calls.some(({ name }) => name === "selectable");

/** The elements around each text that can be selected, from the root down. */
function aroundTexts(node: ElementNode, around: readonly ElementNode[] = []): (readonly ElementNode[])[] {
  if (isText(node)) return [around];
  return node.children.flatMap((child) => (typeof child === "string" ? [] : aroundTexts(child, [...around, node])));
}

/** The calls of the elements around a text that make them take an id, for those that name none. */
const unnamed = (around: readonly ElementNode[]): string[] =>
  around
    .filter((node) => idOf(node) === undefined)
    .flatMap(({ calls }) => calls.map(({ name }) => name).filter((name) => TAKES_AN_ID.test(name)));

const VIEWS: readonly (readonly [string, () => Promise<Chat>])[] = [
  ["the main conversation", () => openChat()],
  ["a sub-agent's conversation in the chat", () => withSubAgentOpen("chat")],
  ["a sub-agent's conversation in its pane", () => withSubAgentOpen("pane")],
];

describe("a selection stays while more arrives, as every element around a text that Herdr names has an id", () => {
  for (const [name, open] of VIEWS) {
    it(`in ${name}`, async () => {
      subAgentTranscript.lines = longTranscript(1);
      const chat = await open();
      await quiet(chat);
      const texts = aroundTexts(drawn(chat.view, chat.cx));
      assert.ok(texts.length > 0, "no text that can be selected is drawn");
      assert.deepEqual(texts.flatMap(unnamed), []);
    });
  }
});
