import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { antigravityBrainOf, isAntigravityConversationId, isAntigravityTranscript } from "#antigravity/session-file.ts";

const ID = "e36e0716-d396-4d37-bdd0-f3b31ccdfe92";
const OTHER = "52d422c4-86a9-4f07-a31f-f8e96d3b607b";
const BRAIN = "/home/me/.gemini/antigravity-cli/brain";
const LOGS = ".system_generated/logs";
const FILE = `${BRAIN}/${ID}/${LOGS}/transcript_full.jsonl`;

describe("the file of an Antigravity conversation", () => {
  it("is the whole transcript below the folder with its id, on any system", () => {
    assert.equal(isAntigravityTranscript(ID, FILE), true);
    assert.equal(
      isAntigravityTranscript(ID, `C:\\app\\brain\\${ID}\\.system_generated\\logs\\transcript_full.jsonl`),
      true,
    );
  });

  it("is no other conversation's and no other file", () => {
    for (const path of [
      `${BRAIN}/${OTHER}/${LOGS}/transcript_full.jsonl`,
      `${BRAIN}/${ID}/${LOGS}/transcript.jsonl`,
      `${BRAIN}/${ID}/logs/transcript_full.jsonl`,
      "",
    ])
      assert.equal(isAntigravityTranscript(ID, path), false, path);
    assert.equal(isAntigravityTranscript("notes", `${BRAIN}/notes/${LOGS}/transcript_full.jsonl`), false);
    assert.deepEqual([ID, `${ID}0`, "notes", ""].map(isAntigravityConversationId), [true, false, false, false]);
  });

  it("is read below the folder of every conversation", () => {
    assert.equal(antigravityBrainOf(FILE), BRAIN);
    assert.equal(
      antigravityBrainOf(`/home/me/Projeção/a b/${ID}/${LOGS}/transcript_full.jsonl`),
      "/home/me/Projeção/a b",
    );
  });

  it("is not read for a path the reader helper refuses", () => {
    const below = `${ID}/${LOGS}/transcript_full.jsonl`;
    for (const path of [
      `${BRAIN}/${ID}/${LOGS}/transcript.jsonl`,
      `${BRAIN}/notes/${LOGS}/transcript_full.jsonl`,
      `/home/../${below}`,
      `/home//${below}`,
      `/home/a:b/${below}`,
      `/home/a\nb/${below}`,
      `/${below}`,
      `home/${below}`,
      "",
    ])
      assert.equal(antigravityBrainOf(path), undefined, path);
  });
});
