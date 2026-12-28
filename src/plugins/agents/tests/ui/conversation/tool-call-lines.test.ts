// The line of a call that has no drawing of its own, in both conversation looks, on the recording stand-ins for the kit:
// what it draws closed, what a press on it opens, and what of a failed call shows without one.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { Element } from "gpui-kit";
import type {
  DiffHunk,
  EditView,
  ImageReference,
  ToolCallItem,
  ToolResult,
  ToolView,
  Turn,
} from "@herdr-ade/agent-port";
import { Palette } from "@herdr-ade/look";
import { ConversationRows, Disclosure, type EditRow, type ToolCallRow, type ToolGroupRow } from "#chat-view/rows.ts";
import type { ConversationLook } from "#kernel/options.ts";
import type { ListDraw, NearList, WindowPart } from "#ui/conversation/near-window.ts";
import type { DrawEnv } from "#ui/conversation/view/draw.ts";
import type { NearEnv } from "#ui/conversation/view/near-items.ts";
import "./bench-mounted.ts";
import { outline } from "./outline.ts";

// Loaded once the stand-ins for the kit are registered, which a static import would come before.
const { drawToolCall, drawEdit } = await import("#ui/conversation/view/draw-tools.ts");
const { drawCardsToolCall, drawCardsEdit } = await import("#ui/conversation/view/draw-cards.ts");
const { drawTurn } = await import("#ui/conversation/view/draw.ts");

const LOOKS = ["terminal", "cards"] as const;
const DRAW = { terminal: drawToolCall, cards: drawCardsToolCall };
const PALETTE = new Palette({
  foreground: "#e6e6e6",
  background: "#101010",
  muted: "#8a8a8a",
  dim: "#666666",
  blocked: "#ff5544",
  working: "#ddbb55",
  raised: "#252a31",
  border: "#2f353d",
  ansi2: "#96c3ac",
  ansi4: "#93b4dc",
  ansi5: "#b9a6dd",
});
/** The least width of a closed value's box: the terminal look's holds the chevron too, which a long name leaves in sight. */
const leastClosed = (look: ConversationLook): number => (look === "cards" ? 0 : 12);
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
function rowFrom(call: ToolCallItem): ToolCallRow {
  const [turn] = new ConversationRows().of([turnOf(call)]);
  const group = turn?.rows.find((row): row is ToolGroupRow => row.kind === "tool-group");
  const row = group?.calls[0];
  assert.ok(row !== undefined, "there is a call");
  return row;
}

const rowOf = (input: Record<string, unknown>, outcome: ToolResult | null, name?: string): ToolCallRow =>
  rowFrom(item(input, outcome, name));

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

const allNodes = (node: ElementNode): ElementNode[] => [node, ...elementsOf(node).flatMap(allNodes)];

/** How an element lines up what it holds: the last of these calls is the one that holds. */
const alignOf = (node: ElementNode): string | undefined =>
  node.calls.filter((made) => made.name.startsWith("items_")).at(-1)?.name;

/** A box of one line of the name's text that centers what it holds, so it stands at the middle of that line. */
const standsInOneLine = (box: ElementNode): boolean =>
  alignOf(box) === "items_center" &&
  elementsOf(box).some((strut) => argOf(strut, "w") === 0 && argOf(strut, "text_size") === 12);

const has = (node: ElementNode, call: string): boolean => node.calls.some((made) => made.name === call);

/** The chevrons on the drawn lines that take a press, by the name of their icon. */
const chevronsOnLines = (tree: ElementNode): string[] =>
  pressables(tree).flatMap((line) =>
    allNodes(line).flatMap(
      (node) => /chevron-(?:right|down)/.exec(node.tag === "svg" ? String(node.args?.[0]) : "") ?? [],
    ),
  );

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
function drawnCall(look: ConversationLook, row: ToolCallRow, column = 900) {
  let disclosure = new Disclosure();
  let shown = row;
  const tree = (): ElementNode =>
    treeOf(
      DRAW[look](
        {
          palette: PALETTE,
          mono: "",
          column,
          disclosure,
          toggle: (fold) => void (disclosure = disclosure.toggled(fold)),
          copied: undefined,
          copy: () => undefined,
        },
        shown,
      ),
    );
  return {
    /** The whole call as drawn now. */
    tree,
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
    /** How many of its elements open something when pressed; a copy button opens nothing. */
    presses: (): number => pressables(tree()).filter((node) => !String(argOf(node, "id")).endsWith("-copy")).length,
    chevronsOnLines: (): string[] => chevronsOnLines(tree()),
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
        assert.deepEqual(call.texts(), ["WebSearch", "q", ...(outcome === null ? ["running"] : [])]);
      }
      const empty = drawnCall(look, rowOf({ query: "q", limit: 1 }, result("")));
      assert.deepEqual(empty.texts(), ["WebSearch", "q"]);
      empty.press("WebSearch");
      assert.ok(empty.texts().includes("limit 1") && empty.texts().includes("(No output)"));
    });

    it("opens what a call holds when its line is pressed, also while the call runs", () => {
      const call = drawnCall(look, rowOf({ query: "q", limit: 1 }, null));
      assert.deepEqual(call.texts(), ["WebSearch", "q", "running"]);
      call.press("WebSearch");
      assert.deepEqual(call.texts(), ["WebSearch", "q", "running", "limit 1"]);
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
      assert.deepEqual(short.texts(), ["WebSearch", q(200), "running"]);
      for (const length of [201, 2000]) {
        const call = drawnCall(look, rowOf({ query: q(length) }, null));
        assert.deepEqual(call.texts(), ["WebSearch", `${q(200)}…`, "running"], `${length} closed`);
        call.press("WebSearch");
        assert.deepEqual(call.texts(), ["WebSearch", q(length), "running"], `${length} open`);
      }
      const over = drawnCall(look, rowOf({ query: q(2001) }, null));
      assert.deepEqual(over.texts(), ["WebSearch", `${q(200)}…`, "running"]);
      over.press("WebSearch");
      const held = `${q(2000)}… 1 more character`;
      assert.deepEqual(over.texts(), ["WebSearch", held, "running", `query ${held}`]);
    });

    it("opens what a call holds when its line is pressed, its mark, name and chevron beside a value's first line", () => {
      const call = drawnCall(look, rowOf({ query: "q".repeat(300) }, null));
      const sides = (): ElementNode[] => {
        const chevron = findNode(call.line(), (node) => chevronsIn(node) === 1 && runs(node).length === 0);
        return [elementsOf(call.line())[0], chevron].filter((part): part is ElementNode => part !== undefined);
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
          typeof least === "number" && (open ? least > 0 : least === leastClosed(look)),
          `${what}: value's least ${String(least)}`,
        );
        const chevron = findNode(call.line(), (node) => chevronsIn(node) === 1 && runs(node).length === 0);
        assert.ok(chevron !== undefined && has(chevron, "flex_shrink_0"), `${what}: chevron`);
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
          copied: undefined,
          copy: () => undefined,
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

    it("opens what a call holds when its line is pressed, and says so with a chevron", () => {
      const call = drawnCall(look, rowOf({ query: "q", limit: 1 }, result("found")));
      assert.deepEqual(call.chevronsOnLines(), ["chevron-right"]);
      call.press("WebSearch");
      assert.deepEqual(call.chevronsOnLines(), ["chevron-down"]);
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
      assert.deepEqual(call.texts(), ["WebSearch", "q", "boom"]);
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

/** What a search's result holds: its links once more, which its view never draws as they stand. */
const RAW = '[{"title":"raw result"}]';

const found = (count: number): { title: string; url: string }[] =>
  Array.from({ length: count }, (_, at) => ({ title: `Page ${at + 1}`, url: `https://site${at + 1}.com/a` }));

const webRow = (name: string, input: Record<string, unknown>, view: ToolView, outcome: ToolResult | null) =>
  rowFrom({ ...item(input, outcome, name), view });

function searchRow(
  links: readonly { title: string; url: string }[] | null,
  outcome: ToolResult | null = result(RAW),
  durationMs: number | null = 6100,
): ToolCallRow {
  const view: ToolView = { kind: "web-search", query: "gpui", links, durationMs };
  return webRow("WebSearch", { query: "gpui", allowed_domains: ["github.com"] }, view, outcome);
}

const PAGE = "https://a.com/x";

function pageRow(outcome: ToolResult | null, answered = { status: 200, bytes: 86016, durationMs: 2100 }) {
  const view: ToolView = { kind: "web-page", url: PAGE, ...answered };
  return webRow("WebFetch", { url: PAGE, prompt: "what is wrong" }, view, outcome);
}

/** The addresses a press on the link holding this text hands to the app to open. */
function openedBy(call: ReturnType<typeof drawnCall>, title: string): string[] {
  const opened: string[] = [];
  const link = call.find(
    (node) => argOf(node, "on_click") !== undefined && runs(node).some((run) => run.text === title),
  );
  const press = argOf(link, "on_click") as (event: unknown, cx: { open_url(url: string): void }) => void;
  press({}, { open_url: (url) => void opened.push(url) });
  return opened;
}

/** What stands before a link's title: the square with its site's letter, which only the cards look draws. */
const letter = (look: ConversationLook, value: string): string[] => (look === "cards" ? [value] : []);

/** The titles of a search's links a drawn call shows. */
const titlesIn = (texts: readonly string[]): string[] => texts.filter((text) => /^Page \d+$/.test(text));

for (const look of LOOKS) {
  describe(`a web search and a page read, in the ${look} look`, () => {
    it("says at the line's right end what came back, beside the chevron, and shows no link while closed", () => {
      const call = drawnCall(look, searchRow(found(9)));
      assert.deepEqual(call.texts(), ["WebSearch", "gpui", "9 links · 6.1s"]);
      assert.equal(call.presses(), 1);
      const ends = elementsOf(call.line()).slice(-2);
      // The terminal's chevron stands before the detail, the cards' is the last of the line.
      const [chevron, detail] = look === "cards" ? [ends[1], ends[0]] : ends;
      assert.ok(chevron !== undefined && detail !== undefined);
      assert.equal(chevronsIn(chevron), 1);
      assert.deepEqual(
        runs(detail).map((run) => run.text),
        ["9 links · 6.1s"],
      );
    });

    it("opens a search to its other fields and first three links, and the rest once their count is pressed", () => {
      const call = drawnCall(look, searchRow(found(9)));
      call.press("WebSearch");
      assert.deepEqual(call.texts(), [
        "WebSearch",
        "gpui",
        "9 links · 6.1s",
        "allowed_domains github.com",
        ...letter(look, "S"),
        "Page 1",
        "site1.com",
        ...letter(look, "S"),
        "Page 2",
        "site2.com",
        ...letter(look, "S"),
        "Page 3",
        "site3.com",
        "…",
        "+6 links",
      ]);

      call.press("+6 links");
      const all = call.texts();
      assert.deepEqual(
        titlesIn(all),
        found(9).map((each) => each.title),
      );
      assert.ok(!all.includes("…") && !all.includes(RAW), all.join(" | "));

      call.press("WebSearch");
      assert.deepEqual(call.texts(), ["WebSearch", "gpui", "9 links · 6.1s"]);
    });

    it("counts only the links past the third", () => {
      const three = drawnCall(look, searchRow(found(3)));
      three.press("WebSearch");
      assert.deepEqual(titlesIn(three.texts()), ["Page 1", "Page 2", "Page 3"]);
      assert.ok(!three.texts().includes("…"));

      const four = drawnCall(look, searchRow(found(4)));
      four.press("WebSearch");
      assert.deepEqual(titlesIn(four.texts()), ["Page 1", "Page 2", "Page 3"]);
      assert.ok(four.texts().includes("+1 link"), four.texts().join(" | "));
    });

    it("opens a pressed link's address once, and stays open", () => {
      const call = drawnCall(look, searchRow(found(2)));
      call.press("WebSearch");
      const before = call.texts();
      assert.deepEqual(openedBy(call, "Page 2"), ["https://site2.com/a"]);
      assert.deepEqual(call.texts(), before);
    });

    it("takes no press on a link whose address may not be opened, and still shows its title", () => {
      const call = drawnCall(look, searchRow([{ title: "Run me", url: "javascript:alert(1)" }]));
      call.press("WebSearch");
      assert.ok(call.texts().includes("Run me"));
      assert.equal(call.presses(), 1, "only the call's line takes a press");
    });

    it("opens a page to its prompt, a link to it and the first lines of what it read", () => {
      const call = drawnCall(look, pageRow(result(lines(6))));
      assert.deepEqual(call.texts(), ["WebFetch", "a.com/x", "200 · 84 KB · 2.1s"]);
      call.press("WebFetch");
      const open = call.texts();
      assert.deepEqual(open.slice(3), [
        "prompt what is wrong",
        ...letter(look, "A"),
        "Open the page",
        "a.com",
        "line 1",
        "line 2",
        "line 3",
        "line 4",
        "…",
        "+2 lines",
      ]);
      assert.deepEqual(openedBy(call, "Open the page"), [PAGE]);
    });

    it("opens a search that names no link to its result's first lines", () => {
      for (const [links, closed] of [
        [null, ["WebSearch", "gpui"]],
        [[], ["WebSearch", "gpui", "0 links · 6.1s"]],
      ] as const) {
        const call = drawnCall(look, searchRow(links, result(lines(6))));
        assert.deepEqual(call.texts(), closed);
        call.press("WebSearch");
        assert.deepEqual(resultIn(call.texts()), lines(4).split("\n"));
        assert.ok(call.texts().includes("+2 lines"));
      }
    });

    it("shows the error of a failed search or page closed and open", () => {
      const failed = result("Request failed", true);
      const none = { status: null, bytes: null, durationMs: null };
      const view: ToolView = { kind: "web-page", url: PAGE, ...none };
      for (const [name, row] of [
        ["WebSearch", searchRow(null, failed, null)],
        ["WebFetch", webRow("WebFetch", { url: PAGE, prompt: "p" }, view, failed)],
      ] as const) {
        const call = drawnCall(look, row);
        const errors = (): number => call.texts().filter((text) => text === "Request failed").length;
        assert.equal(errors(), 1, name);
        call.press(name);
        assert.equal(errors(), 1, name);
      }
    });

    it("says nothing of what came back on the line of a running call", () => {
      assert.deepEqual(drawnCall(look, searchRow(null, null, null)).texts(), ["WebSearch", "gpui", "running"]);
      const none = { status: null, bytes: null, durationMs: null };
      const view: ToolView = { kind: "web-page", url: PAGE, ...none };
      const page = drawnCall(look, webRow("WebFetch", { url: PAGE, prompt: "p" }, view, null));
      assert.deepEqual(page.texts(), ["WebFetch", "a.com/x", "running"]);
    });

    it("gives the main value's room to the detail, and cuts a link's title before its site", () => {
      const call = drawnCall(look, searchRow(found(1)));
      const keepsWidth = (text: string): boolean =>
        has(
          call.find((node) => node.children.includes(text)),
          "flex_shrink_0",
        );
      const value = elementsOf(call.line()).find((part) => runs(part).some((run) => run.text === "gpui"));
      assert.ok(value !== undefined && has(value, "flex_1") && argOf(value, "min_w") === leastClosed(look));
      assert.ok(keepsWidth("1 link · 6.1s"), "the detail does not shrink");

      call.press("WebSearch");
      assert.equal(call.layout("Page 1"), "cut");
      // A terminal's link is one line whose site keeps its width; a card's site has its own line, cut at its edge.
      if (look === "cards") assert.equal(call.layout("site1.com"), "cut");
      else assert.ok(keepsWidth("site1.com"), "the site does not shrink");
    });
  });
}

/** Lines with nothing to color, so that each is one run. */
const CODE = ["first line", "second line", "  third line", "fourth line", "last line"];

const programCall = (code: string, outcome: ToolResult | null): ToolCallItem => ({
  ...item({ code }, outcome, "mcp__codemode__codemode"),
  view: { kind: "program", language: "JavaScript", code, about: null },
});
const programRow = (code = CODE.join("\n"), outcome: ToolResult | null = result(lines(7))): ToolCallRow =>
  rowFrom(programCall(code, outcome));

type Message = Extract<ToolView, { kind: "message" }>;
const messageRow = (over: Partial<Message> = {}): ToolCallRow => {
  const view: ToolView = {
    kind: "message",
    to: "coder",
    about: "Fix the nits",
    text: "Please fix them",
    sent: true,
    answer: "Message queued",
    ...over,
  };
  return webRow("SendMessage", {}, view, result('{"success":true}'));
};

const codeIn = (texts: readonly string[]): string[] => texts.filter((text) => CODE.includes(text));

for (const look of LOOKS) {
  describe(`a program, a message and a search for tools, in the ${look} look`, () => {
    it("shows the first three lines of a program under its line, and the rest once their count is pressed", () => {
      const call = drawnCall(look, programRow());
      assert.deepEqual(call.texts(), ["codemode", "5 lines of JavaScript", ...CODE.slice(0, 3), "…", "+2 lines"]);
      assert.deepEqual(call.chevronsOnLines(), ["chevron-right"]);

      call.press("+2 lines");
      assert.deepEqual(call.texts(), ["codemode", "5 lines of JavaScript", ...CODE]);
      assert.deepEqual(resultIn(call.texts()), [], "the result stays closed");
    });

    it("opens a program's result under its code when its line is pressed, without unfolding the code", () => {
      const call = drawnCall(look, programRow());
      call.press("codemode");
      const open = call.texts();
      assert.deepEqual(codeIn(open), CODE.slice(0, 3));
      assert.deepEqual(resultIn(open), lines(4).split("\n"));
      assert.ok(open.indexOf("+2 lines") < open.indexOf("line 1"), open.join(" | "));
      assert.ok(open.includes("+3 lines"), open.join(" | "));
    });

    it("keeps a line of code on one line while the call is closed and wraps it once open", () => {
      const call = drawnCall(look, programRow());
      assert.equal(call.layout(CODE[0] as string), "one line");
      call.press("codemode");
      assert.equal(call.layout(CODE[0] as string), "wrapped");

      const long = drawnCall(look, programRow("x".repeat(5000), null), 1800);
      assert.ok(long.texts().includes(`${"x".repeat(200)}…`), "200 characters and the mark");
      assert.ok(long.texts().every((text) => text.length <= 201));
      long.press("codemode");
      assert.ok(
        long
          .texts()
          .join("")
          .includes(`${"x".repeat(4000)}… 1000 more characters`),
        "as much as a result shows",
      );
    });

    it("colors a program by its syntax, closed and open, and holds its lines together", () => {
      const call = drawnCall(look, programRow("const a = 'x';\n\nread(a);", result("ok")));
      const colored = (): Run[] =>
        call.runs().filter((run) => ["const", " a = ", "'x'", ";", "read", "(a);"].includes(run.text));
      const colors = [
        { text: "const", color: PALETTE.get("ansi5") },
        { text: " a = ", color: PALETTE.get("foreground") },
        { text: "'x'", color: PALETTE.get("ansi2") },
        { text: ";", color: PALETTE.get("foreground") },
        { text: "read", color: PALETTE.get("ansi4") },
        { text: "(a);", color: PALETTE.get("foreground") },
      ];
      assert.deepEqual(colored(), colors);
      assert.ok(call.texts().includes(" "), "an empty line keeps its height");
      call.press("codemode");
      assert.deepEqual(colored(), colors);
    });

    it('cuts a closed line of code with "…" only when it is wider than its column, whatever run stands there', () => {
      // The width a line of 40 characters takes, in pixels, and what each look puts beside it.
      const column = 40 * 7.2 + (look === "cards" ? 113 : 68) + 1;
      const lineOf = (code: string): string => {
        const texts = drawnCall(look, programRow(code, null), column).texts();
        return texts.slice(texts.indexOf("const")).join("");
      };
      const line = (count: number): string => `const R = '${"r".repeat(count - 13)}';`;
      assert.equal(lineOf(line(40)), line(40));
      assert.equal(lineOf(line(41)), `${line(41).slice(0, 39)}…`);
      assert.equal(lineOf(`const a = '${"😀".repeat(30)}';`), `const a = '${"😀".repeat(14)}…`, "none cut in half");
      assert.equal(lineOf(`const a = '${"中".repeat(30)}';`), `const a = '${"中".repeat(14)}…`, "two columns each");
    });

    it("cuts a closed line of code at 200 characters over its colors", () => {
      const call = drawnCall(look, programRow(`const ${"y".repeat(300)} = 1;`, null), 1800);
      const texts = call.texts();
      const at = texts.indexOf("const");
      assert.deepEqual(texts.slice(at, at + 2), ["const", ` ${"y".repeat(194)}…`]);
      assert.ok(!texts.includes("1"), texts.join(" | "));
    });

    it("shows a failed program's code, then its whole error, closed or open", () => {
      const call = drawnCall(look, programRow(CODE.join("\n"), result(ERROR.join("\n"), true)));
      const check = (): void => {
        const errors = call.runs().filter((run) => run.color === PALETTE.get("blocked"));
        assert.deepEqual(
          errors.map((run) => run.text),
          ERROR,
        );
        const texts = call.texts();
        const code = texts.indexOf(CODE[2] as string);
        assert.ok(code >= 0 && code < texts.indexOf("boom"), texts.join(" | "));
      };
      check();
      call.press("codemode");
      check();
    });

    it("shows the code of a program that still runs", () => {
      const call = drawnCall(look, programRow(CODE.join("\n"), null));
      assert.deepEqual(codeIn(call.texts()), CODE.slice(0, 3));
    });

    it("draws the call again when the count of a program's lines is pressed", () => {
      let disclosure = new Disclosure();
      const stamps = new Map<string, string>();
      const turns = new ConversationRows().of([turnOf(programCall(CODE.join("\n"), result("ok")))]);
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
          copied: undefined,
          copy: () => undefined,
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
      pressOn(closedTree, "+2 lines");
      const unfolded = draw();
      assert.notEqual(stamps.get("call-c1"), closed);
      assert.ok(runs(unfolded).some((run) => run.text === CODE[4]));
    });

    it("shows a sent message's line alone while closed, and who, what and the answer once open", () => {
      const call = drawnCall(look, messageRow());
      assert.deepEqual(call.texts(), ["SendMessage", "→ coder · Fix the nits", "sent"]);
      call.press("SendMessage");
      const open = call.texts();
      assert.deepEqual(open.slice(3), ["to coder", "message Please fix them", "Message queued"]);
    });

    it("shows the answer of a message that was not sent while closed, in the blocked color", () => {
      const call = drawnCall(look, messageRow({ sent: false, answer: "No agent of that name" }));
      const blocked = call.runs().filter((run) => run.color === PALETTE.get("blocked"));
      assert.deepEqual(
        blocked.map((run) => run.text),
        ["not sent", "No agent of that name"],
      );
    });

    it("never says (No output) of a search for tools, whose result holds no text", () => {
      for (const names of [["WebSearch"], [], null]) {
        const view: ToolView = { kind: "loaded-tools", query: "select:WebSearch", names };
        const call = drawnCall(look, webRow("ToolSearch", { query: "select:WebSearch" }, view, result("")));
        assert.ok(!call.texts().includes("(No output)"));
        assert.equal(call.presses(), names?.length === 1 ? 1 : 0, JSON.stringify(names));
        if (names?.length === 1) {
          call.press("ToolSearch");
          assert.ok(call.texts().includes("loaded WebSearch"), call.texts().join(" | "));
          assert.ok(!call.texts().includes("(No output)"));
        }
      }
    });
  });
}

const commandRow = (about?: string, outcome: ToolResult | null = result("built"), exitCode: number | null = 0) =>
  webRow(
    "Bash",
    { command: "make" },
    {
      kind: "command",
      command: { kind: "text", text: "make" },
      output: outcome === null ? [] : [{ kind: "text", text: "built" }],
      exitCode,
      ...(about === undefined ? {} : { about }),
    },
    outcome,
  );

for (const look of LOOKS) {
  describe(`what a command says it does, in the ${look} look`, () => {
    it("stands muted after the command's name, cut at the edge, over the command and its output as before", () => {
      const said = drawnCall(look, commandRow("Build the app"));
      const plain = drawnCall(look, commandRow());
      const texts = said.texts();
      assert.deepEqual(texts.slice(0, 2), ["Bash", "Build the app"]);
      assert.equal(said.runs()[1]?.color, PALETTE.get("muted"));
      assert.equal(said.layout("Build the app"), "cut");
      assert.deepEqual(
        texts.filter((text) => text !== "Build the app"),
        plain.texts(),
      );
      assert.ok(plain.texts().includes("built"), plain.texts().join(" | "));
    });

    it("draws no more than the first 200 characters of a long one", () => {
      assert.equal(drawnCall(look, commandRow("x".repeat(5000))).texts()[1], `${"x".repeat(200)}…`);
    });

    it("draws no empty text for a command that says nothing", () => {
      assert.ok(!drawnCall(look, commandRow()).texts().includes(""));
    });
  });
}

const readRow = (outcome: ToolResult | null = result("x"), detail: string | null = "12 lines", path = "/w/src/a.ts") =>
  webRow("Read", { file_path: path }, { kind: "read", path, detail }, outcome);

/** The icon a drawn call marks itself with: the drawing under its mark's id. */
function markOf(tree: ElementNode): ElementNode {
  const mark = findNode(tree, (node) => argOf(node, "id") === "c1-mark");
  assert.ok(mark !== undefined, "the call has no mark");
  return mark;
}

const iconOf = (tree: ElementNode): string =>
  String(markOf(tree).args?.[0]).replace("mods/chat-view/", "").replace(".svg", "");

/** The box that holds the call's mark, which the cards look fills. */
function tileOf(tree: ElementNode): ElementNode {
  const tile = findNode(tree, (node) => elementsOf(node).some((part) => argOf(part, "id") === "c1-mark"));
  assert.ok(tile !== undefined, "the mark has no tile");
  return tile;
}

/** The parts of a closed call's line, in order: the line is what holds the tile first. */
function partsOfLine(tree: ElementNode): ElementNode[] {
  const tile = tileOf(tree);
  const line = findNode(tree, (node) => elementsOf(node)[0] === tile);
  assert.ok(line !== undefined, "the tile starts no line");
  return elementsOf(line);
}

const textsOf = (node: ElementNode): string[] => runs(node).map((run) => run.text);

function holderOf(tree: ElementNode, text: string): ElementNode {
  const holder = findNode(tree, (node) => node.children.includes(text));
  assert.ok(holder !== undefined, `"${text}" is not drawn`);
  return holder;
}

describe("a call's line in the cards look", () => {
  it("is its tile, name, main value, detail in a pill and chevron, in that order", () => {
    const call = drawnCall("cards", searchRow(found(9)));
    const parts = partsOfLine(call.tree());
    assert.deepEqual(parts.map(textsOf), [[], ["WebSearch"], ["gpui"], ["9 links · 6.1s"], []]);
    assert.equal(iconOf(call.tree()), "search");
    assert.match(String(parts[4]?.args?.[0]), /chevron-right\.svg$/);
    const pill = holderOf(call.tree(), "9 links · 6.1s");
    assert.ok(has(pill, "rounded_full"), "the detail stands in a round pill");
    assert.equal(argOf(pill, "bg"), PALETTE.get("raised"));
    assert.equal(argOf(pill, "text_color"), PALETTE.get("muted"));
    assert.equal(argOf(tileOf(call.tree()), "bg"), PALETTE.get("raised"));

    call.press("WebSearch");
    assert.deepEqual(call.chevronsOnLines(), ["chevron-down"]);
  });

  it("marks each kind of call with an icon of its own, and any other with a wrench", () => {
    const view = (made: ToolView) => webRow("tool", { query: "q" }, made, result("x"));
    const rows: [string, ToolCallRow][] = [
      ["file", readRow()],
      ["file", readRow(result("x"), null, "a.ts")],
      ["search", view({ kind: "search", pattern: "a+", detail: null })],
      ["search", searchRow(found(1))],
      ["globe", pageRow(result("x"))],
      ["code", programRow()],
      ["square-terminal", commandRow()],
      ["message-square", messageRow()],
      ["wrench", view({ kind: "other" })],
      ["wrench", view({ kind: "mcp", server: "codegraph", tool: "explore" })],
      ["wrench", view({ kind: "loaded-tools", query: "q", names: [] })],
    ];
    for (const [icon, row] of rows) assert.equal(iconOf(drawnCall("cards", row).tree()), icon, row.name);
  });

  it("says it runs, in the working color and pulsing, when a running call has no detail", () => {
    const tinted = `${PALETTE.get("working")}2b`;
    for (const row of [commandRow(undefined, null, null), readRow(null, null), searchRow(null, null, null)]) {
      const tree = drawnCall("cards", row).tree();
      const pill = holderOf(tree, "running");
      assert.equal(argOf(pill, "bg"), tinted, row.name);
      assert.equal(argOf(pill, "text_color"), PALETTE.get("working"), row.name);
      assert.equal(argOf(tileOf(tree), "bg"), tinted, row.name);
      assert.equal(argOf(markOf(tree), "text_color"), PALETTE.get("working"), row.name);
      assert.ok(has(markOf(tree), "loop"), row.name);
    }
    const detailed = drawnCall("cards", readRow(null, "12 lines")).texts();
    assert.ok(detailed.includes("12 lines") && !detailed.includes("running"), detailed.join(" | "));
    const ran = drawnCall("cards", rowOf({ query: "q" }, result(""))).tree();
    assert.deepEqual(partsOfLine(ran).map(textsOf), [[], ["WebSearch"], ["q"]]);
    assert.ok(!has(markOf(ran), "loop"));
    assert.equal(argOf(markOf(ran), "text_color"), PALETTE.get("muted"));
  });

  it("marks a failed call with a crossed circle and draws its pill in the blocked color", () => {
    const tinted = `${PALETTE.get("blocked")}2b`;
    const failed = result("Request failed", true);
    for (const [row, detail] of [
      [pageRow(failed, { status: 403, bytes: 0, durationMs: 100 }), "403 · 0.1s"],
      [commandRow(undefined, failed, 1), "exit 1"],
    ] as const) {
      const tree = drawnCall("cards", row).tree();
      assert.equal(iconOf(tree), "circle-x", detail);
      assert.equal(argOf(markOf(tree), "text_color"), PALETTE.get("blocked"), detail);
      assert.equal(argOf(tileOf(tree), "bg"), tinted, detail);
      assert.equal(argOf(holderOf(tree, detail), "bg"), tinted, detail);
      assert.equal(argOf(holderOf(tree, detail), "text_color"), PALETTE.get("blocked"), detail);
    }
  });

  it("has no chevron, press or hover tint when it opens to nothing", () => {
    for (const row of [commandRow(), readRow(), rowOf({ query: "q" }, result(""))]) {
      const call = drawnCall("cards", row);
      assert.equal(call.chevrons(), 0, row.name);
      const tree = call.tree();
      const tile = tileOf(tree);
      const line = findNode(tree, (node) => elementsOf(node)[0] === tile);
      assert.ok(line !== undefined && !has(line, "hover") && !has(line, "on_click"), row.name);
    }
    const opens = drawnCall("cards", rowOf({ query: "q", limit: 1 }, null));
    const hover = argOf(opens.line(), "hover") as ElementNode | undefined;
    assert.equal(hover && argOf(hover, "bg"), `${PALETTE.get("raised")}99`);
  });

  it("keeps its pill and chevron whole and cuts its main value", () => {
    const call = drawnCall("cards", searchRow(found(1)));
    const [, , main, pill, chevron] = partsOfLine(call.tree());
    assert.ok(main !== undefined && has(main, "flex_1") && argOf(main, "min_w") === 0);
    assert.equal(call.layout("gpui"), "cut");
    assert.ok(pill !== undefined && has(pill, "flex_shrink_0"), "the pill does not shrink");
    assert.ok(chevron !== undefined && has(chevron, "flex_shrink_0"), "the chevron does not shrink");

    const read = drawnCall("cards", readRow());
    assert.equal(read.layout("a.ts"), "cut");
    assert.equal(read.runs().find((run) => run.text === "src/")?.color, PALETTE.get("dim"));
    assert.equal(read.runs().find((run) => run.text === "a.ts")?.color, PALETTE.get("muted"));
  });

  it("opens to what starts under its name", () => {
    const call = drawnCall("cards", rowOf({ query: "q", limit: 1 }, null));
    call.press("WebSearch");
    const body = findNode(call.tree(), (node) => has(node, "pl") && textsOf(node).includes("limit 1"));
    assert.ok(body !== undefined);
    assert.equal(Number(argOf(body, "pl")) - Number(argOf(call.line(), "px")), 36);
  });

  it("holds the count of a program's lines inside its well", () => {
    const call = drawnCall("cards", programRow());
    const well = findNode(call.tree(), (node) => argOf(node, "id") === "c1-code");
    assert.ok(well !== undefined);
    assert.equal(argOf(well, "bg"), PALETTE.get("background"));
    assert.deepEqual(textsOf(well), [...CODE.slice(0, 3), "…", "+2 lines"]);
    call.press("+2 lines");
    assert.ok(call.texts().includes(CODE[4] as string) && !call.texts().includes("+2 lines"));
  });
});

/** The rows of link cards of an opened search, each as its cells. */
function linkRows(tree: ElementNode): ElementNode[][] {
  const isLink = (node: ElementNode): boolean => /^c1-link-\d+$/.test(String(argOf(node, "id")));
  const holdsCells = (node: ElementNode): boolean => elementsOf(node).some((cell) => elementsOf(cell).some(isLink));
  const rowsIn = (node: ElementNode): ElementNode[][] =>
    holdsCells(node) ? [elementsOf(node)] : elementsOf(node).flatMap(rowsIn);
  return rowsIn(tree);
}

function openedSearch(links: readonly { title: string; url: string }[], column = 900) {
  const call = drawnCall("cards", searchRow(links), column);
  call.press("WebSearch");
  return call;
}

describe("a search's links in the cards look", () => {
  it("stand in as many columns as fit at 250 pixels each, one in a narrow pane", () => {
    for (const [column, perRow] of [
      [420, [1, 1, 1]],
      [571, [1, 1, 1]],
      [572, [2, 2]],
      [960, [3]],
    ] as const)
      assert.deepEqual(
        linkRows(openedSearch(found(9), column).tree()).map((row) => row.length),
        perRow,
        String(column),
      );
  });

  it("are all of one width, those of the last row too", () => {
    const rows = linkRows(openedSearch(found(3), 572).tree());
    assert.deepEqual(
      rows.map((row) => row.map(textsOf)),
      [
        [
          ["S", "Page 1", "site1.com"],
          ["S", "Page 2", "site2.com"],
        ],
        [["S", "Page 3", "site3.com"], []],
      ],
    );
    for (const cell of rows.flat()) assert.ok(has(cell, "flex_1") && argOf(cell, "min_w") === 0);
  });

  it("show their site's first letter, or their title's when they have no site, both texts cut at the edge", () => {
    const call = openedSearch([
      { title: "Guide", url: "https://www.example.com/a" },
      { title: "run me", url: "javascript:alert(1)" },
    ]);
    assert.deepEqual(linkRows(call.tree()).flat().map(textsOf), [["E", "Guide", "example.com"], ["R", "run me"], []]);
    assert.equal(call.layout("Guide"), "cut");
    assert.equal(call.layout("example.com"), "cut");
  });

  it("show more border while the pointer is over one that opens, and take a press only then", () => {
    const call = openedSearch([
      { title: "Guide", url: "https://example.com" },
      { title: "Run me", url: "javascript:alert(1)" },
    ]);
    const card = (at: number): ElementNode => {
      const node = findNode(call.tree(), (each) => argOf(each, "id") === `c1-link-${at}`);
      assert.ok(node !== undefined);
      return node;
    };
    const over = argOf(card(0), "hover") as ElementNode | undefined;
    assert.ok(over !== undefined && argOf(over, "border_color") !== argOf(card(0), "border_color"));
    assert.equal(argOf(card(1), "hover"), undefined);
    assert.equal(argOf(card(1), "on_click"), undefined);
    assert.deepEqual(openedBy(call, "Guide"), ["https://example.com"]);
  });
});

describe("a tool group in the cards look", () => {
  const drawnGroup = (
    call: ToolCallItem,
    column: number,
    disclosure = new Disclosure(),
    { near, within }: { near?: NearEnv; within?: NearList } = {},
  ) => {
    const stamps = new Map<string, string>();
    const env: DrawEnv = {
      palette: PALETTE,
      look: "cards",
      mono: "",
      disclosure,
      mounted: new Set(),
      heights: new Map(),
      entering: new Set(),
      toggle: () => undefined,
      copied: undefined,
      copy: () => undefined,
      measured: () => undefined,
      width: 960,
      column,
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
      ...(near === undefined ? {} : { near }),
    };
    const [turn] = new ConversationRows().of([turnOf(call)]);
    assert.ok(turn !== undefined);
    return { tree: treeOf(drawTurn(env, turn, { least: undefined, within })), stamp: stamps.get("call-c1") };
  };

  it("is a faint card with a header of 42 pixels over its calls, which stand with no gap", () => {
    const { tree } = drawnGroup(item({ query: "q" }, result("found")), 900);
    const card = findNode(tree, (node) => argOf(node, "bg") === `${PALETTE.get("raised")}48`);
    assert.ok(card !== undefined, "the card has its own faint fill");
    const header = findNode(card, (node) => has(node, "on_click"));
    assert.equal(header === undefined ? undefined : argOf(header, "h"), 42);
    const calls = findNode(card, (node) => has(node, "border_t"));
    assert.ok(calls !== undefined);
    assert.deepEqual([argOf(calls, "p"), argOf(calls, "gap")], [6, 0]);
  });

  it("tells the list of its calls what stands over the first one and between two of them, as they are drawn", () => {
    const told: { gap: number; inset: number }[] = [];
    const list = {
      parts: (items: readonly unknown[], { gap }: ListDraw, inset = 0): readonly WindowPart[] => {
        told.push({ gap, inset });
        return items.map((_, index) => ({ kind: "item", index, least: undefined, within: list }));
      },
    } as unknown as NearList;
    const near: NearEnv = {
      measured: () => undefined,
      moves: () => false,
      loads: () => false,
      ahead: () => undefined,
    };
    const { tree } = drawnGroup(item({ query: "q" }, result("found")), 900, undefined, { near, within: list });
    const card = findNode(tree, (node) => argOf(node, "bg") === `${PALETTE.get("raised")}48`);
    assert.ok(card !== undefined);
    const header = findNode(card, (node) => has(node, "on_click"));
    const calls = findNode(card, (node) => has(node, "border_t"));
    assert.ok(header !== undefined && calls !== undefined);
    const over = [argOf(card, "border"), argOf(header, "h"), argOf(calls, "border_t"), argOf(calls, "p")].map(Number);
    assert.deepEqual(told.at(-1), {
      gap: argOf(calls, "gap"),
      inset: over.reduce((sum, height) => sum + height, 0),
    });
  });

  it("stands a picture of a result under the call's name, where what the call opens to stands", () => {
    const picture: ImageReference = {
      kind: "image",
      line: 1,
      start: 2,
      end: 3,
      mediaType: "image/png",
      bytes: 9,
    };
    const call = item({ query: "q" }, { ...result("found"), images: [picture] });
    const { tree } = drawnGroup(call, 900, new Disclosure().toggled({ id: "c1#call", defaultOpen: false }));
    const leftOf = (holds: (node: ElementNode) => boolean): unknown => {
      const box = findNode(tree, (node) => has(node, "pl") && findNode(node, holds) !== undefined);
      assert.ok(box !== undefined);
      return argOf(box, "pl");
    };
    const picturesLeft = leftOf((node) => argOf(node, "id") === "image-1:2:3");
    assert.equal(picturesLeft, 44);
    assert.equal(
      picturesLeft,
      leftOf((node) => node.children.includes("found")),
    );
  });

  it("draws a program again at another width while its lines are cut to it", () => {
    const call = programCall(CODE.join("\n"), result("x"));
    assert.notEqual(drawnGroup(call, 420).stamp, drawnGroup(call, 960).stamp);
    const open = new Disclosure().toggled({ id: "c1#call", defaultOpen: false });
    assert.equal(drawnGroup(call, 420, open).stamp, drawnGroup(call, 960, open).stamp);
  });

  it("draws a call again at another width only while its links stand in columns", () => {
    const view: ToolView = { kind: "web-search", query: "gpui", links: found(3), durationMs: 10 };
    const call: ToolCallItem = { ...item({ query: "gpui" }, result("x")), view };
    assert.equal(drawnGroup(call, 420).stamp, drawnGroup(call, 960).stamp);
    const open = new Disclosure().toggled({ id: "c1#call", defaultOpen: false });
    assert.notEqual(drawnGroup(call, 420, open).stamp, drawnGroup(call, 960, open).stamp);
  });
});

const part = (text: string) => ({ kind: "text" as const, text });

const CHANGE: DiffHunk = {
  oldStart: 41,
  newStart: 41,
  lines: [
    { op: "context", text: part("const parts = [") },
    { op: "remove", text: part("  mono(env, json),") },
    { op: "add", text: part("  mono(env, main),") },
    { op: "context", text: part("];") },
  ],
};

/** A change that keeps that many lines, which is how a long one reads. */
const longChange = (count: number): DiffHunk => ({
  oldStart: 1,
  newStart: 1,
  lines: Array.from({ length: count }, (_, at) => ({ op: "context" as const, text: part(`line ${at + 1}`) })),
});

function editRowOf(over: Partial<EditView> = {}, outcome: ToolResult | null = result("ok")): EditRow {
  const view: EditView = {
    kind: "edit",
    path: "/w/view/draw-tools.ts",
    change: "update",
    hunks: [CHANGE],
    added: 1,
    removed: 1,
    omitted: 0,
    ...over,
  };
  const [turn] = new ConversationRows().of([turnOf({ ...item({}, outcome, "Edit"), view })]);
  const row = turn?.rows.find((each): each is EditRow => each.kind === "edit");
  assert.ok(row !== undefined, "there is a change");
  return row;
}

function drawnEdit(draw: typeof drawEdit, row: EditRow) {
  let disclosure = new Disclosure();
  const toggle = (fold: { id: string; defaultOpen: boolean }): void => void (disclosure = disclosure.toggled(fold));
  const tree = (): ElementNode =>
    treeOf(
      draw(
        { palette: PALETTE, mono: "Mono", column: 420, disclosure, toggle, copied: undefined, copy: () => undefined },
        row,
      ),
    );
  return { tree, texts: (): string[] => textsOf(tree()), press: (text: string): void => pressOn(tree(), text) };
}

/** The drawn lines of a change, which are what has the line height of a diff. */
const diffLines = (tree: ElementNode): ElementNode[] =>
  allNodes(tree).filter((node) => argOf(node, "line_height") === 1.7);

/** Each line as its number, its mark and its words. */
const written = (tree: ElementNode): string[][] =>
  diffLines(tree).map((line) => {
    const [number = "", mark = "", ...words] = textsOf(line);
    return [number, mark, words.join("")];
  });

describe("a change to a file in the terminal look", () => {
  it("is drawn as its snapshot says: ran, long, failed, running and with nothing changed", (t) => {
    const rows = [
      editRowOf(),
      editRowOf({ hunks: [longChange(41)], omitted: 7 }),
      editRowOf({}, result("No match", true)),
      editRowOf({}, null),
      editRowOf({ hunks: [], added: 0, removed: 0 }),
    ];
    t.assert.snapshot(rows.map((row) => outline(drawnEdit(drawEdit, row).tree())));
  });
});

/** The elements with a line at their top, bottom or left. */
const ruled = (tree: ElementNode): ElementNode[] =>
  allNodes(tree).filter((node) => has(node, "border_t") || has(node, "border_b") || has(node, "border_l"));

describe("the line of a call in the terminal look", () => {
  const lineOf = (row: ToolCallRow): ElementNode[] => {
    const [first] = elementsOf(drawnCall("terminal", row).tree());
    assert.ok(first !== undefined);
    return elementsOf(first);
  };

  it("holds the mark, the name, what it did with the chevron beside it, and what it came to at the right end", () => {
    const view: ToolView = { kind: "web-search", query: "gpui", links: found(3), durationMs: 6000 };
    const parts = lineOf(webRow("WebSearch", { query: "gpui" }, view, result("x")));
    assert.deepEqual(parts.map(textsOf), [[], ["WebSearch"], ["gpui"], ["3 links · 6s"]]);
    const [, , did, came] = parts;
    assert.ok(did !== undefined && came !== undefined);
    assert.ok(has(did, "flex_1"), "what it came to is pushed to the edge");
    assert.deepEqual(
      elementsOf(did).map((part) => part.tag),
      ["div", "svg"],
    );
    assert.equal(argOf(came, "text_color"), PALETTE.get("dim"));
  });

  it("says in the working color that a call of any kind runs, over an exit status or a count still to come", () => {
    for (const row of [rowOf({ query: "q" }, null), commandRow("Build", null, null), readRow(null, null)]) {
      const last = lineOf(row).at(-1);
      assert.ok(last !== undefined);
      assert.deepEqual(runs(last), [{ text: "running", color: PALETTE.get("working") }], row.name);
    }
  });

  it("says in the blocked color what a failed call came to", () => {
    const last = lineOf(messageRow({ sent: false })).at(-1);
    assert.ok(last !== undefined);
    assert.deepEqual(runs(last), [{ text: "not sent", color: PALETTE.get("blocked") }]);
  });

  it("stands an error under the call's name, with no mark before it", () => {
    const tree = drawnCall("terminal", rowOf({ query: "q" }, result("boom", true))).tree();
    const line = elementsOf(tree)[0];
    assert.ok(line !== undefined);
    const mark = elementsOf(line)[0];
    const error = findNode(tree, (node) => has(node, "pl") && textsOf(node).join() === "boom");
    assert.ok(mark !== undefined && error !== undefined, "the error stands alone in a box");
    assert.equal(argOf(error, "pl"), Number(argOf(mark, "w")) + Number(argOf(line, "gap")));
  });
});

describe("the lines of a change in the terminal look", () => {
  it("start at the left of their call, with no rule beside them", () => {
    const tree = drawnEdit(drawEdit, editRowOf()).tree();
    assert.deepEqual(ruled(tree), []);
    const [, body] = elementsOf(tree);
    assert.ok(body !== undefined);
    assert.deepEqual([elementsOf(body).length, has(body, "pl"), has(body, "px")], [4, false, false]);
  });
});

const cardOf = (tree: ElementNode): ElementNode => {
  const card = findNode(tree, (node) => argOf(node, "id") === "edit-c1");
  assert.ok(card !== undefined, "the change has no card");
  return card;
};

function headerOf(tree: ElementNode): ElementNode {
  const [header] = elementsOf(cardOf(tree));
  assert.ok(header !== undefined);
  return header;
}

describe("a change to a file in the cards look", () => {
  it("is a faint card whose 42 pixel header holds a tile, its title, its file and its counts as plain words", () => {
    const tree = drawnEdit(drawCardsEdit, editRowOf()).tree();
    const card = cardOf(tree);
    assert.deepEqual([argOf(card, "rounded"), argOf(card, "bg")], [12, `${PALETTE.get("raised")}48`]);
    const header = headerOf(tree);
    assert.deepEqual([argOf(header, "h"), argOf(header, "px")], [42, 14]);
    assert.deepEqual(textsOf(header), ["Update", "view/", "draw-tools.ts", "+1", "−1"]);
    assert.deepEqual([iconOf(tree), argOf(tileOf(tree), "size")], ["square-pen", 26]);
    assert.equal(argOf(tileOf(tree), "bg"), PALETTE.get("raised"));
    assert.ok(has(holderOf(header, "Update"), "font_semibold"), "the title is semibold");
    for (const text of ["Update", "view/", "draw-tools.ts"])
      assert.equal(argOf(holderOf(header, text), "font_family"), "Mono", text);
    assert.equal(argOf(holderOf(header, "view/"), "text_color"), PALETTE.get("muted"));
    assert.equal(argOf(holderOf(header, "draw-tools.ts"), "text_color"), PALETTE.get("foreground"));
    const terminal = drawnEdit(drawEdit, editRowOf()).tree();
    for (const count of ["+1", "−1"])
      assert.equal(argOf(holderOf(header, count), "text_color"), argOf(holderOf(terminal, count), "text_color"), count);
    assert.equal(
      findNode(header, (node) => has(node, "rounded_full")),
      undefined,
      "no count stands in a pill",
    );
  });

  it("draws under a line, on the background, the terminal look's lines with one gutter and no bar", () => {
    const tree = drawnEdit(drawCardsEdit, editRowOf()).tree();
    const [, body] = elementsOf(cardOf(tree));
    assert.ok(body !== undefined, "lines follow the header");
    assert.deepEqual(
      [argOf(body, "bg"), argOf(body, "py"), argOf(body, "border_t")],
      [PALETTE.get("background"), 6, 1],
    );
    assert.deepEqual(written(body), [
      ["41", " ", "const parts = ["],
      ["42", "-", "  mono(env, json),"],
      ["42", "+", "  mono(env, main),"],
      ["43", " ", "];"],
    ]);
    assert.deepEqual(diffLines(body), diffLines(drawnEdit(drawEdit, editRowOf()).tree()));
    assert.deepEqual(ruled(tree), [body], "the line under the header is the only one");
    const [, removed] = diffLines(body);
    assert.ok(removed !== undefined);
    assert.equal(argOf(holderOf(removed, "42"), "text_color"), PALETTE.get("dim"));
    assert.equal(argOf(holderOf(removed, "-"), "text_color"), PALETTE.get("foreground"));
    assert.equal(argOf(removed, "bg"), "#2b1b1f");
    assert.equal(layoutOf(body, "];"), "cut");
  });

  it("says no changes in its header, with no line under it, for a change that changed nothing", () => {
    const tree = drawnEdit(drawCardsEdit, editRowOf({ hunks: [], added: 0, removed: 0 })).tree();
    assert.ok(textsOf(headerOf(tree)).includes("no changes"));
    assert.equal(elementsOf(cardOf(tree)).length, 1);
    assert.deepEqual(ruled(tree), []);
  });

  it("shows the rest of a long change once its count is pressed, and counts the lines left out", () => {
    const call = drawnEdit(drawCardsEdit, editRowOf({ hunks: [longChange(45)], omitted: 7 }));
    assert.equal(diffLines(call.tree()).length, 40);
    assert.ok(call.texts().includes("+5 lines") && call.texts().includes("… +7 lines"), call.texts().join(" | "));
    call.press("+5 lines");
    assert.equal(diffLines(call.tree()).length, 45);
    assert.ok(!call.texts().includes("+5 lines") && call.texts().includes("… +7 lines"));
  });

  it("marks a failed change with a crossed circle on the blocked tint, its error in a well", () => {
    const tree = drawnEdit(drawCardsEdit, editRowOf({}, result("No match found", true))).tree();
    assert.equal(iconOf(tree), "circle-x");
    assert.equal(argOf(markOf(tree), "text_color"), PALETTE.get("blocked"));
    assert.equal(argOf(tileOf(tree), "bg"), `${PALETTE.get("blocked")}2b`);
    const well = findNode(tree, (node) => argOf(node, "id") === "c1-error");
    assert.ok(well !== undefined, "the error has no well");
    assert.deepEqual(runs(well), [{ text: "No match found", color: PALETTE.get("blocked") }]);
  });

  it("has its tile on the working tint, pulsing, while the change runs", () => {
    const tree = drawnEdit(drawCardsEdit, editRowOf({}, null)).tree();
    assert.equal(iconOf(tree), "square-pen");
    assert.equal(argOf(markOf(tree), "text_color"), PALETTE.get("working"));
    assert.equal(argOf(tileOf(tree), "bg"), `${PALETTE.get("working")}2b`);
    assert.ok(has(markOf(tree), "loop"));
  });
});
