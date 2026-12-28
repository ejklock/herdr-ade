import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isCrushSessionId, isCrushStore } from "#crush/session-store.ts";

describe("where Crush keeps its sessions", () => {
  it("is a database of a known name, whatever folder it is in", () => {
    assert.equal(isCrushStore("/home/me/project/.crush/crush.db"), true);
    assert.equal(isCrushStore("C:\\Users\\me\\project\\.crush\\crush.db"), true);
    for (const path of ["crush.db", "/home/me/.crush/crush.db-wal", "/home/me/mycrush.db", ""])
      assert.equal(isCrushStore(path), false, path);
  });

  it("names each session a person has, and not those of sub-agents", () => {
    const id = "45bb6bda-036a-4fd7-a531-f52d55450049";
    assert.equal(isCrushSessionId(id), true);
    for (const other of ["", "../x", id.slice(1), `${id}$$call_1`]) assert.equal(isCrushSessionId(other), false, other);
  });
});
