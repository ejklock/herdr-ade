import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isHermesSessionId, isHermesStore } from "#hermes/session-store.ts";

describe("where Hermes keeps its sessions", () => {
  it("is a database of a known name, in the folder of a profile", () => {
    assert.equal(isHermesStore("/home/me/.hermes/state.db"), true);
    assert.equal(isHermesStore("C:\\Users\\me\\.hermes\\profiles\\work\\state.db"), true);
    for (const path of ["state.db", "/home/me/.hermes/state.db-wal", "/home/me/.hermes/mystate.db", ""])
      assert.equal(isHermesStore(path), false, path);
  });

  it("names a session by the number it was given, or by when it began", () => {
    assert.equal(isHermesSessionId(`local-${"a1".repeat(32)}`), true);
    assert.equal(isHermesSessionId("20261228_055816_d2f886"), true);
    for (const other of ["", "../x", "a b", "a".repeat(129)]) assert.equal(isHermesSessionId(other), false, other);
  });
});
