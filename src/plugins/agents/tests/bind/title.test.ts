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

  it("leaves another title as it is", () => {
    for (const title of ["OC | Greeting", "⠙Fix it", "[ ! ] Action Required now", "Fix ⠙ it"])
      assert.equal(steadyTitle(title), title, title);
  });
});
