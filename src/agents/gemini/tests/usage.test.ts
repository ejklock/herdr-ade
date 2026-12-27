import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine } from "@herdr-ade/agent-port";
import { GeminiUsageTally } from "#gemini/usage.ts";
import { message, person, recorded } from "./lines.ts";

// The usage a Gemini conversation records, summed from one the real Gemini wrote and from lines made here in the same shape
// for what that one did not hold: cached tokens, thoughts and another model.

const NOTHING = { model: null, context: null, tokens: null, costUsd: null, windows: [] };

const counted = (id: string, tokens: object, model = "gemini-2.5-pro") =>
  message(id, "gemini", { content: "ok", model, tokens });
const tokens = (input: number, output: number, rest: object = {}) => ({
  input,
  output,
  cached: 0,
  thoughts: 0,
  tool: 0,
  total: input + output,
  ...rest,
});

const tallied = (lines: readonly FollowLine[]) => {
  const tally = new GeminiUsageTally();
  tally.add(lines);
  return tally;
};

describe("the usage a Gemini conversation records", () => {
  it("is each message's of a real one counted once, and the context of the last", () => {
    const seen = new Map<string, number>();
    for (const { text } of recorded("tools.jsonl")) {
      const { id, tokens: of } = JSON.parse(text);
      if (of) seen.set(id, of.input);
    }
    const { model, context, tokens: sum } = tallied(recorded("tools.jsonl")).usage();
    assert.equal(model, "gemini-2.5-pro");
    assert.deepEqual(context, { used: 12_975, size: 1_048_576 });
    assert.equal(
      sum?.input,
      [...seen.values()].reduce((total, input) => total + input, 0),
    );
  });

  it("is nothing known before a line tells it", () => {
    assert.deepEqual(tallied([]).usage(), NOTHING);
    assert.deepEqual(tallied(linesOfFile([person("p1", '"tokens":{'), '{"tokens":{', ""])).usage(), NOTHING);
  });

  it("counts the cached tokens apart from the input, and the thoughts with the output", () => {
    const lines = linesOfFile([counted("g1", tokens(1000, 50, { cached: 600, thoughts: 30, tool: 5 }))]);
    assert.deepEqual(tallied(lines).usage().tokens, { input: 405, output: 80, cacheRead: 600, cacheWrite: 0 });
  });

  it("counts a message once however often it is written, in whatever order the pages come", () => {
    const lines = linesOfFile([
      counted("g1", tokens(10, 1), "gemma-4-31b-it"),
      counted("g1", tokens(10, 1), "gemma-4-31b-it"),
      counted("g2", tokens(20, 2)),
      counted("g2", tokens(20, 2)),
    ]);
    const tally = tallied(lines.slice(3));
    tally.add(lines.slice(0, 3));
    assert.deepEqual(tally.usage(), tallied(lines).usage());
    assert.equal(tally.usage().tokens?.input, 30);
    assert.deepEqual(tally.usage().context, { used: 22, size: 1_048_576 });
    assert.equal(tally.isWhole(), false);
  });

  it("has the window of the model that made the last message", () => {
    const lines = linesOfFile([counted("g1", tokens(10, 1), "gemma-4-31b-it")]);
    assert.deepEqual(tallied(lines).usage().context, { used: 11, size: 256_000 });
  });

  it("is nothing known again once cleared", () => {
    const tally = tallied(recorded("tools.jsonl"));
    tally.clear();
    assert.deepEqual(tally.usage(), NOTHING);
  });
});
