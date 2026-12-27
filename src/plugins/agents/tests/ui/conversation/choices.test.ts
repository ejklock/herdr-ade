// Choosing the conversation of a terminal, as the chat draws it and as a press reaches the session.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { Palette } from "@herdr-ade/look";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { Candidate } from "#bind/choice.ts";
import type { ChatSession, SessionState } from "#chat-view/session.ts";
import type { ChatState } from "#chat-view/state.ts";
import { conversationAdapters } from "#adapters/session.ts";
import { initialModel, type Msg } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";
import { resetBench } from "./bench-mounted.ts";
import { makeContext } from "./bench-context.ts";
import { handlerOf, idOf, says } from "./card-driver.ts";

const { drawChoose, drawChosen, drawMessage } = await import("#ui/conversation/view/chrome.ts");

afterEach(resetBench);

const CHAT: ChatState = { kind: "unlinked", program: "OpenCode", action: "Terminal" } as ChatState;
const CANDIDATES: readonly Candidate[] = [
  { sessionId: "ses_b", title: "Greeting", updatedAt: Date.now(), asked: "say\n  hi" },
  { sessionId: "ses_c", title: undefined, updatedAt: 0, asked: undefined },
];
const choosing = (over: Partial<Extract<SessionState, { kind: "choosing" }>> = {}): SessionState => ({
  kind: "choosing",
  text: "Choose a conversation",
  hint: "Newest first.",
  candidates: CANDIDATES,
  back: false,
  ...over,
});

function drawn(view: SessionState) {
  const sent: Msg[] = [];
  const env = { palette: new Palette({ foreground: "#101010" }), send: (msg: Msg) => void sent.push(msg) };
  const tree = elementTree(drawMessage(env, 960, view, CHAT)) as ElementNode;
  return { sent, tree, env, button: (label: string) => buttonIn(tree, label) };
}

/** The button whose name for a screen reader starts so. */
const buttonIn = (tree: ElementNode, label: string): ElementNode | undefined =>
  findNode(tree, (node) =>
    node.calls.some((call) => call.name === "accessibility_label" && String(call.args[0]).startsWith(label)),
  );

const press = (button: ElementNode | undefined): void => handlerOf(button, "on_click")({}, makeContext());

describe("the conversations to choose from", () => {
  it("are rows with their title and what was last asked, and a press on one chooses it", () => {
    const { sent, tree, button } = drawn(choosing());
    for (const words of ["Greeting", "say hi", "Unnamed conversation", "No messages yet", "Terminal"])
      assert.ok(says(tree, words), words);
    press(button("Unnamed conversation, "));
    assert.deepEqual(sent, [{ type: "choice", act: { type: "choose", sessionId: "ses_c" } }]);
  });

  it("have a way back only when the person opened them", () => {
    assert.equal(drawn(choosing()).button("Back"), undefined);
    const { sent, tree, button } = drawn(choosing({ back: true, candidates: [] }));
    assert.equal(
      findNode(tree, (node) => idOf(node) === "chat-choices"),
      undefined,
    );
    press(button("Back"));
    assert.deepEqual(sent, [{ type: "choice", act: { type: "close" } }]);
  });

  it("are opened from an empty conversation and from one a person chose", () => {
    const { sent, env } = drawn(choosing());
    press(buttonIn(elementTree(drawChoose(env)) as ElementNode, "Choose a conversation"));
    press(buttonIn(elementTree(drawChosen(env)) as ElementNode, "Choose another"));
    assert.deepEqual(sent, [
      { type: "choice", act: { type: "open" } },
      { type: "choice", act: { type: "open" } },
    ]);
  });
});

describe("a choice on its way to the session", () => {
  it("is asked of the session, whose state is then read", async () => {
    const calls: string[] = [];
    const session = {
      openChoice: () => void calls.push("open"),
      closeChoice: () => void calls.push("close"),
      choose: (id: string) => void calls.push(id),
      state: () => choosing(),
    } as unknown as ChatSession;
    const adapters = conversationAdapters({ session, listen: () => () => undefined });
    for (const act of [{ type: "open" }, { type: "choose", sessionId: "ses_b" }, { type: "close" }] as const) {
      const [model, commands] = update(initialModel, { type: "choice", act });
      assert.deepEqual([model === initialModel, commands], [true, [{ type: "choice", act }]]);
      assert.deepEqual(await adapters.choice({ type: "choice", act }), { type: "sessionRead", state: choosing() });
    }
    assert.deepEqual(calls, ["open", "ses_b", "close"]);
  });

  it("changes the model when the conversations or the way back changed, and not otherwise", () => {
    const [model] = update(initialModel, { type: "sessionRead", state: choosing() });
    const read = (state: SessionState) => update(model, { type: "sessionRead", state })[0] === model;
    assert.deepEqual(
      [read(choosing()), read(choosing({ back: true })), read(choosing({ candidates: [...CANDIDATES] }))],
      [true, false, false],
    );
  });
});
