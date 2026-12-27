import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { geminiStatusOf } from "@herdr-ade/agent-gemini/status";

describe("what Gemini is doing by its title", () => {
  it("is told by the mark the title starts with", () => {
    assert.equal(geminiStatusOf("◇  Ready (work)".padEnd(80)), "idle");
    assert.equal(geminiStatusOf("✦  Reading the config (work)"), "working");
    assert.equal(geminiStatusOf("⏲  Working… (work)"), "working");
    assert.equal(geminiStatusOf("✋  Action Required (work)"), "blocked");
  });

  it("is taken for a wait on the person when the title tells none", () => {
    for (const title of ["", "Gemini CLI (work)", "me@host: ~", "Ready ◇"])
      assert.equal(geminiStatusOf(title), "blocked");
  });
});
