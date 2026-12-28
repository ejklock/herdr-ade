import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FollowLine } from "@herdr-ade/agent-port";
import { CrushUsageTally } from "#crush/usage.ts";
import { line, person, recorded, reply } from "./lines.ts";

// The usage a Crush session records, from one the real Crush wrote and from messages made here in the same shape.

const NOTHING = { model: null, context: null, tokens: null, costUsd: null, windows: [] };

const tallied = (...pages: (readonly FollowLine[])[]) => {
  const tally = new CrushUsageTally();
  for (const page of pages) tally.add(page);
  return tally;
};
const costing = (cost: number, model = "a-model") => ({ model, session: { prompt: 9, completion: 1, cost } });

describe("the usage a Crush session records", () => {
  it("is the model and what the whole session cost, of a real one", () => {
    const tally = tallied(recorded("tools.jsonl"));
    const { cost } = JSON.parse(recorded("tools.jsonl")[0]?.text ?? "").session;
    assert.ok(cost > 0);
    assert.deepEqual(tally.usage(), { ...NOTHING, model: "fake-model", costUsd: cost });
    assert.equal(tally.isWhole(), true);
  });

  it("is what the last delivery told, and the model of the last message in the session", () => {
    const [older, newer] = [[reply(2, "a", costing(0.5, "old"))], [reply(4, "b", costing(0.25, "new"))]];
    assert.deepEqual(tallied(newer, older).usage(), { ...NOTHING, model: "new", costUsd: 0.5 });
    assert.deepEqual(tallied(older, newer).usage(), { ...NOTHING, model: "new", costUsd: 0.25 });
  });

  it("is nothing known before a message tells it, of a model with no price, and once cleared", () => {
    const broken = [line('{"role":"assistant"', 1), person(2, "a"), reply(3, "b", { model: "", session: null })];
    assert.deepEqual(tallied(broken).usage(), NOTHING);
    assert.equal(tallied(broken).isWhole(), false);
    assert.equal(tallied([reply(1, "a", costing(0))]).usage().costUsd, null);
    const tally = tallied(recorded("tools.jsonl"));
    tally.clear();
    assert.deepEqual(tally.usage(), NOTHING);
  });
});
