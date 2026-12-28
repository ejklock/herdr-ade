import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine } from "@herdr-ade/agent-port";
import { CommandCodeUsageTally } from "#command-code/usage.ts";
import { person, recorded, reply, written } from "./lines.ts";

// The usage a Command Code session records, from one the real Command Code wrote and from lines made here in the same shape.

const NOTHING = { model: null, context: null, tokens: null, costUsd: null, windows: [] };

const tallied = (...pages: (readonly FollowLine[])[]) => {
  const tally = new CommandCodeUsageTally();
  for (const page of pages) tally.add(page);
  return tally;
};

const spent = (inputTokens: number, outputTokens: number, cacheReadTokens = 0, cacheWriteTokens = 0, more = {}) => ({
  usage: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, ...more },
});

describe("the usage a Command Code session records", () => {
  it("is every request's of a real one, the cached tokens apart from the others", () => {
    // 23 requests of 120 tokens, of which 20 were cached.
    assert.deepEqual(tallied(recorded("tools.jsonl")).usage(), {
      ...NOTHING,
      model: "fake-model",
      tokens: { input: 2300, output: 345, cacheRead: 460, cacheWrite: 0 },
    });
  });

  it("is the same whatever order the pages are read in, on the model asked last", () => {
    const lines = linesOfFile(
      written(
        reply("a", { model: "first", ...spent(100, 2, 30, 4, { costUsd: 0.25 }) }),
        person("b"),
        reply("c", { model: "maker/last", ...spent(10, 20, 0, 0, { costUsd: 0.5 }) }),
      ),
    );
    const usage = tallied(lines).usage();
    assert.deepEqual(usage.tokens, { input: 76, output: 22, cacheRead: 30, cacheWrite: 4 });
    assert.equal(usage.model, "last");
    assert.equal(usage.costUsd, 0.75);
    assert.deepEqual(tallied(lines.slice(2), lines.slice(0, 2)).usage(), usage);
    assert.equal(tallied(lines).isWhole(), false);
  });

  it("has no cost once a request does not tell its own, for the sum would be too low", () => {
    const lines = linesOfFile(
      written(reply("a", { model: "x", ...spent(1, 1, 0, 0, { costUsd: 0.25 }) }), reply("b", spent(1, 1))),
    );
    assert.equal(tallied(lines).usage().costUsd, null);
  });

  it("is nothing known before a line tells it, and once cleared", () => {
    const broken = [
      '{"type":"message","usage":{"inputTokens"',
      ...written(reply("a", { usage: { inputTokens: -1, outputTokens: 1 } }), person('"usage":{"inputTokens":1}')),
    ];
    assert.deepEqual(tallied(linesOfFile(broken)).usage(), NOTHING);
    const tally = tallied(recorded("tools.jsonl"));
    tally.clear();
    assert.deepEqual(tally.usage(), NOTHING);
  });
});
