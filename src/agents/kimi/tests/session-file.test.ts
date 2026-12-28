import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isKimiSessionId, isKimiTranscript, kimiSessionRootOf } from "#kimi/session-file.ts";

const ID = "session_9c568138-1ca2-4f06-9f19-a8288e4425ed";
const ROOT = "/home/me/.kimi-code/sessions";
const FILE = `${ROOT}/wd_work_f9be197a95b0/${ID}/agents/main/wire.jsonl`;

describe("where Kimi Code keeps a session", () => {
  it("is below the folder of its sessions", () => {
    assert.equal(kimiSessionRootOf(FILE), ROOT);
    assert.equal(kimiSessionRootOf(`/my kimi/sessions/wd_ação/${ID}/agents/main/wire.jsonl`), "/my kimi/sessions");
  });

  it("is no other path, which the helper would refuse", () => {
    const refused = [
      FILE.slice(1),
      FILE.replace("main", "agent-0"),
      FILE.replace("wire.jsonl", "state.json"),
      FILE.replace(ID, "session_x"),
      FILE.replace("session_9", "9"),
      FILE.replace("wd_work_f9be197a95b0", ".."),
      FILE.replace("wd_work_f9be197a95b0", "a\nb"),
      `/wd_work_f9be197a95b0/${ID}/agents/main/wire.jsonl`,
      "",
    ];
    for (const path of refused) assert.equal(kimiSessionRootOf(path), undefined, path);
  });

  it("names the session", () => {
    assert.equal(isKimiTranscript(ID, FILE), true);
    assert.equal(isKimiTranscript(ID, FILE.replaceAll("/", "\\")), true);
    assert.equal(isKimiTranscript(ID.replace("9c5", "8c5"), FILE), false);
    assert.equal(isKimiSessionId(ID), true);
    assert.equal(isKimiSessionId(ID.replace("session_", "")), false);
  });
});
