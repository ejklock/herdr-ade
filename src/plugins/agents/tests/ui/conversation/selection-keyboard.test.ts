// Who has the keyboard after the mouse goes down and up on the mounted chat: a selection leaves it with the messages, so
// the copy key finds it there, and a click that selects nothing gives it to what a press anywhere else gives it to.
//
// The bench delivers no mouse event by itself: a test hands each to the handlers in the order the kit calls them, the
// message area's before the root's, after moving the keyboard as Herdr does on a press: to the handle of the text pressed,
// which is none of the chat's, or to the one the area tracks where the press lands beside a text.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import {
  drawn,
  drawnFor,
  drawnUntil,
  fields,
  focus,
  holderOf,
  keyboard,
  listedPanes,
  listTerminals,
  requests,
  resetBench,
  screen,
  hcCalls,
  layout,
} from "./bench-mounted.ts";
import { argOf, escape, fieldOf, idOf, listKey, openChat, quiet, type Chat } from "./card-driver.ts";
import { hasCard, keyboardOnView, subAgentShown, withSubAgentOpen } from "./sub-agent-driver.ts";

const { takeKeyboard } = await import("./bench-events.ts");
const { sendCommand } = await import("./bench-herdr.ts");
const { FocusWatch } = await import("#chat-view/scroll.ts");

afterEach(resetBench);

/** Something else of the window, such as another pane's terminal, that takes the keyboard from the chat. */
const elsewhere = {};

/** The handle of its own that Herdr gives the focus to as a text is pressed, which the chat can neither read nor name. */
const textHandle = {};

/** Where a press in the messages lands, which says what takes the focus. */
type Landing = "on a text" | "beside a text";
const LANDINGS: readonly Landing[] = ["on a text", "beside a text"];

/** How the mouse moved and what was held between its press and its release. */
type Gesture = {
  readonly dx?: number;
  readonly dy?: number;
  readonly clicks?: number;
  readonly shift?: boolean;
};

const CLICK: Gesture = {};
const DRAG: Gesture = { dx: 200 };

const nodeOf = (chat: Chat, id: string): ElementNode | undefined =>
  findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === id);

/** The handle the message area tracks in the frame drawn now; undefined while it tracks none. */
const areaHandle = (chat: Chat): object | undefined =>
  argOf(nodeOf(chat, "chat-rows"), "track_focus") as object | undefined;

/** Hands the mouse event to the listener of the element drawn now; an element that listens to none hears nothing. */
function hear(chat: Chat, id: string, name: string, { clicks = 1, shift = false }: Gesture, at = { x: 0, y: 0 }): void {
  const handler = nodeOf(chat, id)
    ?.calls.find((call) => call.name === name)
    ?.args.at(-1) as ((event: unknown, cx: unknown) => void) | undefined;
  const modifiers = { shift, control: false, alt: false, platform: false, function: false };
  handler?.({ button: "left", click_count: clicks, position: at, modifiers }, chat.cx);
}

/** The press of the gesture on the chat outside the messages. */
const pressOutside = (chat: Chat, gesture: Gesture = CLICK): void => hear(chat, "chat-root", "on_mouse_down", gesture);

/** What a press that lands there gives the focus to; undefined where the area drawn now tracks no handle. */
const handleAt = (chat: Chat, landing: Landing): object | undefined =>
  landing === "on a text" ? textHandle : areaHandle(chat);

/** The press of the gesture in the messages. */
function pressMessages(chat: Chat, gesture: Gesture, landing: Landing = "beside a text"): void {
  const handle = handleAt(chat, landing);
  if (handle !== undefined) takeKeyboard(handle as Record<string, unknown>);
  hear(chat, "chat-rows", "on_mouse_down", gesture);
  pressOutside(chat, gesture);
}

/** The release of the gesture, wherever in the window it ends. */
const release = (chat: Chat, gesture: Gesture): void =>
  hear(chat, "chat-root", "on_window_mouse_up", gesture, { x: gesture.dx ?? 0, y: gesture.dy ?? 0 });

/** The whole gesture on the messages, and the chat drawn until what it asked for has run. */
async function onMessages(chat: Chat, gesture: Gesture, landing?: Landing): Promise<void> {
  pressMessages(chat, gesture, landing);
  release(chat, gesture);
  await quiet(chat);
}

/** Counts the times any of the chat's fields is given the keyboard from now on. */
function countFieldGiven(chat: Chat): () => number {
  const total = (): number => fields.slice(chat.from).reduce((sum, field) => sum + field.focuses, 0);
  const before = total();
  return () => total() - before;
}

const fieldHasKeyboard = (chat: Chat): boolean => keyboard.holder === holderOf(fieldOf(chat));

/** A chat at rest whose keyboard is on the message area. */
async function atRest(): Promise<Chat> {
  const chat = await openChat();
  await quiet(chat);
  takeKeyboard((areaHandle(chat) ?? elsewhere) as Record<string, unknown>);
  await quiet(chat);
  return chat;
}

describe("a selection in the messages leaves the keyboard with the messages", () => {
  it("whose area tracks a focus handle of its own, not the menu's, the pane's or the request card's", async () => {
    const chat = await openChat();
    await quiet(chat);
    const handle = areaHandle(chat);
    assert.ok(handle !== undefined, "the message area tracks no handle");
    const at = (chat.cx.focusHandles as readonly object[]).indexOf(handle);
    assert.ok(at >= 3, `the message area tracks the handle made at ${at}`);
  });

  const selections: readonly (readonly [string, Gesture])[] = [
    ["a drag of 200 px", DRAG],
    ["a movement of exactly 3 px in a straight line", { dx: 3 }],
    ["a diagonal movement of exactly 3 px", { dx: 1.8, dy: 2.4 }],
    ["a double click", { clicks: 2 }],
    ["a triple click", { clicks: 3 }],
    ["a click with Shift", { shift: true }],
    ["a drag released outside the chat", { dx: -900, dy: -400 }],
  ];
  for (const [name, gesture] of selections) {
    it(`after ${name}`, async () => {
      const chat = await atRest();
      const given = countFieldGiven(chat);

      await onMessages(chat, gesture);

      assert.equal(given(), 0, "the field was given the keyboard");
      assert.equal(keyboard.holder, areaHandle(chat));
    });
  }

  it("after a drag that began with the field holding the keyboard", async () => {
    const chat = await openChat();
    await quiet(chat);
    assert.ok(fieldHasKeyboard(chat));
    const given = countFieldGiven(chat);

    await onMessages(chat, DRAG);

    assert.equal(given(), 0, "the field was given the keyboard");
    assert.equal(keyboard.holder, areaHandle(chat));
  });
});

/** A question the agent blocks on, as the request card's adapter reads it from the screen. */
const QUESTION = {
  kind: "question",
  tabs: [{ label: "Parser", answered: false }],
  tab: 0,
  text: "Which parser?",
  multiple: false,
  options: [{ label: "Alpha", chosen: false }],
  ownAnswer: false,
  ownOpen: false,
  same: "parser",
} as const;

/** How many times the chat has read the terminal's screen. */
const screenReads = (): number => hcCalls.filter((call) => call[0] === "read").length;

/** Has the chat's agent block on the question, and draws the chat until it shows the request card. */
async function block(chat: Chat): Promise<void> {
  requests.adapter = { read: (text) => (text === "" ? undefined : JSON.parse(text)), keys: () => [] };
  screen.text = JSON.stringify(QUESTION);
  listTerminals([chat.terminal], "blocked");
  await drawnUntil(
    chat.view,
    chat.cx,
    () => screenReads() >= 2 && nodeOf(chat, "chat-request-keys") !== undefined,
    600,
  );
  await quiet(chat);
}

/** A chat at rest with the request card shown and the keyboard on the message area. */
async function blocked(): Promise<Chat> {
  const chat = await openChat();
  await block(chat);
  takeKeyboard((areaHandle(chat) ?? elsewhere) as Record<string, unknown>);
  await quiet(chat);
  return chat;
}

describe("a plain click in the messages gives the field the keyboard", () => {
  const clicks: readonly (readonly [string, Gesture])[] = [
    ["with no movement", CLICK],
    ["that moved just under 3 px in a straight line", { dx: 2.99 }],
    ["that moved just under 3 px diagonally", { dx: 2.1, dy: 2.1 }],
  ];
  for (const [name, gesture] of clicks) {
    it(`once, at the release of a click ${name}`, async () => {
      const chat = await atRest();
      const given = countFieldGiven(chat);

      pressMessages(chat, gesture);
      await quiet(chat);
      assert.equal(given(), 0, "the field was given the keyboard at the press");

      release(chat, gesture);
      await quiet(chat);
      assert.equal(given(), 1);
      assert.ok(fieldHasKeyboard(chat));
    });
  }

  it("once for the click after a drag, whose press is forgotten", async () => {
    const chat = await atRest();
    const given = countFieldGiven(chat);

    await onMessages(chat, DRAG);
    release(chat, CLICK);
    await quiet(chat);
    assert.equal(given(), 0, "a release after the drag's gave the field the keyboard");

    await onMessages(chat, CLICK);
    assert.equal(given(), 1);
  });

  it("not at a release with no press in the messages", async () => {
    const chat = await atRest();
    const given = countFieldGiven(chat);

    release(chat, CLICK);
    await quiet(chat);

    assert.equal(given(), 0);
  });

  it("at the press outside the messages, and not again at its release", async () => {
    const chat = await atRest();
    const given = countFieldGiven(chat);

    pressOutside(chat);
    await quiet(chat);
    assert.equal(given(), 1, "the press asked for nothing");

    release(chat, CLICK);
    await quiet(chat);
    assert.equal(given(), 1);
  });

  it("at a press outside that follows a press in the messages whose release was never heard", async () => {
    const chat = await atRest();
    const given = countFieldGiven(chat);

    pressMessages(chat, CLICK);
    pressOutside(chat);
    await quiet(chat);
    assert.equal(given(), 1, "the press outside asked for nothing");

    release(chat, CLICK);
    await quiet(chat);
    assert.equal(given(), 1);
  });

  it("or the request card while it shows", async () => {
    const chat = await blocked();
    const card = chat.cx.focusHandles[2] as unknown as { is_focused: () => boolean };
    const given = countFieldGiven(chat);

    pressMessages(chat, CLICK);
    await quiet(chat);
    assert.equal(card.is_focused(), false, "the card was given the keyboard at the press");

    release(chat, CLICK);
    await quiet(chat);
    assert.equal(card.is_focused(), true);
    assert.equal(given(), 0);
  });
});

/** A chat that views the sub-agent in place of the pane, at rest, with the keyboard somewhere else. */
async function viewingInPlace(): Promise<Chat> {
  const chat = await withSubAgentOpen("pane");
  await drawnUntil(chat.view, chat.cx, () => keyboardOnView(chat));
  await quiet(chat);
  takeKeyboard(elsewhere);
  await quiet(chat);
  return chat;
}

describe("a sub-agent's view", () => {
  it("in place of the pane asks for nothing after a drag", async () => {
    const chat = await viewingInPlace();

    await onMessages(chat, DRAG);

    assert.equal(keyboard.holder, elsewhere);
  });

  it("in place of the pane takes the keyboard at the release of a plain click", async () => {
    const chat = await viewingInPlace();

    pressMessages(chat, CLICK);
    await quiet(chat);
    assert.equal(keyboard.holder, elsewhere, "the view was given the keyboard at the press");

    release(chat, CLICK);
    await quiet(chat);
    assert.ok(keyboardOnView(chat));
  });

  it("in place of the pane has a message area that tracks no handle of its own", async () => {
    const chat = await viewingInPlace();

    assert.ok(nodeOf(chat, "chat-rows") !== undefined, "no message area is drawn");
    assert.equal(areaHandle(chat), undefined);
  });

  it("that draws the input card treats its messages as the main conversation does", async () => {
    const chat = await withSubAgentOpen("chat");
    await quiet(chat);
    const handle = areaHandle(chat);
    assert.ok(handle !== undefined, "the message area tracks no handle");
    assert.ok((chat.cx.focusHandles as readonly object[]).indexOf(handle) >= 3);
    const given = countFieldGiven(chat);

    await onMessages(chat, DRAG);
    assert.equal(given(), 0, "the drag gave the field the keyboard");

    await onMessages(chat, CLICK);
    assert.equal(given(), 1);
  });
});

/** The chat's own pane, and the one a terminal beside it is in. */
const OWN_PANE = "p1";
const OTHER_PANE = "p2";

/** A chat at rest that holds its pane, which has the app's focus. */
async function atRestInPane(): Promise<Chat> {
  listedPanes.push({ pane: OWN_PANE, terminal: null, tab: "tab", mod: "chat-view", branch: null });
  focus.pane = OWN_PANE;
  const chat = await openChat();
  await lookedAtFocus(chat);
  await quiet(chat);
  return chat;
}

/** Draws until the chat has read the app's focus a few times more, so that it acted on where the focus is now. */
async function lookedAtFocus(chat: Chat): Promise<void> {
  const enough = focus.reads + 4;
  await drawnUntil(chat.view, chat.cx, () => focus.reads >= enough);
}

/** Where the app's focus is once it left the chat: another pane, or a terminal that is in none. */
type Away = { readonly pane?: string; readonly terminal?: string };
const BESIDE: Away = { pane: OTHER_PANE };

/** The person goes away from the chat, to the terminal beside it unless told otherwise, which takes the keyboard. */
async function leaveForOtherPane(chat: Chat, { pane, terminal }: Away = BESIDE): Promise<void> {
  focus.pane = pane;
  focus.terminal = terminal;
  takeKeyboard(elsewhere);
  await lookedAtFocus(chat);
  await quiet(chat);
}

/** A chat at rest whose person is on the terminal beside it. */
async function fromOtherPane(): Promise<Chat> {
  const chat = await atRestInPane();
  await leaveForOtherPane(chat);
  return chat;
}

/** Draws until the chat has looked at the panes that many times more. */
async function lookedAtPanes(chat: Chat, times: number): Promise<void> {
  const looks = mock.method(FocusWatch.prototype, "look");
  await drawnUntil(chat.view, chat.cx, () => looks.mock.callCount() >= times);
  looks.mock.restore();
}

/** Sends the presses and releases of as many clicks in a row, as a double or a triple click does, with no draw between. */
function sendClicks(chat: Chat, count: number, landing: Landing): void {
  for (let clicks = 1; clicks <= count; clicks += 1) {
    pressMessages(chat, { clicks }, landing);
    release(chat, { clicks });
  }
}

/** Fails unless what the press gave the keyboard to has it still and the field was never given it since the count began. */
function assertKeptByMessages(chat: Chat, given: () => number, landing: Landing): void {
  assert.equal(given(), 0, "the field was given the keyboard");
  assert.equal(keyboard.holder, handleAt(chat, landing));
}

describe("the chat keeps a selection from another ask for the keyboard", () => {
  type Select = (chat: Chat, landing: Landing) => Promise<void> | void;
  const arrivals: readonly (readonly [string, Select])[] = [
    [
      "a slow drag that brought the focus, while which the chat rests",
      async (chat, landing) => {
        pressMessages(chat, DRAG, landing);
        await lookedAtFocus(chat);
        await quiet(chat);
        release(chat, DRAG);
      },
    ],
    [
      "a quick drag that brought the focus, released before the chat looked",
      (chat, landing) => {
        pressMessages(chat, DRAG, landing);
        release(chat, DRAG);
      },
    ],
    ["a double click that brought the focus", (chat, landing) => sendClicks(chat, 2, landing)],
    ["a triple click that brought the focus", (chat, landing) => sendClicks(chat, 3, landing)],
  ];
  for (const landing of LANDINGS) {
    for (const [name, select] of arrivals) {
      it(`after ${name}, ${landing}`, async () => {
        const chat = await fromOtherPane();
        const given = countFieldGiven(chat);

        // Herdr focuses the pane pressed.
        focus.pane = OWN_PANE;
        await select(chat, landing);
        await lookedAtFocus(chat);
        await quiet(chat);

        assertKeptByMessages(chat, given, landing);
      });
    }

    it(`after a drag ${landing} that the chat looked at before the app's focus reached its pane`, async () => {
      const chat = await fromOtherPane();
      const given = countFieldGiven(chat);

      pressMessages(chat, DRAG, landing);
      await lookedAtPanes(chat, 1);
      focus.pane = OWN_PANE;
      release(chat, DRAG);
      await lookedAtFocus(chat);
      await quiet(chat);

      assertKeptByMessages(chat, given, landing);
    });

    for (const draws of [0, 1, 3]) {
      it(`after the second click of a double click ${landing} that came ${draws} draws after the first`, async () => {
        const chat = await atRest();
        pressMessages(chat, { clicks: 1 }, landing);
        release(chat, { clicks: 1 });
        await drawnFor(chat.view, chat.cx, draws);
        const given = countFieldGiven(chat);

        pressMessages(chat, { clicks: 2 }, landing);
        release(chat, { clicks: 2 });
        await quiet(chat);

        assertKeptByMessages(chat, given, landing);
      });
    }
  }
});

describe("a click or a focus that came back ends the hold of a selection", () => {
  it("at a plain click that brought the focus from another pane", async () => {
    const chat = await fromOtherPane();

    focus.pane = OWN_PANE;
    await onMessages(chat, CLICK);

    assert.ok(fieldHasKeyboard(chat));
  });

  it("at a plain click after a selection", async () => {
    const chat = await atRestInPane();
    await onMessages(chat, DRAG);
    const given = countFieldGiven(chat);

    await onMessages(chat, CLICK);

    assert.equal(given(), 1);
    assert.ok(fieldHasKeyboard(chat));
  });

  it("at a press outside the messages after a selection", async () => {
    const chat = await atRestInPane();
    await onMessages(chat, DRAG);

    pressOutside(chat);
    await quiet(chat);

    assert.ok(fieldHasKeyboard(chat));
  });

  it("when the focus leaves after a selection and comes back with no press", async () => {
    const chat = await atRestInPane();
    await onMessages(chat, DRAG);
    await leaveForOtherPane(chat);
    assert.equal(keyboard.holder, elsewhere);

    focus.pane = OWN_PANE;
    await lookedAtFocus(chat);
    await quiet(chat);

    assert.ok(fieldHasKeyboard(chat));
  });

  const away: readonly (readonly [string, Away])[] = [
    ["another pane", BESIDE],
    ["a terminal in no pane", { terminal: "t9" }],
  ];
  for (const [where, to] of away) {
    it(`when the focus leaves a selected text for ${where} and comes back with no press`, async () => {
      const chat = await atRestInPane();
      await onMessages(chat, DRAG, "on a text");
      await leaveForOtherPane(chat, to);
      assert.equal(keyboard.holder, elsewhere);

      focus.terminal = undefined;
      focus.pane = OWN_PANE;
      await lookedAtFocus(chat);
      await quiet(chat);

      assert.ok(fieldHasKeyboard(chat));
    });
  }

  for (const landing of LANDINGS) {
    it(`for a request card that comes and goes with no press, after a selection ${landing}`, async () => {
      const chat = await atRest();
      await onMessages(chat, DRAG, landing);
      await block(chat);

      screen.text = "";
      listTerminals([chat.terminal], "idle");
      await drawnUntil(chat.view, chat.cx, () => nodeOf(chat, "chat-request-keys") === undefined, 600);
      await quiet(chat);

      assert.ok(fieldHasKeyboard(chat), "the field does not have the keyboard");
    });

    it(`at a focus command while the focus stays in the chat's pane, after a selection ${landing}`, async () => {
      const chat = await atRestInPane();
      await onMessages(chat, DRAG, landing);

      sendCommand("focus");
      await lookedAtFocus(chat);
      await quiet(chat);

      assert.ok(fieldHasKeyboard(chat), "the field does not have the keyboard");
    });
  }

  it("for a request that arrives while a selection is held, whose card takes the keyboard", async () => {
    const chat = await atRest();
    await onMessages(chat, DRAG);
    const card = chat.cx.focusHandles[2] as unknown as { is_focused: () => boolean };

    await block(chat);

    assert.equal(card.is_focused(), true);
  });

  it("at the keys that leave and reopen a sub-agent's view in place of the pane, once sub-agents then show in the chat", async () => {
    const chat = await withSubAgentOpen("pane");
    await quiet(chat);
    await onMessages(chat, DRAG, "on a text");

    escape(chat);
    await quiet(chat);
    listKey(chat, "down");
    listKey(chat, "enter");
    await drawnUntil(chat.view, chat.cx, () => subAgentShown(chat));
    await quiet(chat);
    assert.equal(hasCard(chat), false, "the sub-agent's view draws the input card");
    layout.options = { subagents_view: "chat" };
    await drawnUntil(chat.view, chat.cx, () => hasCard(chat));
    await quiet(chat);

    assert.ok(fieldHasKeyboard(chat), "the field does not have the keyboard");
  });
});
