import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { typedIn } from "#hermes/said.ts";

const SKILL =
  '[IMPORTANT: The user has invoked the "maps" skill, indicating they want you to follow its instructions. The full skill content is loaded below.]\n\n# Maps\nBody';
const BUNDLE =
  '[IMPORTANT: The user has invoked the "/trip" skill bundle, loading 2 skills together. Treat every skill below as active guidance for this turn.]';

describe("what a person typed", () => {
  it("is the message as it is kept, when Hermes wrote nothing around it", () => {
    for (const text of ["Hello", "", "a\n[/OUT-OF-BAND USER MESSAGE]", " spaced "]) assert.equal(typedIn(text), text);
  });

  it("is what stands between the marks of a message sent while it works", () => {
    const steered = (said: string) =>
      `[OUT-OF-BAND USER MESSAGE — a direct message from the user, delivered once]\n${said}\n[/OUT-OF-BAND USER MESSAGE]`;
    assert.equal(typedIn(steered("Hello two")), "Hello two");
    assert.equal(typedIn(steered("one\n\ntwo")), "one\n\ntwo");
  });

  it("is the command, for a skill Hermes put in its place", () => {
    const words = "\n\nThe user has provided the following instruction alongside the skill invocation: ";
    assert.equal(typedIn(SKILL), "/maps");
    assert.equal(typedIn(`${SKILL}${words}to Porto`), "/maps to Porto");
    assert.equal(typedIn(`${SKILL}${words}of the skill${words}to Porto\n\n[Runtime note: a]`), "/maps to Porto");
  });

  it("is the command of several skills, with the words that stand before them", () => {
    const loaded = '\n\n[Loaded as part of the "trip" skill bundle.]\n\n# Maps\nUser instruction: none';
    assert.equal(typedIn(`${BUNDLE}${loaded}`.replace("User instruction", "Instruction")), "/trip");
    assert.equal(typedIn(`${BUNDLE}\n\nUser instruction: to Porto${loaded}`), "/trip to Porto");
  });
});
