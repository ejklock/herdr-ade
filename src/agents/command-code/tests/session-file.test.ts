import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { commandCodeSessionRootOf } from "#command-code/session-file.ts";

const ROOT = "/home/me/.commandcode/projects";
const FILE = `${ROOT}/tmp-work/6d081888-c48a-4437-a3e9-719615130629.jsonl`;

describe("where Command Code keeps a session", () => {
  it("is below the folder of its projects", () => {
    assert.equal(commandCodeSessionRootOf(FILE), ROOT);
  });

  it("is no other path, which the helper would refuse", () => {
    const refused = [
      FILE.slice(1),
      FILE.replace(".jsonl", ".checkpoints.jsonl"),
      FILE.replace(".jsonl", ".meta.json"),
      FILE.replace("6d081888", "x"),
      FILE.replace("tmp-work", ".."),
      FILE.replace("tmp-work", "a b"),
      FILE.replace("home", "ho\nme"),
      FILE.replace(ROOT, ""),
      "",
    ];
    for (const path of refused) assert.equal(commandCodeSessionRootOf(path), undefined, path);
  });
});
