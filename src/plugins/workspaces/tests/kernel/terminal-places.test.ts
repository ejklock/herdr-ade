// Test design: where the agents shown as chats work, as the header shares it and the cards and the status bar read it.
//
// | Case      | Scenario                                                         | Asserts                                          |
// | parked    | no chat; a live, a dead and an unlisted terminal; one in two chats | nothing read with none; the live one, once      |
// | panes     | a chat with a branch, with none, not told; a terminal's pane     | the branch of the told one; the rest as they were |
// | space     | a terminal first, a chat first, a chat not told                  | the branch of the first that works somewhere     |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { branchOfSpace, parkedTerminals, withChatBranches } from "#kernel/terminal-places.ts";

const place = (folder: string, branch: string | null) => ({ folder, branch });
const PLACES = { t1: place("/w/app", "fix/login"), t2: place("/w/none", null) };
const PAIRS = [
  ["c1", "t1"],
  ["c2", "t2"],
  ["c3", "t3"],
];
const never = (): never => assert.fail("read with no chat open");

describe("the terminals behind the chats", () => {
  it("are none, with nothing more read, while no agent is shown as a chat", () => {
    assert.deepEqual(parkedTerminals({ chatPanes: () => [], places: never, terminals: never }), []);
  });

  it("are the live ones, each once, with what was shared for it", () => {
    const parked = parkedTerminals({
      chatPanes: () => [...PAIRS, ["c4", "t1"], ["c5", "gone"]],
      places: () => PLACES,
      terminals: () => [
        { address: "t0", state: "live", status: "working" },
        { address: "t1", state: "live", status: "working", turn: 4 },
        { address: "t2", state: "exited", status: "idle" },
        { address: "t3", state: "live", status: "blocked" },
      ],
    });
    assert.deepEqual(parked, [
      { terminal: "t1", busy: true, turn: 4, told: PLACES.t1 },
      { terminal: "t3", busy: false, turn: undefined, told: undefined },
    ]);
  });
});

describe("the branch of an agent shown as a chat", () => {
  it("is that of its chat pane, and every other pane stays as Herdr lists it", () => {
    const panes = [
      { pane: "p0", branch: "main" },
      { pane: "c1", branch: null },
      { pane: "c2", branch: null },
      { pane: "c3" },
    ];
    assert.deepEqual(
      withChatBranches(panes, PAIRS, () => PLACES),
      [panes[0], { pane: "c1", branch: "fix/login" }, panes[2], panes[3]],
    );
    assert.equal(withChatBranches(panes, undefined, never), panes);
  });

  it("is that of a space whose shown tab has the chat for its first pane that works somewhere", () => {
    const tabs = [
      { id: "tab1", active: false },
      { id: "tab2", active: true },
    ];
    const elsewhere = { pane: "p1", tab: "tab1", cwd: "/w/site" };
    const terminal = { pane: "p0", tab: "tab2", cwd: "/w/site" };
    const chat = { pane: "c1", tab: "tab2", cwd: null, mod: "chat-view" };
    const branch = (panes: object[], pairs: unknown = PAIRS) =>
      branchOfSpace({ id: "s1", branch: "main", tabs }, panes as never, pairs, () => PLACES);
    assert.equal(branch([elsewhere, chat]), "fix/login");
    assert.equal(branch([chat, terminal]), "fix/login");
    assert.equal(branch([terminal, chat]), "main");
    assert.equal(branch([{ ...chat, tab: "tab1" }, terminal]), "main");
    assert.equal(branch([{ ...chat, pane: "c2" }]), null);
    assert.equal(branch([{ ...chat, pane: "c3" }]), null);
    assert.equal(branch([chat], []), "main");
    assert.equal(branchOfSpace({ id: "s1", tabs: [] }, [], undefined, never), null);
  });
});
