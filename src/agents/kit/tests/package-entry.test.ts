import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

describe("the agent kit", () => {
  it("is one module by its package name and by its # alias", async () => {
    assert.equal(await import("@herdr-ade/agent-kit"), await import("#kit/index.ts"));
  });

  it("knows the shapes of no agent", () => {
    const folder = join(dirname(fileURLToPath(import.meta.url)), "../src");
    for (const file of readdirSync(folder)) {
      const code = readFileSync(join(folder, file), "utf8").replace(/^\s*(\/\/|\/?\*).*$/gm, "");
      for (const agent of [
        "claude",
        "codex",
        "opencode",
        "gemini",
        "antigravity",
        "kimi",
        "goose",
        "crush",
        "toolUse",
        "tool_use",
      ])
        assert.equal(code.toLowerCase().includes(agent.toLowerCase()), false, `${file} names ${agent}`);
    }
  });
});
