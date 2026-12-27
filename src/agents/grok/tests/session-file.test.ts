import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { grokSessionRootOf, isGrokSessionId, isGrokTranscript } from "#grok/session-file.ts";

const SESSION = "01a2b8df-b9bd-7023-a77a-be0ee8542e15";
const OTHER = "01a2b8df-e531-7652-abac-ee58a4f77d26";
const ROOT = "/home/me/.grok/sessions";
const FILE = `${ROOT}/%2Fwork/${SESSION}/updates.jsonl`;

describe("the file of a Grok session", () => {
  it("is the updates of the folder with its id, on any system", () => {
    assert.equal(isGrokTranscript(SESSION, FILE), true);
    assert.equal(isGrokTranscript(SESSION, `C:\\me\\.grok\\sessions\\C%3A\\${SESSION}\\updates.jsonl`), true);
  });

  it("is no other session's and no other file", () => {
    for (const path of [`${ROOT}/%2Fwork/${OTHER}/updates.jsonl`, `${ROOT}/%2Fwork/${SESSION}/events.jsonl`, ""])
      assert.equal(isGrokTranscript(SESSION, path), false, path);
    assert.equal(isGrokTranscript("notes", `${ROOT}/%2Fwork/notes/updates.jsonl`), false);
    assert.deepEqual([SESSION, `${SESSION}0`, "notes", ""].map(isGrokSessionId), [true, false, false, false]);
  });

  it("is read below the folder of the sessions of every project", () => {
    assert.equal(grokSessionRootOf(FILE), ROOT);
    assert.equal(grokSessionRootOf(`/home/me/Projeção/a slug-1f2e/${SESSION}/updates.jsonl`), "/home/me/Projeção");
  });

  it("is not read for a path the reader helper refuses", () => {
    for (const path of [
      `${ROOT}/%2Fwork/x/${SESSION}/events.jsonl`,
      `${ROOT}/%2Fwork/notes/updates.jsonl`,
      `/home/../%2Fwork/${SESSION}/updates.jsonl`,
      `/home//%2Fwork/${SESSION}/updates.jsonl`,
      `/home/a:b/${SESSION}/updates.jsonl`,
      `/home/a\nb/${SESSION}/updates.jsonl`,
      `/%2Fwork/${SESSION}/updates.jsonl`,
      `home/%2Fwork/${SESSION}/updates.jsonl`,
      "",
    ])
      assert.equal(grokSessionRootOf(path), undefined, path);
  });
});
