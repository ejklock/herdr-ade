import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { linesOfFile } from "@herdr-ade/agent-kit/contract";
import type { FollowLine } from "@herdr-ade/agent-port";
import { CopilotUsageTally } from "#copilot/usage.ts";
import { event, person, recorded } from "./lines.ts";

// The usage a Copilot session records, summed from one the real Copilot wrote and from lines made here in the same shape for
// what that one did not hold: cached tokens and another model.

const NOTHING = { model: null, context: null, tokens: null, costUsd: null, windows: [] };

const request = (inputTokens: number, outputTokens: number, more: object = {}, rest: object = {}) =>
  event(
    "session.usage_record",
    { usage: { model: "gpt-5.4", inputTokens, outputTokens, maxPromptTokens: 1000, ...more } },
    rest,
  );

const tallied = (lines: readonly FollowLine[]) => {
  const tally = new CopilotUsageTally();
  tally.add(lines);
  return tally;
};

describe("the usage a Copilot session records", () => {
  it("is every request's of a real one, and the context of the conversation's last", () => {
    const used = recorded("tools.jsonl").flatMap(({ text }) => {
      const { type, data } = JSON.parse(text);
      return type === "session.usage_record" ? [data.usage] : [];
    });
    const last = used.at(-1);
    const { model, context, tokens } = tallied(recorded("tools.jsonl")).usage();
    assert.equal(model, "claude-sonnet-4.6");
    assert.deepEqual(context, { used: last.inputTokens + last.outputTokens, size: 936_000 });
    assert.equal(
      tokens?.input,
      used.reduce((sum, { inputTokens }) => sum + inputTokens, 0),
    );
  });

  it("is nothing known before a line tells it", () => {
    assert.deepEqual(tallied([]).usage(), NOTHING);
    const none = [
      person('{"type":"session.usage_record"'),
      event("session.usage_record", {}),
      '{"type":"session.usage_record"',
    ];
    assert.deepEqual(tallied(linesOfFile(none)).usage(), NOTHING);
  });

  it("counts the cached tokens apart from the input", () => {
    const lines = linesOfFile([
      request(1000, 50, { cacheReadTokens: 600, cacheWriteTokens: 100, reasoningTokens: 30 }),
    ]);
    assert.deepEqual(tallied(lines).usage().tokens, { input: 300, output: 50, cacheRead: 600, cacheWrite: 100 });
  });

  it("counts a sub-agent's tokens, and not its context", () => {
    const lines = linesOfFile([request(100, 10), request(7, 3, { model: "small" }, { agentId: "a1" })]);
    const { model, context, tokens } = tallied(lines).usage();
    assert.deepEqual([model, context?.used, tokens?.input], ["gpt-5.4", 110, 107]);
  });

  it("is the same in whatever order the pages come", () => {
    const lines = linesOfFile([request(10, 1), request(20, 2), request(30, 3, { model: "small" })]);
    const tally = tallied(lines.slice(2));
    tally.add(lines.slice(0, 2));
    assert.deepEqual(tally.usage(), tallied(lines).usage());
    assert.deepEqual([tally.usage().model, tally.isWhole()], ["small", false]);
  });

  it("is nothing known again once cleared", () => {
    const tally = tallied(recorded("tools.jsonl"));
    tally.clear();
    assert.deepEqual(tally.usage(), NOTHING);
  });
});
