import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { copilotSessionRootOf, isCopilotSessionId, isCopilotTranscript } from "#copilot/session-file.ts";

const SESSION = "4aee1be5-f4ac-4a37-be88-d99b93ce8056";
const OTHER = "ae57e46f-1f0e-4b51-9c55-0d5c4d0f3a11";
const ROOT = "/home/me/.copilot/session-state";
const FILE = `${ROOT}/${SESSION}/events.jsonl`;

describe("the file of a Copilot session", () => {
  it("is the events of the folder with its id, on any system", () => {
    assert.equal(isCopilotTranscript(SESSION, FILE), true);
    assert.equal(isCopilotTranscript(SESSION, `C:\\me\\.copilot\\session-state\\${SESSION}\\events.jsonl`), true);
  });

  it("is no other session's and no other file", () => {
    for (const path of [`${ROOT}/${OTHER}/events.jsonl`, `${ROOT}/${SESSION}/workspace.yaml`, "events.jsonl", ""])
      assert.equal(isCopilotTranscript(SESSION, path), false, path);
    assert.equal(isCopilotTranscript("notes", `${ROOT}/notes/events.jsonl`), false);
    assert.deepEqual([SESSION, `${SESSION}0`, "notes", ""].map(isCopilotSessionId), [true, false, false, false]);
  });

  it("is read below the folder of all sessions", () => {
    assert.equal(copilotSessionRootOf(FILE), ROOT);
    assert.equal(copilotSessionRootOf(`/home/me/Projeção/s/${SESSION}/events.jsonl`), "/home/me/Projeção/s");
  });

  it("is not read for a path the reader helper refuses", () => {
    for (const path of [
      `${ROOT}/${SESSION}/x/events.jsonl`,
      `${ROOT}/notes/events.jsonl`,
      `/home/../me/${SESSION}/events.jsonl`,
      `/home//me/${SESSION}/events.jsonl`,
      `/home/a\nb/${SESSION}/events.jsonl`,
      `/${SESSION}/events.jsonl`,
      `home/${SESSION}/events.jsonl`,
      "",
    ])
      assert.equal(copilotSessionRootOf(path), undefined, path);
  });
});
