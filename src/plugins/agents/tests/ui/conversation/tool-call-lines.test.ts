// The line of a call that has no drawing of its own, in both conversation looks, on the recording stand-ins for the kit:
// what it draws closed, what a press on it opens, and what of a failed call shows without one.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { Element } from "gpui-kit";
import type { ToolCallItem, ToolResult, Turn } from "@herdr-ade/agent-port";
import { Palette } from "@herdr-ade/look";
import { ConversationRows, Disclosure, type ToolCallRow, type ToolGroupRow } from "#chat-view/rows.ts";
import type { ConversationLook } from "#kernel/options.ts";
import type { DrawEnv } from "#ui/conversation/view/draw.ts";
import "./bench-mounted.ts";

// Loaded once the stand-ins for the kit are registered, which a static import would come before.
const { drawToolCall } = await import("#ui/conversation/view/draw-tools.ts");
const { drawCardsToolCall } = await import("#ui/conversation/view/draw-cards.ts");
const { drawTurn } = await import("#ui/conversation/view/draw.ts");

const LOOKS = ["terminal", "cards"] as const;
const DRAW = { terminal: drawToolCall, cards: drawCardsToolCall };
const PALETTE = new Palette({ foreground: "#e6e6e6", background: "#101010", muted: "#8a8a8a", blocked: "#ff5544" });
const ERROR = ["boom", "  at a", "", "  at b", "  at c", "  at d", "  at e"];

const lines = (count: number): string => Array.from({ length: count }, (_, at) => `line ${at + 1}`).join("\n");

const result = (text: string, isError = false): ToolResult => ({
  body: [{ kind: "text", text }],
  isError,
  images: [],
});

const item = (input: Record<string, unknown>, outcome: ToolResult | null, name = "WebSearch"): ToolCallItem => ({
  kind: "tool-call",
  id: "c1",
  callId: "call-c1",
  name,
  input,
  result: outcome,
  view: { kind: "other" },
});

const turnOf = (call: ToolCallItem): Turn => ({
  id: "turn",
  items: [call],
  startedAt: 0,
  endedAt: null,
  finished: false,
});

/** The row of the call, as the conversation gives it to be drawn. */
function rowOf(input: Record<string, unknown>, outcome: ToolResult | null, name?: string): ToolCallRow {
  const [turn] = new ConversationRows().of([turnOf(item(input, outcome, name))]);
  const group = turn?.rows.find((row): row is ToolGroupRow => row.kind === "tool-group");
  const row = group?.calls[0];
  assert.ok(row !== undefined, "there is a call");
  return row;
}

type Run = { text: string; color: unknown };

const argOf = (node: ElementNode, name: string): unknown => node.calls.find((made) => made.name === name)?.args[0];

/**
 * The texts of a tree in drawing order, each with the color of the element that holds it. A text in a box of no width
 * only holds a line's height open and is not seen.
 */
const runs = (node: ElementNode): Run[] =>
  node.children.flatMap((child) => {
    if (typeof child !== "string") return runs(child);
    return argOf(node, "w") === 0 ? [] : [{ text: child, color: argOf(node, "text_color") }];
  });

/** The elements of a tree that take a press. */
const pressables = (node: ElementNode): ElementNode[] => [
  ...(argOf(node, "on_click") === undefined ? [] : [node]),
  ...node.children.flatMap((child) => (typeof child === "string" ? [] : pressables(child))),
];

const treeOf = (element: Element): ElementNode => {
  const node = elementTree(element);
  assert.ok(typeof node !== "string");
  return node;
};

/** Presses the element that takes a press and holds this text. */
function pressOn(tree: ElementNode, text: string): void {
  const found = findNode(
    tree,
    (node) => argOf(node, "on_click") !== undefined && runs(node).some((run) => run.text === text),
  );
  assert.ok(found !== undefined, `nothing that holds "${text}" takes a press`);
  (argOf(found, "on_click") as () => void)();
}

const elementsOf = (node: ElementNode): ElementNode[] =>
  node.children.filter((child): child is ElementNode => typeof child !== "string");

/** How an element lines up what it holds: the last of these calls is the one that holds. */
const alignOf = (node: ElementNode): string | undefined =>
  node.calls.filter((made) => made.name.startsWith("items_")).at(-1)?.name;

/** A box of one line of the name's text that centers what it holds, so it stands at the middle of that line. */
const standsInOneLine = (box: ElementNode): boolean =>
  alignOf(box) === "items_center" &&
  elementsOf(box).some((strut) => argOf(strut, "w") === 0 && argOf(strut, "text_size") === 12);

const has = (node: ElementNode, call: string): boolean => node.calls.some((made) => made.name === call);

/** The chevrons a drawn line that takes a press ends in, by the name of their icon. */
const chevronsAtEnd = (tree: ElementNode): string[] =>
  pressables(tree).flatMap((line) => {
    const end = elementsOf(line).at(-1);
    const last = end !== undefined && standsInOneLine(end) ? elementsOf(end).at(-1) : end;
    const icon = last?.tag === "svg" ? String(last.args?.[0]) : "";
    const name = /chevron-(right|down)/.exec(icon)?.[0];
    return name === undefined ? [] : [name];
  });

/** Every icon of a tree that is a chevron. */
const chevronsIn = (node: ElementNode): number =>
  (node.tag === "svg" && String(node.args?.[0]).includes("chevron") ? 1 : 0) +
  node.children.reduce((sum, child) => sum + (typeof child === "string" ? 0 : chevronsIn(child)), 0);

/** How the element that holds this text lays it out: cut at the right edge with "…", or wrapped whole. */
function layoutOf(tree: ElementNode, text: string): "cut" | "wrapped" | "one line" {
  const found = findNode(tree, (node) => node.children.includes(text));
  assert.ok(found !== undefined, `"${text}" is not drawn`);
  if (found.calls.some((made) => made.name === "truncate")) return "cut";
  // The last of these calls is the one that holds.
  const wrapping = found.calls.filter((made) => made.name.startsWith("whitespace_")).at(-1);
  return wrapping?.name === "whitespace_normal" ? "wrapped" : "one line";
}

/** A call drawn in one look, as the chat draws it again after each press. */
function drawnCall(look: ConversationLook, row: ToolCallRow) {
  let disclosure = new Disclosure();
  let shown = row;
  const tree = (): ElementNode =>
    treeOf(
      DRAW[look](
        {
          palette: PALETTE,
          mono: "",
          column: 900,
          disclosure,
          toggle: (fold) => void (disclosure = disclosure.toggled(fold)),
        },
        shown,
      ),
    );
  return {
    /** The line that takes the press. */
    line: (): ElementNode => {
      const [line] = pressables(tree());
      assert.ok(line !== undefined, "no line takes a press");
      return line;
    },
    /** The call's line when nothing presses it. */
    find: (matches: (node: ElementNode) => boolean): ElementNode => {
      const found = findNode(tree(), matches);
      assert.ok(found !== undefined, "not drawn");
      return found;
    },
    /** The conversation gives the call's newer row, as when its result comes. */
    answered: (next: ToolCallRow): void => void (shown = next),
    layout: (text: string) => layoutOf(tree(), text),
    runs: (): Run[] => runs(tree()),
    texts: (): string[] => runs(tree()).map((run) => run.text),
    presses: (): number => pressables(tree()).length,
    chevronsAtEnd: (): string[] => chevronsAtEnd(tree()),
    chevrons: (): number => chevronsIn(tree()),
    press: (text: string): void => pressOn(tree(), text),
  };
}

/** The lines of a result that a drawn call shows. */
const resultIn = (texts: readonly string[]): string[] => texts.filter((text) => /^line \d+$/.test(text));

for (const look of LOOKS) {
  describe(`a call with no drawing of its own, in the ${look} look`, () => {
    it("opens what a call holds when its line is pressed", () => {
      const call = drawnCall(look, rowOf({ query: "gpui", limit: 5 }, result(lines(6))));
      assert.deepEqual(call.texts(), ["WebSearch", "gpui"]);

      call.press("WebSearch");
      const open = call.texts();
      assert.ok(open.includes("limit 5"), `no field in ${open.join(" | ")}`);
      assert.deepEqual(resultIn(open), ["line 1", "line 2", "line 3", "line 4"]);
      assert.ok(open.indexOf("limit 5") < open.indexOf("line 1"), "the fields come before the result");
      assert.ok(open.includes("…") && open.includes("+2 lines"), `no count in ${open.join(" | ")}`);

      call.press("+2 lines");
      assert.deepEqual(resultIn(call.texts()), lines(6).split("\n"));
      assert.ok(!call.texts().includes("…"), "the count is gone once the rest shows");

      call.press("WebSearch");
      assert.deepEqual(call.texts(), ["WebSearch", "gpui"]);
    });

    it("opens what a call holds when its line is pressed, counting the lines past a command's first ones", () => {
      const exact = drawnCall(look, rowOf({ query: "q" }, result(lines(4))));
      exact.press("WebSearch");
      assert.deepEqual(resultIn(exact.texts()), lines(4).split("\n"));
      assert.ok(!exact.texts().includes("…"), "four lines leave nothing to count");

      const over = drawnCall(look, rowOf({ query: "q" }, result(lines(5))));
      over.press("WebSearch");
      assert.deepEqual(resultIn(over.texts()), lines(4).split("\n"));
      assert.ok(over.texts().includes("+1 line"), `no count in ${over.texts().join(" | ")}`);
    });

    it("opens what a call holds when its line is pressed, and takes no press when it holds nothing", () => {
      for (const outcome of [result(""), result("\n"), null]) {
        const call = drawnCall(look, rowOf({ query: "q" }, outcome));
        assert.equal(call.presses(), 0);
        assert.deepEqual(call.texts(), ["WebSearch", "q"]);
      }
      const empty = drawnCall(look, rowOf({ query: "q", limit: 1 }, result("")));
      assert.deepEqual(empty.texts(), ["WebSearch", "q"]);
      empty.press("WebSearch");
      assert.ok(empty.texts().includes("limit 1") && empty.texts().includes("(No output)"));
    });

    it("opens what a call holds when its line is pressed, also while the call runs", () => {
      const call = drawnCall(look, rowOf({ query: "q", limit: 1 }, null));
      assert.deepEqual(call.texts(), ["WebSearch", "q"]);
      call.press("WebSearch");
      assert.deepEqual(call.texts(), ["WebSearch", "q", "limit 1"]);
    });

    it("opens what a call holds when its line is pressed, and shows a long main value whole", () => {
      const fits = "q".repeat(40);
      assert.equal(drawnCall(look, rowOf({ query: fits }, result(""))).presses(), 0);
      const long = "q".repeat(41);
      for (const outcome of [result(""), result("", true), null]) {
        const call = drawnCall(look, rowOf({ query: long }, outcome));
        assert.equal(call.presses(), 1);
        assert.equal(call.layout(long), "cut");
        call.press("WebSearch");
        assert.equal(call.layout(long), "wrapped");
        call.press("WebSearch");
        assert.equal(call.layout(long), "cut");
      }
    });

    it("opens what a call holds when its line is pressed, drawing 200 characters of its value closed and all open", () => {
      const q = (length: number): string => "q".repeat(length);
      const short = drawnCall(look, rowOf({ query: q(200) }, null));
      assert.deepEqual(short.texts(), ["WebSearch", q(200)]);
      for (const length of [201, 2000]) {
        const call = drawnCall(look, rowOf({ query: q(length) }, null));
        assert.deepEqual(call.texts(), ["WebSearch", `${q(200)}…`], `${length} closed`);
        call.press("WebSearch");
        assert.deepEqual(call.texts(), ["WebSearch", q(length)], `${length} open`);
      }
      const over = drawnCall(look, rowOf({ query: q(2001) }, null));
      assert.deepEqual(over.texts(), ["WebSearch", `${q(200)}…`]);
      over.press("WebSearch");
      const held = `${q(2000)}… 1 more character`;
      assert.deepEqual(over.texts(), ["WebSearch", held, `query ${held}`]);
    });

    it("opens what a call holds when its line is pressed, its mark, name and chevron beside a value's first line", () => {
      const call = drawnCall(look, rowOf({ query: "q".repeat(300) }, null));
      const sides = (): ElementNode[] => {
        const parts = elementsOf(call.line());
        return [parts[0], parts.at(-1)].filter((part): part is ElementNode => part !== undefined);
      };
      assert.equal(alignOf(call.line()), "items_center");
      assert.deepEqual(sides().map(standsInOneLine), [false, false]);

      call.press("WebSearch");
      assert.equal(alignOf(call.line()), "items_start");
      assert.deepEqual(sides().map(standsInOneLine), [true, true]);
      assert.equal(chevronsIn(sides()[1] as ElementNode), 1);

      call.press("WebSearch");
      assert.equal(alignOf(call.line()), "items_center");
      assert.deepEqual(sides().map(standsInOneLine), [false, false]);
    });

    it("opens what a call holds when its line is pressed, cutting a long name to keep the chevron in sight", () => {
      const name = "mcp__plugin_agent-memory_agent-memory__memory_write";
      const call = drawnCall(look, rowOf({ query: "q", limit: 1 }, null, name));
      const named = (): ElementNode => call.find((node) => node.children.includes(name));
      const valueBox = (): ElementNode => {
        const box = elementsOf(call.line()).find((part) => runs(part).some((run) => run.text === "q"));
        assert.ok(box !== undefined, "the value has its box");
        return box;
      };
      for (const open of [false, true]) {
        const what = open ? "open" : "closed";
        assert.ok(has(named(), "truncate") && argOf(named(), "min_w") === 0, `${what}: the name is not cut`);
        assert.ok(!has(named(), "flex_shrink_0"), `${what}: the name gives no room`);
        // The value's box takes only what the others leave, so a name that fits is whole.
        assert.ok(has(valueBox(), "flex_1"), what);
        const least = argOf(valueBox(), "min_w");
        assert.ok(
          typeof least === "number" && (open ? least > 0 : least === 0),
          `${what}: value's least ${String(least)}`,
        );
        const last = elementsOf(call.line()).at(-1);
        assert.ok(last !== undefined && chevronsIn(last) === 1 && has(last, "flex_shrink_0"), `${what}: chevron`);
        call.press(name);
      }
    });

    it("opens what a call holds when its line is pressed while it runs, and stays open when its result comes", () => {
      const input = { query: "q", limit: 1 };
      const call = drawnCall(look, rowOf(input, null));
      call.press("WebSearch");
      assert.ok(call.texts().includes("limit 1"));
      call.answered(rowOf(input, result("found")));
      assert.ok(call.texts().includes("limit 1") && call.texts().includes("found"), call.texts().join(" | "));
    });

    it("opens what a call holds when its line is pressed, and draws its block again at once", () => {
      let disclosure = new Disclosure();
      const stamps = new Map<string, string>();
      const turns = new ConversationRows().of([turnOf(item({ query: "q" }, result("found")))]);
      const draw = (): ElementNode => {
        const env: DrawEnv = {
          palette: PALETTE,
          look,
          mono: "",
          disclosure,
          mounted: new Set(),
          heights: new Map(),
          entering: new Set(),
          toggle: (fold) => void (disclosure = disclosure.toggled(fold)),
          measured: () => undefined,
          width: 700,
          column: 700,
          turnMeasured: () => undefined,
          images: {
            stateOf: () => ({ kind: "loading" }),
            retry: () => undefined,
            isOpen: () => false,
            toggle: () => undefined,
            appeared: () => false,
          },
          block: (place, stamp, drawBlock) => {
            stamps.set(place, stamp);
            return drawBlock();
          },
        };
        const [turn] = turns;
        assert.ok(turn !== undefined);
        return treeOf(drawTurn(env, turn));
      };
      const closedTree = draw();
      const closed = stamps.get("call-c1");
      // The group's header holds the tool's name too: the main field is what only the call's line holds.
      pressOn(closedTree, "q");
      const openTree = draw();
      assert.notEqual(stamps.get("call-c1"), closed);
      assert.ok(runs(openTree).some((run) => run.text === "found"));
      pressOn(openTree, "q");
      draw();
      assert.equal(stamps.get("call-c1"), closed);
    });

    it("opens what a call holds when its line is pressed, and says so with a chevron at the line's end", () => {
      const call = drawnCall(look, rowOf({ query: "q", limit: 1 }, result("found")));
      assert.deepEqual(call.chevronsAtEnd(), ["chevron-right"]);
      call.press("WebSearch");
      assert.deepEqual(call.chevronsAtEnd(), ["chevron-down"]);
      assert.equal(call.chevrons(), 1);
      assert.equal(drawnCall(look, rowOf({ query: "q" }, result(""))).chevrons(), 0);
    });

    it("shows the error of a failed call at once", () => {
      const blocked = PALETTE.get("blocked");
      assert.notEqual(blocked, PALETTE.get("muted"));
      const call = drawnCall(look, rowOf({ query: "q", limit: 5 }, result(ERROR.join("\n"), true)));
      const errorRuns = (): string[] =>
        call
          .runs()
          .filter((run) => run.color === blocked)
          .map((run) => run.text);
      assert.deepEqual(errorRuns(), ERROR);
      assert.ok(!call.texts().includes("limit 5"), "no field shows closed");

      call.press("WebSearch");
      assert.deepEqual(errorRuns(), ERROR);
      assert.equal(call.texts().filter((text) => text === "boom").length, 1);
      assert.ok(call.texts().includes("limit 5"));
    });

    it("shows the error of a failed call at once, with no press when it has no other field", () => {
      const call = drawnCall(look, rowOf({ query: "q" }, result("boom", true)));
      assert.equal(call.presses(), 0);
      assert.deepEqual(
        call.texts().filter((text) => text !== "⎿"),
        ["WebSearch", "q", "boom"],
      );
    });

    it("shows the error of a failed call at once, as (No output) when it holds no text or only blanks", () => {
      for (const text of ["", "   ", " \n\n\t"]) {
        const call = drawnCall(look, rowOf({ query: "q" }, result(text, true)));
        const blocked = call.runs().filter((run) => run.color === PALETTE.get("blocked"));
        assert.deepEqual(
          blocked.map((run) => run.text),
          ["(No output)"],
          JSON.stringify(text),
        );
      }
    });
  });
}
