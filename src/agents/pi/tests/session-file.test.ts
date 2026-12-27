import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { piSessionIdOf, piSessionRootOf } from "#pi/session-file.ts";

const SESSION = "01a2b576-a2e9-70f5-97d3-9673004d797a";
const ROOT = "/home/me/.pi/agent/sessions";
const NAMED = `2026-12-27T03-06-20-778Z_${SESSION}.jsonl`;

describe("the session a Pi file holds by its name", () => {
  it("is the id after the time, or the whole name", () => {
    assert.equal(piSessionIdOf(NAMED), SESSION);
    assert.equal(piSessionIdOf(`${SESSION}.jsonl`), SESSION);
  });

  it("is not told by another name", () => {
    for (const name of [
      `_${SESSION}.jsonl`,
      `a b_${SESSION}.jsonl`,
      `a_b_${SESSION}.jsonl`,
      `${SESSION}.json`,
      "x.jsonl",
      "",
    ])
      assert.equal(piSessionIdOf(name), undefined, name);
  });
});

describe("the folder a Pi session file is read below", () => {
  it("is the one above the project's folder, whatever that folder is called", () => {
    for (const folder of ["--work--", "--home-me-My Projeção--", ".sessions"])
      assert.equal(piSessionRootOf(`${ROOT}/${folder}/${NAMED}`), ROOT, folder);
    assert.equal(piSessionRootOf(`${ROOT}/--work--/${SESSION}.jsonl`), ROOT);
  });

  it("is not told for a path the reader helper refuses", () => {
    for (const path of [
      `${ROOT}/My Project/${SESSION}.jsonl`,
      `${ROOT}/--work--/notes.jsonl`,
      `${ROOT}/../${NAMED}`,
      `${ROOT}//${NAMED}`,
      `${ROOT}/--w:x--/${NAMED}`,
      `${ROOT}/--a\nb--/${NAMED}`,
      `/sessions/${NAMED}`,
      `sessions/--work--/${NAMED}`,
      "",
    ])
      assert.equal(piSessionRootOf(path), undefined, path);
  });
});
