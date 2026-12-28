import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isGooseSessionId, isGooseStore } from "#goose/session-store.ts";

describe("where goose keeps its sessions", () => {
  it("is one database, whatever folder goose keeps its files in", () => {
    assert.equal(isGooseStore("/home/me/.local/share/goose/sessions/sessions.db"), true);
    assert.equal(isGooseStore("C:\\Users\\me\\AppData\\goose\\sessions\\sessions.db"), true);
    for (const path of ["/home/me/sessions.db", "/home/me/sessions/sessions.db-wal", "sessions/sessions.db", ""])
      assert.equal(isGooseStore(path), false, path);
  });

  it("names each session", () => {
    for (const id of ["20261228_1", "a-b", "a".repeat(128)]) assert.equal(isGooseSessionId(id), true, id);
    for (const id of ["", "a b", "../x", "a".repeat(129)]) assert.equal(isGooseSessionId(id), false, id);
  });
});
