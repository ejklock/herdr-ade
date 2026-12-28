// The bubble of a person's message, whose text can be selected and reads as it was typed.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { drawn, layout, listTerminals, resetBench, transcript } from "./bench-mounted.ts";
import { argOf, begin, every, freshTerminal, idOf, opened, quiet } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";

afterEach(resetBench);

/** A turn whose person typed the text. */
function typed(text: string) {
  const [person, ...rest] = longTranscript(1);
  assert.ok(person !== undefined);
  const record = JSON.parse(person.text) as { message: { content: string } };
  record.message.content = text;
  const written = JSON.stringify(record);
  return [{ start: person.start, end: person.start + Buffer.byteLength(written) + 1, text: written }, ...rest];
}

/** The bubble the chat draws for a message in a look. */
async function bubbleOf(text: string, look: "terminal" | "cards"): Promise<ElementNode> {
  layout.options = { conversation_look: look };
  const terminal = freshTerminal();
  listTerminals([terminal], "idle");
  transcript.lines = typed(text);
  const chat = await opened(begin(terminal));
  await quiet(chat);
  const bubble = findNode(drawn(chat.view, chat.cx), (node) => /^person-(?!text)/.test(String(idOf(node))));
  assert.ok(bubble !== undefined, "no bubble is drawn");
  return bubble;
}

describe("a person's message", () => {
  for (const look of ["terminal", "cards"] as const)
    it(`can be selected and shows its marks as typed, in the ${look} look`, async () => {
      const bubble = await bubbleOf("Fix *this* <b>\n  in `a.ts`", look);
      const [text, ...others] = every(bubble, (node) => node.tag === "TextView");
      assert.deepEqual(others, []);
      assert.equal(text?.args?.[1], "Fix \\*this\\* \\<b\\>\\\n&#32; in \\`a\\.ts\\`");
      assert.equal(argOf(text, "selectable"), true);
      assert.equal(argOf(text, "raw_html"), false);
      assert.notEqual(argOf(text, "text_color"), undefined);
    });

  it("takes its width from the text itself, at no height, and not from the selectable one", async () => {
    const typedText = "Fix this\n  and that";
    const bubble = await bubbleOf(typedText, "terminal");
    const [width] = every(bubble, (node) => node.children.includes(typedText));
    assert.ok(width !== undefined, "nothing holds the text as typed");
    assert.deepEqual([argOf(width, "h"), argOf(width, "text_size")], [0, 14]);
    const [text] = every(bubble, (node) => node.tag === "TextView");
    assert.ok(text?.calls.some(({ name }) => name === "w_full"));
  });

  it("is in the same colors in both looks, which its selected text reads on", async () => {
    const colors = async (look: "terminal" | "cards"): Promise<unknown[]> => {
      const bubble = await bubbleOf("Fix this", look);
      const [text] = every(bubble, (node) => node.tag === "TextView");
      assert.ok(text !== undefined);
      return [argOf(bubble, "bg"), argOf(text, "text_color")];
    };
    assert.deepEqual(await colors("cards"), await colors("terminal"));
  });
});
