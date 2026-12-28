// Test design: the views built from what an adapter read of a call.
//
// | part         | case                                                    | expected                                    |
// | a diff       | two hunks after a header; no hunk; "\ No newline"       | both with their lines; undefined; left out  |
// | replacements | two edits; one lacks a text; none                       | a hunk each; undefined; an empty list       |
// | an update    | hunks; no hunk held; no path                            | its counts; other; other                    |
// | a new file   | 9, 10 and 11 lines; empty; a part left out; no content  | the tenth is the last shown; no hunk; other |
// | a command    | text; empty; a part left out; none                      | command; other; command; other              |
// | read, search | named; an empty name                                    | the view; other                             |
// | web          | a query, an address; none, blank, a number, left out    | the view; other                             |
// | questions    | two, one that asks nothing between them; not a list     | answers by their place in the list; none    |
// | mcp          | server and tool; "__" in the tool; one part empty       | split at the first "__"; other              |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  OTHER_VIEW,
  askedQuestions,
  commandView,
  counted,
  mcpView,
  newFileView,
  readView,
  replacementHunks,
  searchView,
  unifiedHunks,
  updateView,
  webPageView,
  webSearchView,
} from "@herdr-ade/agent-kit";
import type { DiffHunk, DiffOp } from "@herdr-ade/agent-port";

const PATCH = `--- a/x
+++ b/x
@@ -1,2 +1,2 @@
 same
-old
+new
\\ No newline at end of file
@@ -9 +9,2 @@ fn
+more`;
const LEFT_OUT = { kind: "elided", line: 0, start: 10, end: 90, bytes: 80 } as const;

const marked = (hunks: readonly DiffHunk[] | undefined): [DiffOp, string][] | undefined =>
  hunks?.flatMap(({ lines }) => lines.map(({ op, text }) => [op, text.kind === "text" ? text.text : "-"] as const)) as
    | [DiffOp, string][]
    | undefined;
const linesOf = (count: number): string => Array.from({ length: count }, (_, index) => `${index}\n`).join("");

describe("the hunks of a change", () => {
  it("are those of a unified diff, without its header and the mark of a missing line break", () => {
    const hunks = unifiedHunks(PATCH);
    assert.deepEqual(
      hunks?.map(({ oldStart, newStart, lines }) => [oldStart, newStart, lines.length]),
      [
        [1, 1, 3],
        [9, 9, 1],
      ],
    );
    assert.deepEqual(marked(hunks)?.slice(0, 3), [
      ["context", "same"],
      ["remove", "old"],
      ["add", "new"],
    ]);
    assert.equal(unifiedHunks("+++ b/x\n+new"), undefined);
  });

  it("are the replacements asked for, all of them or none", () => {
    const texts = ({ a, b }: Readonly<Record<string, unknown>>) => ({ before: a, after: b });
    const hunks = replacementHunks(
      [
        { a: "x\ny", b: "z" },
        { a: "", b: "w" },
      ],
      texts,
    );
    assert.deepEqual(
      hunks?.map((hunk) => marked([hunk])),
      [
        [
          ["remove", "x"],
          ["remove", "y"],
          ["add", "z"],
        ],
        [["add", "w"]],
      ],
    );
    assert.equal(replacementHunks([{ a: "x", b: "z" }, { a: "x" }], texts), undefined);
    assert.equal(replacementHunks([null], texts), undefined);
    assert.deepEqual(replacementHunks([], texts), []);
  });
});

describe("the view of a change", () => {
  it("counts the lines of an update, and is other when the change or the file is not known", () => {
    const view = updateView("/x", unifiedHunks(PATCH));
    assert.ok(view.kind === "edit");
    assert.deepEqual([view.change, view.added, view.removed, view.omitted], ["update", 2, 1, 0]);
    assert.equal(updateView("/x", undefined), OTHER_VIEW);
    assert.equal(updateView("", []), OTHER_VIEW);
  });

  for (const [count, shown, omitted] of [
    [9, 9, 0],
    [10, 10, 0],
    [11, 10, 1],
  ] as const)
    it(`shows ${shown} of the ${count} lines of a file written whole`, () => {
      const view = newFileView("/x", linesOf(count));
      assert.ok(view.kind === "edit");
      assert.deepEqual(
        [view.change, view.hunks[0]?.lines.length, view.hunks[0]?.newStart, view.added, view.omitted],
        ["create", shown, 1, count, omitted],
      );
      assert.deepEqual(view.written, { kind: "text", text: linesOf(count) });
    });

  it("has no hunk for an empty file, one line for a content left out, and is other without a content", () => {
    const empty = newFileView("/x", "", "update");
    assert.ok(empty.kind === "edit");
    assert.deepEqual([empty.change, empty.hunks, empty.added], ["update", [], 0]);
    const leftOut = newFileView("/x", LEFT_OUT);
    assert.ok(leftOut.kind === "edit");
    assert.deepEqual(leftOut.hunks[0]?.lines, [{ op: "add", text: LEFT_OUT }]);
    assert.equal(newFileView("/x", 3), OTHER_VIEW);
    assert.equal(newFileView(undefined, "text"), OTHER_VIEW);
  });
});

describe("the view of a command, a read and a search", () => {
  it("holds a command that says something, or was left out", () => {
    const output = [{ kind: "text", text: "a.ts" } as const];
    assert.deepEqual(commandView("ls", output, 0), {
      kind: "command",
      command: { kind: "text", text: "ls" },
      output,
      exitCode: 0,
    });
    assert.equal(commandView(LEFT_OUT, [], null).kind, "command");
    assert.equal(commandView("", output, 0), OTHER_VIEW);
    assert.equal(commandView(undefined, output, 0), OTHER_VIEW);
  });

  it("holds the file or the pattern with what was found", () => {
    assert.deepEqual(readView("/x", counted(1, "line")), { kind: "read", path: "/x", detail: "1 line" });
    assert.deepEqual(searchView("a+", counted(2, "match", "matches")), {
      kind: "search",
      pattern: "a+",
      detail: "2 matches",
    });
    assert.equal(readView("", null), OTHER_VIEW);
    assert.equal(searchView(undefined, null), OTHER_VIEW);
  });
});

describe("the view of a web search and of a page read", () => {
  const links = [{ title: "A page", url: "https://example.com" }];
  const none = { status: null, bytes: null, durationMs: null };

  it("holds what was asked with what was found", () => {
    assert.deepEqual(webSearchView("gpui", links, 6100), {
      kind: "web-search",
      query: "gpui",
      links,
      durationMs: 6100,
    });
    assert.deepEqual(webPageView("https://example.com", { status: 200, bytes: 12, durationMs: 5 }), {
      kind: "web-page",
      url: "https://example.com",
      status: 200,
      bytes: 12,
      durationMs: 5,
    });
  });

  it("is other when the query or the address is no text that holds something", () => {
    for (const asked of [undefined, null, "", " \n\t", 5, LEFT_OUT]) {
      assert.equal(webSearchView(asked, links, 1), OTHER_VIEW, JSON.stringify(asked));
      assert.equal(webPageView(asked, none), OTHER_VIEW, JSON.stringify(asked));
    }
  });
});

describe("the questions asked", () => {
  it("take the answer of their place in the list, whatever is left out before them", () => {
    const listed = [{ question: "One?", header: "First" }, { header: "nothing" }, { question: "Three?" }];
    assert.deepEqual(
      askedQuestions(listed, (question, index) => (index === 2 ? `${question} yes` : null)),
      [
        { header: "First", question: "One?", answer: null },
        { header: "", question: "Three?", answer: "Three? yes" },
      ],
    );
    assert.deepEqual(
      askedQuestions("One?", () => null),
      [],
    );
  });
});

describe("the view of a tool of an MCP server", () => {
  it('is its server and its tool, split at the first "__" after the prefix', () => {
    assert.deepEqual(mcpView("mcp__a__b"), { kind: "mcp", server: "a", tool: "b" });
    assert.deepEqual(mcpView("mcp__a__b__c"), { kind: "mcp", server: "a", tool: "b__c" });
    assert.deepEqual(mcpView("mcp__plugin_agent-memory_agent-memory__memory_write"), {
      kind: "mcp",
      server: "plugin_agent-memory_agent-memory",
      tool: "memory_write",
    });
  });

  it("is other for a name that does not hold both parts", () => {
    for (const name of ["mcp__a", "mcp____b", "mcp__a__", "mcp__", "Bash", "", "xmcp__a__b"])
      assert.equal(mcpView(name), OTHER_VIEW, name);
  });
});
