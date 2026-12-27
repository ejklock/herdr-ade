import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stampOf } from "../../src/chat-view/when.ts";

describe("the time a conversation last changed", () => {
  const now = new Date(2026, 11, 27, 9, 5).getTime();
  const cases: [string, Date, string][] = [
    ["today", new Date(2026, 11, 27, 0, 0), "00:00"],
    ["the last minute of yesterday", new Date(2026, 11, 26, 23, 59), "Dec 26, 23:59"],
    ["the first day of the year", new Date(2026, 0, 1, 7, 3), "Jan 1, 07:03"],
    ["last year", new Date(2025, 11, 31, 23, 59), "Dec 31, 2025"],
  ];
  for (const [name, at, stamp] of cases) {
    it(`is ${stamp} for ${name}`, () => assert.equal(stampOf(at.getTime(), now), stamp));
  }
});
