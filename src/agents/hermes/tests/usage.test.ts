import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FollowLine } from "@herdr-ade/agent-port";
import { HermesUsageTally } from "#hermes/usage.ts";
import { line, person, recorded, reply } from "./lines.ts";

// The usage a Hermes session records, from one the real Hermes wrote and from messages made here in the same shape.

const NOTHING = { model: null, context: null, tokens: null, costUsd: null, windows: [] };

const tallied = (...pages: (readonly FollowLine[])[]) => {
  const tally = new HermesUsageTally();
  for (const page of pages) tally.add(page);
  return tally;
};
const spending = (input: number, cost: number | null = null) => ({
  session: { model: "a-model", input, output: 1, cacheRead: 2, cacheWrite: 3, cost },
});
const tokens = (input: number) => ({ input, output: 1, cacheRead: 2, cacheWrite: 3 });

describe("the usage a Hermes session records", () => {
  it("is the model and the tokens of the whole session, of a real one with no price", () => {
    const tally = tallied(recorded("tools.jsonl"));
    const spent = { input: 3300, output: 495, cacheRead: 660, cacheWrite: 0 };
    assert.deepEqual(tally.usage(), { ...NOTHING, model: "fake-model", tokens: spent });
    assert.equal(tally.isWhole(), true);
  });

  it("is what the last delivery told, with the cost of a model whose price Hermes knows", () => {
    const [older, newer] = [[reply(2, "a", spending(5))], [reply(4, "b", spending(9, 0.25))]];
    assert.deepEqual(tallied(older, newer).usage(), { ...NOTHING, model: "a-model", tokens: tokens(9), costUsd: 0.25 });
    assert.deepEqual(tallied(newer, older).usage(), { ...NOTHING, model: "a-model", tokens: tokens(5) });
  });

  it("is nothing known before a message tells it, and once cleared", () => {
    const broken = [person(2, "a"), line('{"role":"assistant"', 3)];
    assert.deepEqual(tallied(broken).usage(), NOTHING);
    assert.equal(tallied(broken).isWhole(), false);
    assert.equal(tallied([person(1, "a")]).usage().tokens, null);
    const tally = tallied(recorded("tools.jsonl"));
    tally.clear();
    assert.deepEqual(tally.usage(), NOTHING);
  });
});
