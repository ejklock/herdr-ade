import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { steadyTitle } from "../../src/bind/title.ts";

describe("the part of a terminal's title that stays with its conversation", () => {
  it("leaves out the activity an agent draws before it", () => {
    for (const title of [
      "⠙ Fix it | work",
      "[ ! ] Action Required | Fix it | work",
      "[ . ] Action Required | Fix it | work",
      "Fix it | work",
    ])
      assert.equal(steadyTitle(title), "Fix it | work", title);
    assert.deepEqual(["⠙", "[ ! ] Action Required", ""].map(steadyTitle), ["", "", ""]);
  });

  it("leaves out what Grok says it is doing, which changes with each step, and its spinner", () => {
    for (const title of [
      "⠙ - Runs it… - Fix it - now - grok",
      "⠹ - Thinking - Fix it - now - grok",
      "⚠ Action required - ⠦ - Runs it… - Fix it - now - grok",
      "⚠ Action required - Fix it - now - grok",
      "Fix it - now - grok",
    ])
      assert.equal(steadyTitle(title), "Fix it - now - grok", title);
    assert.deepEqual(["⠙ - Thinking - grok", "⠙ - grok", "grok"].map(steadyTitle), ["grok", "grok", "grok"]);
  });

  it("leaves out what oh-my-pi says it is doing before its session's name", () => {
    for (const title of ["π > Fix it", "π ⠸ Fix it", "π ! Fix it"]) assert.equal(steadyTitle(title), "Fix it", title);
    assert.equal(steadyTitle("π - Fix it"), "π - Fix it");
  });

  it("takes only the spinner from another agent's title that reads like one of Grok's", () => {
    assert.equal(steadyTitle("⠙ - one - two | work"), "- one - two | work");
    assert.equal(steadyTitle("⠙ Move to - grok"), "Move to - grok");
  });

  it("leaves another title as it is", () => {
    for (const title of ["OC | Greeting", "⠙Fix it", "[ ! ] Action Required now", "Fix ⠙ it"])
      assert.equal(steadyTitle(title), title, title);
  });
});
