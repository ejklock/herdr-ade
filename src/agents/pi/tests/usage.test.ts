import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FollowLine } from "@herdr-ade/agent-port";
import { PiUsageTally } from "#pi/usage.ts";

// The usage Pi records in its session file, summed on the Herdr side: each call to the model carries its tokens and its
// cost in dollars, so nothing is priced here. The fixtures are the session files Pi 0.73.1 wrote in the Docker harness
// (fixtures/README.md says how) against a fake model that costs nothing; the hand-written lines carry costs.

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** A file's lines with the byte range each holds, as the reader helper reports them. */
function linesOfText(text: string, from = 0): FollowLine[] {
  const lines: FollowLine[] = [];
  let start = from;
  for (const part of text.split("\n").slice(0, -1)) {
    const end = start + Buffer.byteLength(part) + 1;
    lines.push({ start, end, text: part });
    start = end;
  }
  return lines;
}

const fixtureLines = (name: string): FollowLine[] => linesOfText(readFileSync(join(FIXTURES, name), "utf8"));

const linesOf = (records: readonly (object | string)[], from = 0): FollowLine[] =>
  linesOfText(
    records.map((record) => (typeof record === "string" ? record : JSON.stringify(record))).join("\n") + "\n",
    from,
  );

/** An assistant message as Pi writes it, with its usage and cost. */
const reply = (model: string, input: number, output: number, cacheRead: number, cacheWrite: number, cost?: number) => ({
  type: "message",
  id: `m-${model}-${input}`,
  message: {
    role: "assistant",
    content: [{ type: "text", text: "ok" }],
    provider: "anthropic",
    model,
    usage: {
      input,
      output,
      cacheRead,
      cacheWrite,
      totalTokens: input + output + cacheRead + cacheWrite,
      ...(cost === undefined ? {} : { cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost } }),
    },
    stopReason: "stop",
  },
});

/** The usage of a call to the model that is no reply: its tokens in, one token out, and its dollars. */
const spent = (input: number, dollars: number) => ({
  input,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: input + 1,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: dollars },
});

const modelChange = (modelId: string) => ({ type: "model_change", id: `c-${modelId}`, provider: "anthropic", modelId });

const tallied = (lines: readonly FollowLine[]) => {
  const tally = new PiUsageTally();
  tally.add(lines);
  return tally.usage();
};

describe("the usage Pi records in its session file", () => {
  it("sums the tokens and the cost of every assistant message of a real session", () => {
    assert.deepEqual(tallied(fixtureLines("edit.jsonl")), {
      model: "fake-model",
      tokens: { input: 7053, output: 79, cacheRead: 0, cacheWrite: 0 },
      costUsd: 0,
    });
    assert.deepEqual(tallied(fixtureLines("bash-resumed.jsonl")).tokens, {
      input: 7107,
      output: 80,
      cacheRead: 0,
      cacheWrite: 0,
    });
  });

  it("sums the dollars each message recorded", () => {
    const usage = tallied(
      linesOf([reply("claude-sonnet-4-5", 10, 2, 100, 5, 0.25), reply("claude-sonnet-4-5", 20, 3, 200, 0, 0.5)]),
    );
    assert.deepEqual(usage, {
      model: "claude-sonnet-4-5",
      tokens: { input: 30, output: 5, cacheRead: 300, cacheWrite: 5 },
      costUsd: 0.75,
    });
  });

  it("gives no cost when no message recorded one, and the cost of those that did otherwise", () => {
    assert.equal(tallied(linesOf([reply("m", 1, 1, 0, 0)])).costUsd, null);
    assert.equal(tallied(linesOf([reply("m", 1, 1, 0, 0), reply("m", 2, 1, 0, 0, 0.5)])).costUsd, 0.5);
  });

  it("names the model of the line written last, a reply or a model change, whatever order the lines came in", () => {
    const older = linesOf([reply("first", 1, 1, 0, 0)]);
    const newer = linesOf([modelChange("second")], older.at(-1)?.end ?? 0);
    const tally = new PiUsageTally();
    tally.add(newer);
    tally.add(older);
    assert.equal(tally.usage().model, "second");
    const later = linesOf([reply("third", 1, 1, 0, 0)], newer.at(-1)?.end ?? 0);
    tally.add(later);
    assert.equal(tally.usage().model, "third");
  });

  it("knows nothing of a session with no reply and no model, and only the model of one with a model change", () => {
    assert.deepEqual(
      tallied(
        linesOf([
          { type: "session", id: "s" },
          { type: "message", message: { role: "user" } },
        ]),
      ),
      {
        model: null,
        tokens: null,
        costUsd: null,
      },
    );
    assert.deepEqual(tallied(linesOf([modelChange("fake-model")])), {
      model: "fake-model",
      tokens: null,
      costUsd: null,
    });
  });

  it("leaves out a line that is not JSON, a message that is not the agent's, and usage that breaks its shape", () => {
    const usage = tallied(
      linesOf([
        "{not json",
        "[1,2]",
        { type: "message", message: { role: "user", usage: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 } } },
        { type: "custom", customType: "state", data: { usage: spent(5, 1) } },
        { type: "child_usage_attributed", id: "c1", aggregateUsage: spent(5, 1) },
        {
          type: "message",
          message: { role: "assistant", model: "m", usage: { input: -1, output: 1, cacheRead: 0, cacheWrite: 0 } },
        },
        {
          type: "message",
          message: { role: "assistant", model: "m", usage: { input: "1", output: 1, cacheRead: 0, cacheWrite: 0 } },
        },
        { type: "message", message: { role: "assistant", model: "m", usage: { input: 1, output: 1, cacheRead: 0 } } },
        { type: "message", message: { role: "assistant", model: "m", usage: null } },
        reply("m", 4, 2, 0, 0, 0.25),
        {
          ...reply("m", 4, 2, 0, 0),
          message: {
            ...reply("m", 4, 2, 0, 0).message,
            usage: { input: 4, output: 2, cacheRead: 0, cacheWrite: 0, cost: { total: -3 } },
          },
        },
      ]),
    );
    assert.deepEqual(usage, {
      model: "m",
      tokens: { input: 8, output: 4, cacheRead: 0, cacheWrite: 0 },
      costUsd: 0.25,
    });
  });

  const others: Record<string, object> = {
    "a compaction": { type: "compaction", usage: spent(7, 0.5) },
    "the summary of a branch left": { type: "branch_summary", usage: spent(7, 0.5) },
    "a call that kept the cache warm": { type: "usage", model: "other", usage: spent(7, 0.5) },
    "a call beside oh-my-pi's conversation": { type: "model_usage", model: "other", usage: spent(7, 0.5) },
    "a call beside Prime's conversation": {
      type: "custom",
      customType: "model_usage",
      data: { modelId: "other", usage: spent(7, 0.5) },
    },
    "a tool that asked the model": { type: "message", message: { role: "toolResult", usage: spent(7, 0.5) } },
    "a sub-agent of oh-my-pi": {
      type: "message",
      message: { role: "toolResult", toolName: "task", details: { usage: spent(7, 0.5) } },
    },
  };
  for (const [what, line] of Object.entries(others))
    it(`counts what ${what} spent, and keeps the model of the conversation`, () => {
      assert.deepEqual(tallied(linesOf([reply("m", 3, 1, 0, 0, 0.25), line])), {
        model: "m",
        tokens: { input: 10, output: 2, cacheRead: 0, cacheWrite: 0 },
        costUsd: 0.75,
      });
    });

  it("counts every call of a session of each agent that keeps Pi's format", () => {
    const tokensOf = (name: string) => tallied(fixtureLines(name)).tokens;
    assert.deepEqual(tokensOf("pig.jsonl"), { input: 1000, output: 150, cacheRead: 200, cacheWrite: 0 });
    assert.deepEqual(tokensOf("oh-my-pi.jsonl"), { input: 3600, output: 540, cacheRead: 720, cacheWrite: 0 });
    assert.deepEqual(tokensOf("prime.jsonl"), { input: 1100, output: 165, cacheRead: 220, cacheWrite: 0 });
  });

  it("names the model oh-my-pi changed to without its provider", () => {
    const change = { type: "model_change", id: "c1", model: "openrouter/anthropic/claude-sonnet-5" };
    assert.equal(tallied(linesOf([change])).model, "anthropic/claude-sonnet-5");
    assert.equal(tallied(linesOf([{ ...change, model: "bare" }])).model, "bare");
  });

  describe("when Prime writes again what a reply spent, with its sub-agents'", () => {
    const again = (input: number, dollars: number) => ({
      type: "child_usage_attributed",
      id: `s-${input}`,
      targetId: "m-m-3",
      childUsage: spent(input - 3, dollars),
      aggregateUsage: spent(input, dollars),
    });
    const lines = linesOf([reply("m", 3, 1, 0, 0, 0.25), reply("m", 5, 1, 0, 0, 0.25), again(20, 1), again(30, 2)]);
    const expected = {
      model: "m",
      tokens: { input: 35, output: 2, cacheRead: 0, cacheWrite: 0 },
      costUsd: 2.25,
    };

    it("counts the last sum in place of the reply's own", () => {
      assert.deepEqual(tallied(lines), expected);
    });

    it("counts the same whatever order the lines came in", () => {
      const tally = new PiUsageTally();
      for (const line of [3, 0, 2, 1]) tally.add(lines.slice(line, line + 1));
      assert.deepEqual(tally.usage(), expected);
    });
  });

  it("starts over when cleared, as for a file that was replaced", () => {
    const tally = new PiUsageTally();
    tally.add(linesOf([reply("m", 4, 2, 0, 0, 0.25)]));
    tally.clear();
    assert.deepEqual(tally.usage(), { model: null, tokens: null, costUsd: null });
  });
});
