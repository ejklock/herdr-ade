import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { FollowLine } from "@herdr-ade/agent-port";
import { GooseUsageTally } from "#goose/usage.ts";
import { line, message, person, recorded, reply } from "./lines.ts";

// The usage a goose session records, from one the real goose wrote and from messages made here in the same shape.

const NOTHING = { model: null, context: null, tokens: null, costUsd: null, windows: [] };

const tallied = (...pages: (readonly FollowLine[])[]) => {
  const tally = new GooseUsageTally();
  for (const page of pages) tally.add(page);
  return tally;
};
const spent = (usage: object, requestedModel?: string) => ({ usage, inference: { provider: "x", requestedModel } });

describe("the usage a goose session records", () => {
  it("is every message's of a real one, with no size of the context", () => {
    const usage = tallied(recorded("tools.jsonl")).usage();
    const rows = recorded("tools.jsonl").flatMap(({ text }) => JSON.parse(text).metadata.usage ?? []);
    const sum = (field: string) => rows.reduce((total, row) => total + (row[field] ?? 0), 0);
    assert.equal(usage.context, null);
    assert.equal(usage.tokens?.output, sum("outputTokens"));
    const { input = 0, cacheRead = 0, cacheWrite = 0 } = usage.tokens ?? {};
    assert.equal(input + cacheRead + cacheWrite, sum("inputTokens"));
    assert.ok(input > 0 && rows.length > 10);
  });

  it("counts apart what the cache served and what was written to it, and adds what each message cost", () => {
    const lines = [
      reply(
        1,
        "a",
        spent({ inputTokens: 100, outputTokens: 5, cacheReadTokens: 60, cacheWriteTokens: 30, cost: 0.25 }, "first"),
      ),
      reply(2, "b", spent({ inputTokens: 7, outputTokens: 1, cost: 0.5 }, "last")),
    ];
    const usage = tallied(lines).usage();
    assert.deepEqual(usage, {
      ...NOTHING,
      model: "last",
      tokens: { input: 17, output: 6, cacheRead: 60, cacheWrite: 30 },
      costUsd: 0.75,
    });
    assert.deepEqual(tallied(lines.slice(1), lines.slice(0, 1)).usage(), usage);
    assert.equal(tallied(lines).isWhole(), false);
  });

  it("is nothing known before a message tells it, and once cleared", () => {
    const broken = [
      line('{"metadata":{"usage":', 1),
      reply(2, "a", { usage: null }),
      reply(3, "a", { usage: { inputTokens: -1, outputTokens: 1 } }),
      message("user", 4, [], {}),
      person(5, '"usage":'),
    ];
    assert.deepEqual(tallied(broken).usage(), NOTHING);
    const tally = tallied(recorded("tools.jsonl"));
    tally.clear();
    assert.deepEqual(tally.usage(), NOTHING);
  });
});
