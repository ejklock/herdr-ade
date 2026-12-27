import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { FollowLine } from "@herdr-ade/agent-port";
import { CodexUsageTally } from "#codex/usage.ts";

// The usage a Codex session records, summed from the lines of a session the real Codex wrote and from lines made here
// in the same shape for what that session did not hold: cached tokens and an account's limits.

type Fields = Record<string, unknown>;

let written = 0;
const lineOf = (type: string, payload: Fields): FollowLine => {
  const text = JSON.stringify({ timestamp: "2026-12-27T15:28:16.578Z", ordinal: written, type, payload });
  const start = written;
  written += text.length + 1;
  return { start, end: written, text };
};

const counts = (input: number, cached: number, output: number, cacheWrite = 0): Fields => ({
  input_tokens: input,
  cached_input_tokens: cached,
  cache_write_input_tokens: cacheWrite,
  output_tokens: output,
  reasoning_output_tokens: 0,
  total_tokens: input + output,
});

const counted = (total: Fields, last: Fields, size: number | null = 258_400): FollowLine =>
  lineOf("event_msg", {
    type: "token_count",
    info: { total_token_usage: total, last_token_usage: last, model_context_window: size },
    rate_limits: null,
  });

const limited = (limits: Fields | null): FollowLine =>
  lineOf("event_msg", { type: "token_count", info: null, rate_limits: limits });

const modelled = (model: string): FollowLine => lineOf("turn_context", { model, cwd: "/work" });

const tallied = (...lines: FollowLine[]): CodexUsageTally => {
  const tally = new CodexUsageTally();
  tally.add(lines);
  return tally;
};

const fixture = (): FollowLine[] => {
  let start = 0;
  return readFileSync(new URL("./fixtures/tools.jsonl", import.meta.url), "utf8")
    .split("\n")
    .filter((text) => text !== "")
    .map((text) => {
      const line = { start, end: start + text.length + 1, text };
      start = line.end;
      return line;
    });
};

describe("the usage a Codex session records", () => {
  it("is the last count of a real session, with the model of its last turn", () => {
    assert.deepEqual(tallied(...fixture()).usage(), {
      model: "gpt-5.4",
      context: { used: 10_298, size: 258_400 },
      tokens: { input: 161_664, output: 213, cacheRead: 0, cacheWrite: 0 },
      costUsd: null,
      windows: [],
    });
  });

  it("is nothing known before a line tells it", () => {
    assert.deepEqual(tallied().usage(), { model: null, context: null, tokens: null, costUsd: null, windows: [] });
    assert.deepEqual(
      tallied(lineOf("event_msg", { type: "agent_message", message: '"token_count"' })).usage().tokens,
      null,
    );
  });

  it("counts the cached tokens apart from the input, which Codex counts them in", () => {
    const { tokens } = tallied(counted(counts(1000, 600, 50, 100), counts(10, 0, 5))).usage();
    assert.deepEqual(tokens, { input: 300, output: 50, cacheRead: 600, cacheWrite: 100 });
  });

  it("is the line written last, in whatever order the pages come", () => {
    const first = [modelled("gpt-old"), counted(counts(10, 0, 1), counts(10, 0, 1))];
    const second = [modelled("gpt-new"), counted(counts(30, 0, 3), counts(20, 0, 2))];
    const tally = tallied(...second);
    tally.add(first);
    assert.deepEqual(
      [tally.usage().model, tally.usage().tokens?.input, tally.usage().context?.used],
      ["gpt-new", 30, 22],
    );
  });

  it("knows no context when Codex names no window for the model", () => {
    assert.equal(tallied(counted(counts(10, 0, 1), counts(10, 0, 1), null)).usage().context, null);
  });

  it("keeps the counts when a later line tells only the limits", () => {
    const { tokens, windows } = tallied(
      counted(counts(10, 0, 1), counts(10, 0, 1)),
      limited({ limit_id: "codex", primary: { used_percent: 12.5, window_minutes: 300, resets_at: 1_798_400_000 } }),
    ).usage();
    assert.equal(tokens?.input, 10);
    assert.equal(windows.length, 1);
  });

  it("skips a line that is not JSON or whose counts are not numbers", () => {
    const broken = { start: 1, end: 2, text: '{"type":"event_msg","payload":{"type":"token_count",' };
    assert.equal(tallied(broken, counted({ input_tokens: "many" }, {})).usage().tokens, null);
  });

  it("is forgotten when the file was replaced", () => {
    const tally = tallied(modelled("gpt-5.4"), counted(counts(10, 0, 1), counts(10, 0, 1)));
    tally.clear();
    assert.deepEqual([tally.usage().model, tally.usage().tokens, tally.isWhole()], [null, null, false]);
  });
});

describe("the limits of the account a Codex session records", () => {
  it("are the two windows of the last line that told any, named by their length", () => {
    const { windows } = tallied(
      limited({
        limit_id: "codex",
        primary: { used_percent: 12.5, window_minutes: 300, resets_at: 1_798_400_000 },
        secondary: { used_percent: 101, window_minutes: 10_080, resets_at: null },
      }),
      limited({ limit_id: "codex", primary: null, secondary: null }),
      limited(null),
    ).usage();
    assert.deepEqual(windows, [
      { id: "primary", label: "5h", usedPercent: 12.5, resetsAt: "2026-12-27T19:33:20.000Z", minutes: 300 },
      { id: "secondary", label: "7d", usedPercent: 101, resetsAt: null, minutes: 10_080 },
    ]);
  });

  it("are named by the unit their length is whole in, and by their order when Codex tells no length", () => {
    const labels = [30, 90, 60, 1440, 43_200, null].map(
      (minutes) =>
        tallied(limited({ primary: { used_percent: 1, window_minutes: minutes, resets_at: null } })).usage().windows[0]
          ?.label,
    );
    assert.deepEqual(labels, ["30m", "90m", "1h", "1d", "30d", "Limit"]);
  });

  it("leave out a window with no percentage", () => {
    assert.deepEqual(tallied(limited({ primary: { used_percent: null, window_minutes: 300 } })).usage().windows, []);
  });
});

describe("whether an earlier line can still tell something", () => {
  it("ends once the counts and the model are known, as both are the last line's and no sum", () => {
    assert.equal(tallied().isWhole(), false);
    assert.equal(tallied(counted(counts(10, 0, 1), counts(10, 0, 1))).isWhole(), false);
    assert.equal(tallied(modelled("gpt-5.4")).isWhole(), false);
    assert.equal(tallied(modelled("gpt-5.4"), counted(counts(10, 0, 1), counts(10, 0, 1))).isWhole(), true);
  });
});
