import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine } from "@herdr-ade/agent-port";
import { KimiUsageTally } from "#kimi/usage.ts";
import { line, person, recorded } from "./lines.ts";

// The usage a Kimi Code session records, from one the real Kimi wrote and from lines made here in the same shape.

const NOTHING = { model: null, context: null, tokens: null, costUsd: null, windows: [] };

const tallied = (...pages: (readonly FollowLine[])[]) => {
  const tally = new KimiUsageTally();
  for (const page of pages) tally.add(page);
  return tally;
};

const spent = (inputOther: number, output: number, inputCacheRead = 0, inputCacheCreation = 0) => ({
  usage: { inputOther, output, inputCacheRead, inputCacheCreation },
});

describe("the usage a Kimi Code session records", () => {
  it("is every request's of a real one and its sub-agent's, with neither a cost nor the size of the context", () => {
    // 17 requests, and one its sub-agent made.
    assert.deepEqual(tallied(recorded("tools.jsonl")).usage(), {
      ...NOTHING,
      model: "fake-model",
      tokens: { input: 1800, output: 270, cacheRead: 360, cacheWrite: 0 },
    });
  });

  it("is the same whatever order the pages are read in, on the model asked last", () => {
    const lines = linesOfFile([
      line("usage.record", { model: "first", ...spent(1, 2, 3, 4) }),
      line("subagent.completed", { subagentId: "agent-0", ...spent(10, 20) }),
      line("usage.record", { model: "last", ...spent(100, 200) }),
    ]);
    const usage = tallied(lines).usage();
    assert.deepEqual(usage.tokens, { input: 111, output: 222, cacheRead: 3, cacheWrite: 4 });
    assert.equal(usage.model, "last");
    assert.deepEqual(tallied(lines.slice(2), lines.slice(0, 2)).usage(), usage);
    assert.equal(tallied(lines).isWhole(), false);
  });

  it("is nothing known before a line tells it, and once cleared", () => {
    const broken = [
      '{"type":"usage.record"',
      line("usage.record"),
      line("usage.record", { usage: { inputOther: -1, output: 1 } }),
      line("subagent.failed", { subagentId: "agent-0", error: "x" }),
      person('{"type":"usage.record"}'),
    ];
    assert.deepEqual(tallied(linesOfFile(broken)).usage(), NOTHING);
    const tally = tallied(recorded("tools.jsonl"));
    tally.clear();
    assert.deepEqual(tally.usage(), NOTHING);
  });
});
