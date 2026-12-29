// What a chat draws from its opening until its conversation is found: the header and the input card stand where they stay,
// what is typed is kept, nothing is sent, and a search that lasts says so. Through the mounted chat view, held at finding
// for as long as a case needs.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { drawn, drawnUntil, hcCalls, layOut, listTerminals, opening, resetBench, transcript } from "./bench-mounted.ts";
import { bound } from "./bench-registry.ts";
import {
  begin,
  click,
  enter,
  enterWithModifier,
  fieldOf,
  freshTerminal,
  idOf,
  isDisabled,
  openChat,
  quiet,
  says,
  sends,
  type,
  works,
  type Chat,
} from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";

const SEARCH = "Finding the conversation…";

afterEach(() => {
  resetBench();
  bound.sessionId = "bench";
});

const tree = (chat: Chat): ElementNode => drawn(chat.view, chat.cx);
const holds = (chat: Chat, id: string): boolean => findNode(tree(chat), (node) => idOf(node) === id) !== undefined;

/** A chat that opens and finds its conversation only once what is returned with it is called. */
async function opensSearching(status = "idle"): Promise<{ readonly chat: Chat; readonly find: () => Promise<void> }> {
  let open = (): void => undefined;
  opening.until = new Promise<void>((resolve) => {
    open = resolve;
  });
  const terminal = freshTerminal();
  listTerminals([terminal], status);
  transcript.lines = longTranscript(2);
  const chat = begin(terminal);
  layOut(chat.view, chat.cx);
  await drawnUntil(chat.view, chat.cx, () => holds(chat, "chat-field"));
  return {
    chat,
    find: async () => {
      open();
      await drawnUntil(chat.view, chat.cx, () => holds(chat, "chat-scroll"));
      await quiet(chat);
    },
  };
}

describe("a chat that opens", () => {
  it("draws its header, its message area and its card before the conversation is found, and no message", async () => {
    const { chat, find } = await opensSearching();
    assert.deepEqual(
      ["chat-terminal", "chat-rows", "chat-field", "chat-message", "chat-scroll"].map((id) => holds(chat, id)),
      [true, true, true, false, false],
    );
    await find();
    assert.deepEqual(
      ["chat-terminal", "chat-rows", "chat-field", "chat-message", "chat-scroll"].map((id) => holds(chat, id)),
      [true, true, true, false, true],
    );
  });

  it("says that it searches only when the search lasts", async () => {
    const { chat, find } = await opensSearching();
    assert.equal(says(tree(chat), SEARCH), false);
    await drawnUntil(chat.view, chat.cx, () => says(tree(chat), SEARCH));
    await find();
    assert.equal(says(tree(chat), SEARCH), false);
  });

  it("keeps what is typed during the search, sends none of it, and sends it once it is found", async () => {
    const { chat, find } = await opensSearching();
    type(chat, "hello");
    assert.ok(isDisabled(tree(chat), "Send"), "Send works before the conversation is found");
    enter(chat);
    await quiet(chat);
    assert.deepEqual([sends(), fieldOf(chat).text], [[], "hello"]);
    await find();
    assert.deepEqual([sends(), fieldOf(chat).text], [[], "hello"]);
    click(chat, "Send");
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });

  it("offers no Stop that would do nothing while the agent works", async () => {
    const { chat, find } = await opensSearching("working");
    assert.ok(isDisabled(tree(chat), "Stop"), "Stop works before the conversation is found");
    await find();
    assert.ok(works(tree(chat), "Stop"), "Stop does not work once the conversation is found");
  });

  it("hands a paste that held no text to the agent, as once the conversation is found", async () => {
    const { chat } = await opensSearching();
    fieldOf(chat).handlers.get("paste_other")?.({}, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => hcCalls.some((call) => call[0] === "keys"));
    assert.deepEqual(
      hcCalls.filter((call) => call[0] === "keys"),
      [["keys", chat.terminal, "ctrl+v"]],
    );
  });
});

describe("another conversation is searched for with a message queued", () => {
  it("keeps the message drawn, to edit or remove, and sends it only once the conversation is found", async () => {
    const chat = await openChat("working");
    type(chat, "first");
    enterWithModifier(chat);
    await drawnUntil(chat.view, chat.cx, () => works(tree(chat), "Send now"));
    opening.until = new Promise<void>(() => undefined);
    bound.sessionId = "bench-2";
    listTerminals([chat.terminal], "working", 9);
    await drawnUntil(chat.view, chat.cx, () => !holds(chat, "chat-scroll"));
    assert.deepEqual(
      [
        says(tree(chat), "first"),
        works(tree(chat), "Edit"),
        works(tree(chat), "Remove"),
        isDisabled(tree(chat), "Send now"),
      ],
      [true, true, true, true],
    );
  });
});
