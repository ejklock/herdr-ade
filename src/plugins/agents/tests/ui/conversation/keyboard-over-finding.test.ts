// Where the keyboard is while the chat looks for a conversation, which draws the field in its place, and once it shows it.
// The chat's own keyboard is the field's from the search on; one the person took meanwhile stays where it is, also when
// the chat does not know its pane. A chat that cannot tell its conversation has the keyboard on the message that says so. Through the mounted chat view, held at finding for as long as a case needs, with each
// focus event on time and a draw late.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode } from "@herdr-ade/view-program/testing";
import {
  drawn,
  drawnUntil,
  holderOf,
  keyboard,
  layOut,
  layout,
  listTerminals,
  opening,
  resetBench,
  transcript,
} from "./bench-mounted.ts";
import { bound } from "./bench-registry.ts";
import { argOf, begin, fieldOf, freshTerminal, idOf, openChat, quiet, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { hasCard, keyboardOnView, withSubAgentOpen } from "./sub-agent-driver.ts";

const { takeKeyboard } = await import("./bench-events.ts");

const bindsTo = (sessionId: string): void => {
  Object.defineProperty(bound, "sessionId", { configurable: true, writable: true, value: sessionId });
};

afterEach(() => {
  resetBench();
  bindsTo("bench");
});

/** Something else of the window that takes the keyboard from the chat. */
const elsewhere = {};

/** Whether the chat shows no turn of the conversation, with the field in its place. */
const finds = (chat: Chat): boolean => hasCard(chat) && scrolled(chat) === undefined;
const scrolled = (chat: Chat) => findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-scroll");
const shows = (chat: Chat): boolean => scrolled(chat) !== undefined;
const fieldHasKeyboard = (chat: Chat): boolean => keyboard.holder === holderOf(fieldOf(chat));

/** A wait that ends once `open` is called. */
function held(): { readonly promise: Promise<void>; readonly open: () => void } {
  let open = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** The terminal's agent starts another conversation, which the chat finds until what is returned is called. */
async function findingAnother(chat: Chat): Promise<() => Promise<void>> {
  const { promise, open } = held();
  opening.until = promise;
  bound.sessionId = "bench-2";
  transcript.lines = longTranscript(2);
  listTerminals([chat.terminal], "idle", 9);
  await drawnUntil(chat.view, chat.cx, () => finds(chat));
  await quiet(chat);
  return async () => {
    open();
    await drawnUntil(chat.view, chat.cx, () => shows(chat));
    await quiet(chat);
  };
}

const messageOf = (chat: Chat) => findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-message");
const messageHasKeyboard = (chat: Chat): boolean =>
  keyboard.holder !== undefined && argOf(messageOf(chat), "track_focus") === keyboard.holder;

/** A search that ends with no way to tell which conversation the terminal is in, which the chat says until what is returned is called. */
async function cannotTell(chat: Chat): Promise<() => Promise<void>> {
  await findingAnother(chat);
  Object.defineProperty(bound, "sessionId", {
    configurable: true,
    get: () => {
      throw new Error("the bench tells no session");
    },
  });
  listTerminals([chat.terminal], "idle", 10);
  await drawnUntil(chat.view, chat.cx, () => messageOf(chat) !== undefined);
  await quiet(chat);
  return async () => {
    opening.until = undefined;
    bindsTo("bench");
    listTerminals([chat.terminal], "idle", 11);
    await drawnUntil(chat.view, chat.cx, () => shows(chat));
    await quiet(chat);
  };
}

/** A chat at rest whose input field has the keyboard. */
async function typing(): Promise<Chat> {
  const chat = await openChat();
  await quiet(chat);
  assert.ok(fieldHasKeyboard(chat), "the field has no keyboard before the other conversation starts");
  return chat;
}

/** A chat at rest whose sub-agent's view, in place of the pane, has the keyboard. */
async function viewing(): Promise<Chat> {
  const chat = await withSubAgentOpen("pane");
  await quiet(chat);
  assert.ok(keyboardOnView(chat), "the sub-agent's view has no keyboard before the other conversation starts");
  return chat;
}

for (const events of ["on time", "a draw late"] as const) {
  const delayEvents = (): void => {
    keyboard.focusIsLate = events === "a draw late";
  };

  describe(`another conversation is found, with the focus event ${events}`, () => {
    for (const [from, opened] of [
      ["the field", typing],
      ["a sub-agent's view in place of the pane", viewing],
    ] as const) {
      it(`has the keyboard of ${from} in the field during the search and after it`, async () => {
        const chat = await opened();
        delayEvents();
        const show = await findingAnother(chat);
        assert.ok(fieldHasKeyboard(chat), "the field does not have the keyboard during the search");
        await show();
        assert.ok(fieldHasKeyboard(chat), "the field of the conversation found does not have the keyboard");
      });

      it(`leaves the keyboard ${from} had where the person took it meanwhile`, async () => {
        const chat = await opened();
        delayEvents();
        const show = await findingAnother(chat);
        takeKeyboard(elsewhere);
        await quiet(chat);
        await show();
        assert.equal(keyboard.holder, elsewhere);
      });

      it(`takes no keyboard that ${from} had lost before`, async () => {
        const chat = await opened();
        takeKeyboard(elsewhere);
        await quiet(chat);
        delayEvents();
        const show = await findingAnother(chat);
        assert.equal(keyboard.holder, elsewhere, "the field took the keyboard during the search");
        await show();
        assert.equal(keyboard.holder, elsewhere, "the field took the keyboard");
      });
    }

    it("takes the keyboard for a chat that opens before its conversation is found, and keeps it", async () => {
      takeKeyboard(elsewhere);
      const { promise, open } = held();
      opening.until = promise;
      const terminal = freshTerminal();
      listTerminals([terminal], "idle");
      transcript.lines = longTranscript(2);
      const chat = begin(terminal);
      delayEvents();
      layOut(chat.view, chat.cx);
      await quiet(chat);
      assert.ok(finds(chat), "the chat draws no field during the search");
      assert.ok(fieldHasKeyboard(chat), "the chat that opened does not have the keyboard");
      open();
      await drawnUntil(chat.view, chat.cx, () => shows(chat));
      await quiet(chat);
      assert.ok(fieldHasKeyboard(chat), "the field lost the keyboard as the conversation came");
    });

    it("takes no keyboard for a view left long before, when the place of the sub-agents changed", async () => {
      const chat = await viewing();
      delayEvents();
      layout.options = { subagents_view: "chat" };
      await drawnUntil(chat.view, chat.cx, () => hasCard(chat));
      await quiet(chat);
      assert.ok(fieldHasKeyboard(chat), "the field drawn in the view's place did not take its keyboard");
      takeKeyboard(elsewhere);
      await quiet(chat);
      const show = await findingAnother(chat);
      await show();
      assert.equal(keyboard.holder, elsewhere);
    });

    it("has the keyboard of the field on the message that the chat cannot tell, and back in the field after it", async () => {
      const chat = await typing();
      delayEvents();
      const tell = await cannotTell(chat);
      assert.ok(messageHasKeyboard(chat), "the message does not have the keyboard");
      await tell();
      assert.ok(fieldHasKeyboard(chat), "the field of the conversation found does not have the keyboard");
    });

    it("leaves the keyboard where the person took it from the message", async () => {
      const chat = await typing();
      delayEvents();
      const tell = await cannotTell(chat);
      takeKeyboard(elsewhere);
      await quiet(chat);
      await tell();
      assert.equal(keyboard.holder, elsewhere);
    });
  });
}
