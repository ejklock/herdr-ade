import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buttonsShared, paneButtons, type ButtonPane } from "../../src/chat/pane-buttons.ts";
import { paneCommand } from "../../src/chat/pane-swap.ts";

// Which pane header shows the chat button, and what it runs: a terminal pane whose program the chat has an adapter for
// shows the button that turns it into its chat, a chat pane the toggle opened shows the one that turns it back, and no
// other pane shows one.

const TOOLTIP = (label: string): string => `${label} (ctrl-;)`;
const claudeOnly = (key: string) => key === "claude";

const terminalPane = (pane: string, terminal: string, key: string): ButtonPane => ({
  pane,
  terminal,
  program: { key },
});
const modPane = (pane: string, mod: string): ButtonPane => ({ pane, terminal: null, mod });

describe("the pane headers' chat buttons", () => {
  it("gives a terminal pane running a program with a chat adapter the button that turns it into its chat", () => {
    assert.deepEqual(paneButtons([terminalPane("pA", "tA", "claude")], new Map(), claudeOnly, TOOLTIP), {
      pA: {
        icon: "mods/chat/message-square.svg",
        label: "Show chat",
        tooltip: "Show chat (ctrl-;)",
        command: paneCommand("pA"),
      },
    });
  });

  it("gives a chat pane the toggle opened the button that turns it back into its terminal", () => {
    assert.deepEqual(paneButtons([modPane("pChat", "chat-view")], new Map([["pChat", "tA"]]), claudeOnly, TOOLTIP), {
      pChat: {
        icon: "mods/chat-view/square-terminal.svg",
        label: "Show terminal",
        tooltip: "Show terminal (ctrl-;)",
        command: paneCommand("pChat"),
      },
    });
  });

  it("gives no button to a plain shell, another agent with no chat adapter, an editor or a browser pane", () => {
    const panes = [
      terminalPane("pShell", "t1", "shell"),
      terminalPane("pPi", "t2", "pi"),
      terminalPane("pVim", "t3", "nvim"),
      modPane("pFiles", "editor-files"),
      modPane("pWeb", "browser"),
    ];
    assert.deepEqual(paneButtons(panes, new Map(), claudeOnly, TOOLTIP), {});
  });

  it("gives no button to a chat pane the toggle did not open, such as a sub-agent's pane", () => {
    assert.deepEqual(
      paneButtons([modPane("pOther", "chat-view")], new Map([["pChat", "tA"]]), claudeOnly, TOOLTIP),
      {},
    );
  });

  it("gives no button to a terminal pane whose program Herdr has not named", () => {
    assert.deepEqual(
      paneButtons(
        [
          { pane: "pA", terminal: "tA" },
          { pane: "pB", terminal: "tB", program: null },
        ],
        new Map(),
        claudeOnly,
        TOOLTIP,
      ),
      {},
    );
  });

  it("follows the adapters it is given, so an agent that gains an adapter gains the button", () => {
    const both = (key: string) => key === "claude" || key === "pi";
    assert.deepEqual(
      Object.keys(
        paneButtons([terminalPane("pA", "tA", "claude"), terminalPane("pPi", "t2", "pi")], new Map(), both, TOOLTIP),
      ),
      ["pA", "pPi"],
    );
  });
});

describe("the buttons shared already", () => {
  const panes = [terminalPane("pA", "tA", "claude"), terminalPane("pShell", "t1", "shell")];
  const buttons = paneButtons(panes, new Map(), claudeOnly, TOOLTIP);
  const [button] = Object.values(buttons);
  const cases = [
    ["are those of every listed pane", buttons, true],
    ["may name a pane that is gone, whose header nobody draws", { ...buttons, pGone: button }, true],
    ["lack one of a listed pane", {}, false],
    ["were never shared", undefined, false],
    ["give a listed pane another button", { pA: { ...button, tooltip: "Show chat (f1)" } }, false],
    ["give one to a listed pane that has none", { ...buttons, pShell: button }, false],
  ] as const;
  for (const [name, shared, same] of cases)
    it(`${same ? "stand" : "are written again"} when they ${name}`, () => {
      assert.equal(buttonsShared(shared, buttons, panes), same);
    });

  it("stand while no pane is listed", () => {
    assert.equal(buttonsShared(buttons, {}, []), true);
  });
});
