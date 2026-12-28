// A sub-agent's row in the conversation, in both conversation looks, on the recording stand-ins for the kit: what its
// first line says in each state, what stands under it, and what names and presses it.
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { Palette } from "@herdr-ade/look";
import type { SubAgentState } from "@herdr-ade/agent-port";
import type { SubAgentRow } from "#chat-view/rows.ts";
import type { SubAgentLive } from "#chat-view/subagents.ts";
import type { ConversationLook } from "#kernel/options.ts";
import type { SubAgentEnv } from "#ui/sub-agent/view/draw-subagents.ts";
import "./bench-mounted.ts";
import { outline } from "./outline.ts";

// Loaded once the stand-ins for the kit are registered, which a static import would come before.
const { drawSubAgentRow } = await import("#ui/sub-agent/view/draw-subagents.ts");
const { Button } = await import("gpui-base");
const { div } = await import("gpui-kit");

// The stand-in's button drops the id it is made with, which the real-app checks find the rows by.
mock.method(Button, "new", (id: string) => div().id(id));

const PALETTE = new Palette({
  foreground: "#e6e6e6",
  background: "#101010",
  muted: "#8a8a8a",
  blocked: "#ff5544",
  working: "#ddbb55",
  raised: "#252a31",
  border: "#2f353d",
});

const rowOf = (over: Partial<SubAgentRow> = {}): SubAgentRow => ({
  kind: "sub-agent",
  id: "c1",
  callId: "call-c1",
  agentType: "reviewer",
  task: "review the parser",
  background: false,
  state: "running",
  toolUses: null,
  durationMs: null,
  summary: null,
  ...over,
});

const liveOf = (over: Partial<SubAgentLive> = {}): SubAgentLive => ({
  turns: [],
  loaded: true,
  toolUses: 12,
  current: {
    kind: "tool-call",
    id: "c2",
    callId: "call-c2",
    name: "Read",
    input: {},
    result: null,
    view: { kind: "read", path: "src/a.ts", detail: null },
  },
  startedAt: null,
  source: undefined,
  ...over,
});

type Given = { look?: ConversationLook; live?: SubAgentLive; ticking?: SubAgentEnv["ticking"] };

function drawn(row: SubAgentRow, { look = "cards", live, ticking }: Given = {}) {
  const chosen: (string | undefined)[] = [];
  const env: SubAgentEnv = {
    palette: PALETTE,
    width: 960,
    look,
    mono: "Mono",
    now: 100_000,
    ...(ticking === undefined ? {} : { ticking }),
    live: () => live,
    choose: (callId) => void chosen.push(callId),
  };
  const tree = elementTree(drawSubAgentRow(env, row));
  assert.ok(typeof tree !== "string");
  return { tree, chosen };
}

const argOf = (node: ElementNode, name: string): unknown => node.calls.find((made) => made.name === name)?.args[0];
const has = (node: ElementNode, name: string): boolean => node.calls.some((made) => made.name === name);
const elementsOf = (node: ElementNode): ElementNode[] =>
  node.children.filter((child): child is ElementNode => typeof child !== "string");
const textsOf = (node: ElementNode): string[] =>
  node.children.flatMap((child) => (typeof child === "string" ? [child] : textsOf(child)));

function nodeWhere(tree: ElementNode, accepts: (node: ElementNode) => boolean): ElementNode {
  const node = findNode(tree, accepts);
  assert.ok(node !== undefined, "not drawn");
  return node;
}

const holderOf = (tree: ElementNode, text: string): ElementNode =>
  nodeWhere(tree, (node) => node.children.includes(text));
const headOf = (tree: ElementNode): ElementNode => nodeWhere(tree, (node) => argOf(node, "h") === 46);
const pillOf = (tree: ElementNode): ElementNode =>
  nodeWhere(tree, (node) => has(node, "rounded_full") && textsOf(node).length > 0);
const markOf = (tree: ElementNode): ElementNode => nodeWhere(tree, (node) => argOf(node, "id") === "sub-agent-c1-dot");
const tileOf = (tree: ElementNode): ElementNode =>
  nodeWhere(tree, (node) => elementsOf(node).some((part) => argOf(part, "id") === "sub-agent-c1-dot"));

describe("a sub-agent's row in the terminal look", () => {
  it("says its state, tool uses and time in words of the state's color at the right, with no icon", () => {
    for (const state of ["running", "done", "failed"] as const)
      for (const { toolUses, durationMs, words } of KNOWN) {
        const { tree } = drawn(rowOf({ state, toolUses, durationMs }), { look: "terminal" });
        const [head] = elementsOf(tree);
        assert.ok(head !== undefined);
        const said = elementsOf(head).at(-1);
        assert.ok(said !== undefined);
        assert.equal(textsOf(said).join(" "), PILLS[state].says(words));
        assert.equal(argOf(said, "text_color"), PILLS[state].ink);
        assert.equal(
          findNode(tree, (node) => node.tag === "svg"),
          undefined,
        );
      }
  });

  it("is drawn as its snapshot says: running, done and failed", (t) => {
    const rows = [
      drawn(rowOf(), { look: "terminal", live: liveOf({ startedAt: 52_000 }) }),
      drawn(rowOf({ state: "done", toolUses: 12, durationMs: 48_000, summary: "All good." }), { look: "terminal" }),
      drawn(rowOf({ state: "failed" }), { look: "terminal" }),
    ];
    t.assert.snapshot(rows.map(({ tree }) => outline(tree)));
  });
});

/** What is known of a sub-agent, and the words that says. */
const KNOWN = [
  { toolUses: 12, durationMs: 48_000, words: "12 tool uses · 48 s" },
  { toolUses: 12, durationMs: null, words: "12 tool uses" },
  { toolUses: null, durationMs: 48_000, words: "48 s" },
  { toolUses: null, durationMs: null, words: "" },
] as const;

/** What the pill of each state says of the words, and its color and fill. */
const PILLS: Record<SubAgentState, { says: (words: string) => string; ink: string; fill: string }> = {
  running: {
    says: (words) => (words === "" ? "running" : `running · ${words}`),
    ink: PALETTE.get("working"),
    fill: `${PALETTE.get("working")}2b`,
  },
  failed: {
    says: (words) => (words === "" ? "failed" : `failed · ${words}`),
    ink: PALETTE.get("blocked"),
    fill: `${PALETTE.get("blocked")}2b`,
  },
  done: { says: (words) => words || "done", ink: PALETTE.get("muted"), fill: PALETTE.get("raised") },
};

describe("a sub-agent's row in the cards look", () => {
  for (const state of ["running", "done", "failed"] as const)
    it(`says in one pill what is known of a sub-agent that is ${state}, on a tile of its state`, () => {
      const { says, ink, fill } = PILLS[state];
      for (const { toolUses, durationMs, words } of KNOWN) {
        const { tree } = drawn(rowOf({ state, toolUses, durationMs }));
        const pill = pillOf(tree);
        assert.equal(textsOf(pill).join(" "), says(words));
        assert.deepEqual([argOf(pill, "text_color"), argOf(pill, "bg")], [ink, fill], words);
        assert.ok(has(pill, "flex_shrink_0"), "the pill is not cut");
        assert.equal(argOf(pill, "line_height"), 1.6, "a button's line height would make it lower than a call's pill");
        assert.equal(argOf(tileOf(tree), "bg"), fill, words);
        assert.equal(argOf(markOf(tree), "text_color"), ink, words);
        assert.equal(markOf(tree).args?.[0], "mods/chat-view/bot.svg");
        assert.equal(has(markOf(tree), "loop"), state === "running");
        assert.equal(
          findNode(tree, (node) => node.tag === "svg" && node !== markOf(tree)),
          undefined,
          "no other icon",
        );
      }
    });

  it("is a faint card whose first line is 46 pixels of tile, type, task and pill, in the app's font", () => {
    const { tree } = drawn(rowOf({ toolUses: 12 }));
    assert.deepEqual([argOf(tree, "rounded"), argOf(tree, "bg")], [12, `${PALETTE.get("raised")}48`]);
    const head = headOf(tree);
    assert.equal(argOf(head, "px"), 14);
    assert.deepEqual(elementsOf(head).map(textsOf), [[], ["reviewer"], ["review the parser"], textsOf(pillOf(tree))]);
    const type = holderOf(tree, "reviewer");
    assert.ok(has(type, "font_semibold"), "the type is semibold");
    assert.equal(argOf(type, "text_size"), 13);
    const task = holderOf(tree, "review the parser");
    assert.equal(argOf(task, "text_color"), PALETTE.get("muted"));
    assert.ok(has(task, "truncate"), "the task is cut");
    assert.ok(!has(type, "font_family") && !has(task, "font_family"));
  });

  it("keeps what it runs now, or what it reported, under its first line, starting under its type", () => {
    for (const [row, live, id, text] of [
      [rowOf(), liveOf(), "sub-agent-c1-now", "Read src/a.ts"],
      [rowOf({ state: "done", summary: "All good." }), undefined, "sub-agent-c1-said", "All good."],
      [rowOf({ state: "failed" }), undefined, "sub-agent-c1-said", "The sub-agent stopped with an error"],
    ] as const) {
      const { tree } = drawn(row, live === undefined ? {} : { live });
      const under = nodeWhere(tree, (node) => argOf(node, "id") === id);
      assert.ok(textsOf(under).includes(text), textsOf(under).join(" | "));
      assert.equal(elementsOf(tree).at(-1), under);
      const head = headOf(tree);
      const tile = tileOf(tree);
      assert.equal(
        argOf(under, "pl"),
        Number(argOf(head, "px")) + Number(argOf(tile, "size")) + Number(argOf(head, "gap")),
      );
    }
  });

  it("is named by its type and task, has its id and shows the sub-agent when pressed", () => {
    for (const look of ["terminal", "cards"] as const) {
      const { tree, chosen } = drawn(rowOf(), { look });
      assert.equal(argOf(tree, "accessibility_label"), "Open sub-agent reviewer: review the parser");
      assert.equal(argOf(tree, "id"), "sub-agent-c1");
      (argOf(tree, "on_click") as () => void)();
      assert.deepEqual(chosen, ["call-c1"]);
    }
  });

  it("has its moving words mounted by the chat under the row's key, inside the pill beside its state", () => {
    const places: string[] = [];
    const reads: (() => string)[] = [];
    const ticking = (key: string, read: () => string): string => {
      places.push(key);
      reads.push(read);
      return "moving words";
    };
    const { tree } = drawn(rowOf(), { live: liveOf({ startedAt: Date.now() - 48_000 }), ticking });
    assert.deepEqual(places, ["sub-agent-c1-stats"]);
    assert.equal(textsOf(pillOf(tree)).join(" "), "running · moving words");
    assert.match(reads[0]?.() ?? "", /^12 tool uses · /);
  });
});
