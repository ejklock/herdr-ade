import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { codexSessionIdOf, codexSessionRootOf, isCodexSessionId } from "#codex/session-file.ts";

const SESSION = "01a2b81d-5c86-76d0-8835-2b6d3c0e66c1";
const GOES_ON = "01a2b9aa-0000-7000-8000-000000000001";
const ROOT = "/home/me/.codex/sessions";
const NAMED = `rollout-2026-12-27T15-27-41-${SESSION}.jsonl`;

describe("the session a Codex file holds by its name", () => {
  it("has an id of the form Codex gives", () => {
    assert.deepEqual([SESSION, `${SESSION}x`, "last", ""].map(isCodexSessionId), [true, false, false, false]);
  });

  it("is the id after the time, also in a file the session goes on in", () => {
    assert.equal(codexSessionIdOf(NAMED), SESSION);
    assert.equal(codexSessionIdOf(`rollout-2026-12-27T15-27-41-${SESSION}_${GOES_ON}.jsonl`), SESSION);
  });

  it("is not told by another name", () => {
    for (const name of [
      `${SESSION}.jsonl`,
      `rollout-${SESSION}.jsonl`,
      `rollout-2026-12-27-${SESSION}.jsonl`,
      `rollout-2026-12-27T15-27-41-${SESSION}_x.jsonl`,
      `${NAMED}.zst`,
      "",
    ])
      assert.equal(codexSessionIdOf(name), undefined, name);
  });
});

describe("the folder a Codex session file is read below", () => {
  it("is the one above the year, the month and the day", () => {
    assert.equal(codexSessionRootOf(`${ROOT}/2026/12/27/${NAMED}`), ROOT);
    assert.equal(
      codexSessionRootOf(`/home/me/My Projeção/sessions/2026/12/27/${NAMED}`),
      "/home/me/My Projeção/sessions",
    );
  });

  it("is not told for a path the reader helper refuses", () => {
    for (const path of [
      `${ROOT}/2026/12/${NAMED}`,
      `${ROOT}/2026/12/7/${NAMED}`,
      `${ROOT}/2026/dec/27/${NAMED}`,
      `${ROOT}/2026/12/27/notes.jsonl`,
      `/home/../me/2026/12/27/${NAMED}`,
      `/home//me/2026/12/27/${NAMED}`,
      `/home/a\nb/2026/12/27/${NAMED}`,
      `/2026/12/27/${NAMED}`,
      `sessions/2026/12/27/${NAMED}`,
      "",
    ])
      assert.equal(codexSessionRootOf(path), undefined, path);
  });
});
