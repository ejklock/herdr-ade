// The words, levels and shares of the usage bar, at and around each limit.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { LimitWindow } from "@herdr-ade/agent-port";
import {
  costWords,
  elapsedShare,
  forecastWords,
  hitRate,
  levelOf,
  percentWords,
  resetWords,
  tokenWords,
} from "#ui/usage-bar/parts.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-26T12:00:00Z");

/** A five-hour window that resets after `left` milliseconds. */
const window = (usedPercent: number, left: number | null, minutes: number | null = 300): LimitWindow => ({
  id: "five_hour",
  label: "5h",
  usedPercent,
  resetsAt: left === null ? null : new Date(NOW + left).toISOString(),
  minutes,
});

describe("a count of tokens", () => {
  it("is written whole below a thousand, then in k and M with one decimal where it is not zero", () => {
    const written = [0, 999, 1000, 56_640, 999_949, 999_950, 1_250_000, 34_000_000].map(tokenWords);
    assert.deepEqual(written, ["0", "999", "1k", "56.6k", "999.9k", "1M", "1.3M", "34M"]);
  });
});

describe("the share of the prompt read from the cache", () => {
  it("counts what was read, written and sent anew, and is unknown before anything was sent", () => {
    assert.equal(hitRate({ input: 10, output: 500, cacheRead: 79, cacheWrite: 11 }), 79);
    assert.equal(hitRate({ input: 0, output: 5, cacheRead: 0, cacheWrite: 0 }), undefined);
  });
});

describe("a percent", () => {
  it("is rounded, and one over the limit says so", () => {
    assert.deepEqual([0, 0.4, 41.5, 100, 100.2, 130].map(percentWords), ["0%", "<1%", "42%", "100%", "100%+", "100%+"]);
  });

  it("is calm below 80, warm from 80 and hot from 90", () => {
    assert.deepEqual([0, 79.9, 80, 89.9, 90, 130].map(levelOf), ["calm", "calm", "warm", "warm", "hot", "hot"]);
  });
});

describe("the cost", () => {
  it("has two decimals", () => {
    assert.deepEqual([0, 0.144, 12.5].map(costWords), ["$0.00", "$0.14", "$12.50"]);
  });
});

describe("the time left until a window resets", () => {
  it("is written in its two largest units", () => {
    const left = [59_999, MINUTE, 59 * MINUTE, HOUR + 17 * MINUTE, DAY, 4 * DAY + 8 * HOUR + 59 * MINUTE];
    assert.deepEqual(
      left.map((ms) => resetWords(window(1, ms), NOW)),
      ["<1m", "1m", "59m", "1h 17m", "1d 0h", "4d 8h"],
    );
  });

  it("is empty for a window that names no reset, or whose reset passed", () => {
    assert.deepEqual(
      [null, 0, -1].map((ms) => resetWords(window(1, ms), NOW)),
      ["", "", ""],
    );
  });
});

describe("how much of a window has passed", () => {
  it("is its share of the length, and unknown with no length, no reset or a reset outside the window", () => {
    assert.equal(elapsedShare(window(1, HOUR), NOW), 0.8);
    assert.equal(elapsedShare(window(1, HOUR, null), NOW), undefined);
    assert.equal(elapsedShare(window(1, null), NOW), undefined);
    assert.equal(elapsedShare(window(1, 0), NOW), undefined);
    assert.equal(elapsedShare(window(1, 6 * HOUR), NOW), undefined);
  });
});

describe("the warning that the limit comes before the reset", () => {
  it("says when, at the window's average pace so far", () => {
    // 80 % used in 2 h leaves half an hour, and the window resets in 3 h.
    assert.equal(forecastWords(window(80, 3 * HOUR), NOW), "30m");
  });

  it("is absent at a pace that lasts until the reset, with nothing used and once the limit is reached", () => {
    assert.equal(forecastWords(window(40, 3 * HOUR), NOW), undefined);
    assert.equal(forecastWords(window(0, 3 * HOUR), NOW), undefined);
    assert.equal(forecastWords(window(100, 3 * HOUR), NOW), undefined);
    assert.equal(forecastWords(window(80, null), NOW), undefined);
  });
});
