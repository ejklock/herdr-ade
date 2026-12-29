// Which chats the usage is computed for: those on screen, told from the panes and the pairs the toggle shares.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chatUsage, type ChatsSeen } from "#usage/shown-chats.ts";

const claude = { key: "claude", name: "Claude Code", agent: true };
const seen = (over: Partial<ChatsSeen> = {}): ChatsSeen => ({
  chatPanes: [
    ["c1", "t1"],
    ["c2", "t2"],
    ["c3", "box/t3"],
  ],
  panes: [
    { pane: "c1", tab: "a" },
    { pane: "c2", tab: "b" },
    { pane: "c3", tab: "a" },
    { pane: "p4", tab: "a" },
  ],
  tab: "a",
  terminals: [
    { address: "t1", program: claude },
    { address: "t2", program: claude },
    { address: "box/t3", program: claude },
    { address: "t4", program: claude },
  ],
  local: new Set(),
  ...over,
});
const wanted = (over?: Partial<ChatsSeen>) => chatUsage(seen(over)).wanted;

describe("the chats whose usage is computed", () => {
  it("are those of the shown tab, each with its machine and program; every terminal is listed", () => {
    const { wanted: now, listed } = chatUsage(seen());
    assert.deepEqual(now, [
      { terminal: "t1", machine: null, program: "claude" },
      { terminal: "box/t3", machine: "box", program: "claude" },
    ]);
    assert.deepEqual([...listed], ["t1", "t2", "box/t3", "t4"]);
  });

  it("are none while no tab is shown or the window is not on screen, and their terminals stay listed", () => {
    const { wanted: now, listed } = chatUsage(seen({ tab: undefined }));
    assert.deepEqual([now, listed.size], [[], 4]);
  });

  it("run here on a machine that is this computer, and wait until the machines are known", () => {
    assert.deepEqual(wanted({ local: new Set(["box"]) }).at(-1), {
      terminal: "box/t3",
      machine: null,
      program: "claude",
    });
    assert.deepEqual(
      wanted({ local: undefined }).map(({ terminal }) => terminal),
      ["t1"],
    );
  });

  it("leave out a chat whose terminal is gone and one whose pane is", () => {
    const gone = chatUsage(seen({ terminals: [{ address: "t2", program: claude }] }));
    assert.deepEqual([gone.wanted, [...gone.listed]], [[], ["t2"]]);
    assert.deepEqual(wanted({ panes: [] }), []);
  });

  it("name no program while Herdr names none", () => {
    assert.deepEqual(wanted({ terminals: [{ address: "t1", program: null }] }), [
      { terminal: "t1", machine: null, program: "" },
    ]);
  });

  it("are none for a shared value that holds no pairs", () => {
    assert.deepEqual(wanted({ chatPanes: undefined }), []);
  });
});
