// The usage strip as it is drawn over the kit's stand-ins: which columns are there, in which order, and their words.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { UsageSnapshot } from "@herdr-ade/agent-port";
import { Palette } from "@herdr-ade/look";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import "../conversation/bench-mounted.ts";
import { idOf } from "../conversation/card-driver.ts";

const { drawUsageBar } = await import("#ui/usage-bar/view/draw-usage-bar.ts");

const FULL: UsageSnapshot = {
  version: 1,
  agent: "claude-code",
  terminal: "t1",
  at: "2026-12-26T12:00:00.000Z",
  model: "claude-opus-5-6",
  context: { used: 84_000, size: 200_000 },
  tokens: { input: 1000, output: 900, cacheRead: 56_600, cacheWrite: 15_500 },
  costUsd: 1.5,
  limitsNote: null,
  windows: [
    { id: "five_hour", label: "5h", usedPercent: 24, resetsAt: "2099-01-01T00:00:00Z", minutes: 300 },
    { id: "seven_day", label: "7d", usedPercent: 92, resetsAt: null, minutes: 10_080 },
  ],
};
const strip = (usage: UsageSnapshot | undefined): ElementNode[] =>
  drawUsageBar({ palette: new Palette({ foreground: "#101010" }), ticking: (_key, read) => read() }, usage).map(
    (element) => elementTree(element) as ElementNode,
  );

const callOf = (node: ElementNode | undefined, name: string): unknown =>
  node?.calls.find((call) => call.name === name)?.args[0];

const linesOf = (node: ElementNode | string): string[] =>
  typeof node === "string" ? [node] : node.children.flatMap(linesOf);

/** The columns of the strip, in the order they are drawn: each one's id and words. */
const columnsOf = (usage: UsageSnapshot | undefined): string[][] =>
  strip(usage).flatMap((drawn) =>
    drawn.children.map((column) => [String(idOf(column as ElementNode)), ...linesOf(column)]),
  );

const idsOf = (usage: UsageSnapshot | undefined) => columnsOf(usage).map(([id]) => id);

describe("the usage strip", () => {
  it("has one column for the context, each limit window, the cache and the cost, the ones to keep in a narrow pane first", () => {
    assert.deepEqual(strip(FULL).map(idOf), ["chat-usage"]);
    assert.deepEqual(columnsOf(FULL), [
      ["usage-context", "Context", "42%", "84k of 200k"],
      ["usage-window-five_hour", "5h limit", "24%", columnsOf(FULL)[1]?.[3]],
      ["usage-window-seven_day", "7d limit", "92%"],
      ["usage-cache", "Cache", "77%", "56.6k read"],
      ["usage-cost", "Cost", "$1.50", "this session"],
    ]);
    assert.match(columnsOf(FULL)[1]?.[3] ?? "", /^\d+d \d+h left$/);
  });

  it("announces each measure with its percent", () => {
    const [drawn] = strip(FULL);
    const label = "Context: 84k of 200k tokens";
    const progress = findNode(drawn as ElementNode, (node) => callOf(node, "accessibility_label") === label);
    assert.equal(callOf(progress, "value"), 42);
  });

  it("fills the bar of a limit in the accent, amber from 80 % and red from 90 %", () => {
    const theme = { foreground: "#101010", accent: "#0000ff", ansi1: "#ff0000", ansi3: "#8f5d00" };
    const env = { palette: new Palette(theme), ticking: (_key: string, read: () => string) => read() };
    const fillAt = (usedPercent: number): unknown => {
      const windows = [{ id: "w", label: "5h", usedPercent, resetsAt: null, minutes: null }];
      const [drawn] = drawUsageBar(env, { ...FULL, context: null, windows }).map(
        (el) => elementTree(el) as ElementNode,
      );
      return callOf(
        findNode(drawn as ElementNode, (node) => idOf(node) === "usage-window-w-fill"),
        "bg",
      );
    };
    assert.deepEqual([79, 80, 89, 90].map(fillAt), ["#0000ff", "#e09a1f", "#e09a1f", "#ff0000"]);
  });

  it("says the cost is counted at API prices, since a plan does not bill it", () => {
    const [drawn] = strip({ ...FULL, context: null, tokens: null, windows: [] });
    const cost = findNode(drawn as ElementNode, (node) => idOf(node) === "usage-cost");
    assert.equal(callOf(cost, "tooltip"), "Cost of the session at API prices");
  });

  it("warns when the pace ends a limit before it resets", () => {
    const resetsAt = new Date(Date.now() + 150 * 60_000).toISOString();
    const fast = { id: "five_hour", label: "5h", usedPercent: 80, resetsAt, minutes: 300 };
    const [column] = columnsOf({ ...FULL, context: null, windows: [fast] });
    assert.deepEqual(column?.slice(0, 2), ["usage-window-five_hour", "5h limit"]);
    assert.match(column?.[2] ?? "", /^↯ 3[67]m$/);
  });

  it("leaves out each part the agent does not report, the limits too", () => {
    const some = { ...FULL, context: null, costUsd: null, windows: [], limitsNote: "The account has no plan limits" };
    assert.deepEqual(idsOf(some), ["usage-cache"]);
  });

  it("is not drawn with no usage, nor for one that says nothing", () => {
    assert.deepEqual(strip(undefined), []);
    assert.deepEqual(strip({ ...FULL, context: null, tokens: null, costUsd: null, windows: [] }), []);
  });
});
