import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine } from "@herdr-ade/agent-port";
import { GrokUsageTally } from "#grok/usage.ts";
import { asked, over, person, recorded, reply, update } from "./lines.ts";

// The usage a Grok session records, from ones the real Grok wrote and from lines made here in the same shape for what those
// did not hold.

const NOTHING = { model: null, context: null, tokens: null, costUsd: null, windows: [] };

const tallied = (lines: readonly FollowLine[], windowSize?: () => number | undefined) => {
  const tally = new GrokUsageTally(windowSize);
  tally.add(lines);
  return tally;
};

const turn = (inputTokens: number, outputTokens: number, more: object = {}) =>
  over("end_turn", { usage: { inputTokens, outputTokens, costUsdTicks: 5_000_000_000, ...more } });

/** A line of the conversation with how much of the context it fills after it. */
const filling = (totalTokens: number, text = "x") =>
  JSON.stringify({
    ...JSON.parse(reply(text)),
    params: { ...JSON.parse(reply(text)).params, _meta: { totalTokens, requestTrimmedTokens: 0 } },
  });

describe("the usage a Grok session records", () => {
  it("is every turn's of a real one, the cached tokens apart from the input, and its cost", () => {
    const { model, tokens, costUsd } = tallied(recorded("usage.jsonl")).usage();
    assert.deepEqual([model, tokens], ["fake-model", { input: 800, output: 100, cacheRead: 1200, cacheWrite: 0 }]);
    assert.equal(costUsd?.toFixed(5), "0.02538");
  });

  it("counts a turn the person stopped too", () => {
    const used = recorded("stopped.jsonl").flatMap(({ text }) => JSON.parse(text).params.update.usage ?? []);
    assert.equal(used.length, 9);
    assert.equal(
      tallied(recorded("stopped.jsonl")).usage().tokens?.input,
      used.reduce((sum: number, { inputTokens }) => sum + inputTokens, 0),
    );
  });

  it("is nothing known before a line tells it", () => {
    assert.deepEqual(tallied([]).usage(), NOTHING);
    const none = [over(), '{"params":{"update":{"sessionUpdate":"turn_completed"', over("end_turn", { usage: {} })];
    assert.deepEqual(tallied(linesOfFile(none)).usage(), NOTHING);
  });

  it("has a cost only when every turn told all of its own", () => {
    const costOf = (...lines: string[]) => tallied(linesOfFile(lines)).usage().costUsd;
    assert.equal(costOf(turn(10, 1), turn(20, 2)), 1);
    assert.equal(costOf(turn(10, 1), turn(20, 2, { costUsdTicks: undefined })), null);
    assert.equal(costOf(turn(10, 1, { costIsPartial: true }), turn(20, 2)), null);
    assert.equal(costOf(turn(10, 1, { usageIsIncomplete: true })), null);
  });

  it("fills a context as large as Grok tells beside the file, else as large as a line told", () => {
    const lines = linesOfFile([filling(900), update("auto_compact_started", { context_window: 1000 }), filling(400)]);
    assert.deepEqual(tallied(lines).usage().context, { used: 400, size: 1000 });
    assert.deepEqual(tallied(lines, () => 2000).usage().context, { used: 400, size: 2000 });
    assert.equal(tallied(linesOfFile([filling(900)])).usage().context, null);
  });

  it("is not told by what a conversation quotes", () => {
    const quoted = filling(7) + turn(1000, 1000);
    const lines = linesOfFile([person(quoted), asked("write", { content: quoted }), filling(900, quoted)]);
    const { tokens, context } = tallied(lines, () => 1000).usage();
    assert.deepEqual([tokens, context], [null, { used: 900, size: 1000 }]);
  });

  it("is the same in whatever order the pages come", () => {
    const lines = linesOfFile([
      person("a", 0, { modelId: "one" }),
      filling(10),
      turn(10, 1),
      person("b", 1, { modelId: "two" }),
      filling(20),
      turn(20, 2),
    ]);
    const tally = tallied(lines.slice(3), () => 100);
    tally.add(lines.slice(0, 3));
    assert.deepEqual(tally.usage(), tallied(lines, () => 100).usage());
    assert.deepEqual([tally.usage().model, tally.usage().context?.used, tally.isWhole()], ["two", 20, false]);
  });

  it("is nothing known again once cleared", () => {
    const tally = tallied(recorded("usage.jsonl"));
    tally.clear();
    assert.deepEqual(tally.usage(), NOTHING);
  });
});
