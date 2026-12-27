import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { geminiFileHolds, geminiSessionRootOf, isGeminiSessionId } from "#gemini/session-file.ts";

const SESSION = "ae57e46f-1f0e-4b51-9c55-0d5c4d0f3a11";
const NAMED = "session-2026-12-27T16-31-ae57e46f.jsonl";
const ROOT = "/home/me/.gemini/tmp";

describe("the conversation a Gemini file holds by its name", () => {
  it("is the one whose id begins as the name ends, also when the name was taken before", () => {
    assert.equal(geminiFileHolds(SESSION, NAMED), true);
    assert.equal(geminiFileHolds("ae57e46f", NAMED), true);
    assert.equal(geminiFileHolds(SESSION, "session-2026-12-27T16-31-1-ae57e46f.jsonl"), true);
    assert.equal(geminiFileHolds("my-work", "session-2026-12-27T16-31-my-work.jsonl"), true);
  });

  it("is not another's", () => {
    for (const name of [
      "session-2026-12-27T16-31-0e57e46f.jsonl",
      "session-ae57e46f.jsonl",
      `${SESSION}.jsonl`,
      "logs.json",
      `${NAMED}.bak`,
      "",
    ])
      assert.equal(geminiFileHolds(SESSION, name), false, name);
  });

  it("has an id Gemini can give", () => {
    assert.deepEqual([SESSION, "my-work", "a/b", "a b", ""].map(isGeminiSessionId), [true, true, false, false, false]);
  });
});

describe("the folder a Gemini conversation is read below", () => {
  it("is the one that holds a folder for each project", () => {
    assert.equal(geminiSessionRootOf(`${ROOT}/work/chats/${NAMED}`), ROOT);
    assert.equal(geminiSessionRootOf(`/home/me/Projeção/tmp/my-work-1/chats/${NAMED}`), "/home/me/Projeção/tmp");
  });

  it("is not told for a path the reader helper refuses", () => {
    for (const path of [
      `${ROOT}/work/${NAMED}`,
      `${ROOT}/../chats/${NAMED}`,
      `${ROOT}/work/chats/notes.jsonl`,
      `${ROOT}/work/chats/sub/${NAMED}`,
      `/home/../me/work/chats/${NAMED}`,
      `/home//me/work/chats/${NAMED}`,
      `/home/a\nb/work/chats/${NAMED}`,
      `/work/chats/${NAMED}`,
      `tmp/work/chats/${NAMED}`,
      "",
    ])
      assert.equal(geminiSessionRootOf(path), undefined, path);
  });
});
