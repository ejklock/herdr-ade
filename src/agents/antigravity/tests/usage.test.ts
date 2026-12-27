import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine } from "@herdr-ade/agent-port";
import { AntigravityUsageTally } from "#antigravity/usage.ts";
import { person, recorded, reply, step } from "./lines.ts";

// The usage an Antigravity conversation records, from ones the real agy wrote and from lines made here in the same shape for
// what those did not hold. The costs are worked out by hand from the prices per million tokens.

const NOTHING = { model: null, context: null, tokens: null, costUsd: null, windows: [] };
const WINDOW = 1_048_576;

const tallied = (lines: readonly FollowLine[]) => {
  const tally = new AntigravityUsageTally();
  tally.add(lines);
  return tally;
};

const counts = (input_tokens: number, output_tokens: number, cache_read_tokens = 0) => ({
  input_tokens,
  output_tokens,
  cache_read_tokens,
});
const by = (index: number, model: string, tokens: object) => reply(index, "x", { model, ...tokens });
const shorter = (index: number, tokens: object) => step(index, "CHECKPOINT", tokens, "SYSTEM");
const usageOf = (...lines: string[]) => tallied(linesOfFile(lines)).usage();

describe("the usage an Antigravity conversation records", () => {
  it("is every step's of a real one, and the context the last one filled", () => {
    const steps = recorded("usage.jsonl").flatMap(({ text }) => {
      const told = JSON.parse(text);
      return told.input_tokens === undefined ? [] : [told];
    });
    const total = (name: string) => steps.reduce((sum, told) => sum + told[name], 0);
    const { model, tokens, context, costUsd } = tallied(recorded("usage.jsonl")).usage();
    const [input, output, cacheRead] = ["input_tokens", "output_tokens", "cache_read_tokens"].map(total) as [
      number,
      number,
      number,
    ];
    assert.equal(model, "gemini-4-neon-high");
    assert.deepEqual(tokens, { input, output, cacheRead, cacheWrite: 0 });
    assert.equal(cacheRead, 100_000);
    assert.deepEqual(context, { used: 13_306, size: WINDOW });
    assert.equal(costUsd?.toFixed(6), ((input * 3 + cacheRead * 0.15 + output * 15) / 1e6).toFixed(6));
  });

  it("is nothing known before a line tells it", () => {
    assert.deepEqual(usageOf(), NOTHING);
    const quoted = person(0, JSON.stringify(counts(5, 5)));
    assert.deepEqual(usageOf(quoted, '{"input_tokens":5', by(1, "gemini-4-neon", { input_tokens: 5 })), NOTHING);
  });

  it("costs what the model of each step does, however hard it thinks", () => {
    const million = counts(1_000_000, 1_000_000, 1_000_000);
    const costs = ["gemini-4-carbon-high", "gemini-4-neon", "gemini-4-hydrogen-low", "gemini-helium-medium"];
    assert.deepEqual(
      costs.map((model) => usageOf(by(0, model, million)).costUsd?.toFixed(4)),
      ["24.2000", "18.1500", "9.0750", "9.0750"],
    );
    assert.equal(
      usageOf(by(0, "claude-opus-5-5", million), by(1, "claude-sonnet-5-5", million)).costUsd?.toFixed(4),
      "36.3000",
    );
  });

  it("has no cost once a step's model has no known price, and no context for one of no known size", () => {
    const { model, costUsd, context, tokens } = usageOf(
      by(0, "gemini-4-neon", counts(1, 1)),
      by(1, "gemini-5", counts(2, 2)),
    );
    assert.deepEqual([model, costUsd, context, tokens?.input], ["gemini-5", null, null, 3]);
    assert.equal(usageOf(by(0, "claude-opus-5-5", counts(1, 1))).context, null);
  });

  it("counts the time the conversation was made shorter at its own model, and no context until the next step", () => {
    const lines = [by(0, "gemini-4-neon", counts(1_000_000, 0)), shorter(1, counts(1_000_000, 0))];
    const { costUsd, context, tokens } = usageOf(...lines);
    assert.deepEqual([costUsd, context, tokens?.input], [6, null, 2_000_000]);
    assert.deepEqual(usageOf(...lines, by(2, "gemini-4-neon", counts(10, 5, 3))).context, { used: 18, size: WINDOW });
    assert.deepEqual(usageOf(shorter(0, counts(7, 1))), {
      ...NOTHING,
      tokens: { input: 7, output: 1, cacheRead: 0, cacheWrite: 0 },
    });
  });

  it("is the same in whatever order the pages come", () => {
    const lines = linesOfFile([
      by(0, "gemini-4-neon", counts(10, 1)),
      shorter(1, counts(5, 5)),
      by(2, "gemini-4-carbon", counts(20, 2)),
      by(3, "gemini-4-hydrogen", counts(30, 3)),
    ]);
    const tally = tallied(lines.slice(2));
    tally.add(lines.slice(0, 2));
    assert.deepEqual(tally.usage(), tallied(lines).usage());
    assert.deepEqual(
      [tally.usage().model, tally.usage().context?.used, tally.isWhole()],
      ["gemini-4-hydrogen", 33, false],
    );
  });

  it("is nothing known again once cleared", () => {
    const tally = tallied(recorded("background.jsonl"));
    tally.clear();
    assert.deepEqual(tally.usage(), NOTHING);
  });
});
