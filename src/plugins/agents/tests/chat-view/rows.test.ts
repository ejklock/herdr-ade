import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  callResultLines,
  commandOutputLines,
  ConversationRows,
  Disclosure,
  formatDuration,
  imageLabel,
  type CallContent,
  type ChatRow,
  type EditRow,
  type ToolGroupRow,
  type TurnRows,
  type WorkedRow,
} from "../../src/chat-view/rows.ts";
import type {
  Body,
  DiffLine,
  EditView,
  ImageReference,
  ToolCallItem,
  ToolResult,
  ToolView,
  Turn,
  TurnItem,
} from "@herdr-ade/agent-port";

// The rows a chat view draws from the conversation port's turns. Fixtures use the port's own types, so no agent is named.

const text = (value: string): Body => [{ kind: "text", text: value }];
const person = (id: string, value: string, images: readonly ImageReference[] = []): TurnItem => ({
  kind: "person",
  id,
  body: text(value),
  images,
});
const say = (id: string, value: string): TurnItem => ({ kind: "agent-text", id, body: text(value) });
const notice = (id: string, reason: "compaction" | "interrupted", value: string): TurnItem => ({
  kind: "notice",
  id,
  reason,
  text: value,
});
const result = (value: string, over: Partial<ToolResult> = {}): ToolResult => ({
  body: text(value),
  isError: false,
  images: [],
  ...over,
});
const call = (
  id: string,
  name: string,
  input: Record<string, unknown> = {},
  outcome: ToolResult | null = result("ok"),
  view: ToolView = { kind: "other" },
): ToolCallItem => ({
  kind: "tool-call",
  id,
  callId: `call-${id}`,
  name,
  input,
  result: outcome,
  view,
});
const keep = (value: string): DiffLine => ({ op: "context", text: { kind: "text", text: value } });
const add = (value: string): DiffLine => ({ op: "add", text: { kind: "text", text: value } });
const remove = (value: string): DiffLine => ({ op: "remove", text: { kind: "text", text: value } });
/** The change of the Edit Claude Code ran in the harness: line 2 of /work/notes.txt, from count = [3] to count = [4]. */
const notesEdit: EditView = {
  kind: "edit",
  path: "/work/notes.txt",
  change: "update",
  hunks: [
    {
      oldStart: 1,
      newStart: 1,
      lines: [keep("# Notes"), remove("count = [3]"), add("count = [4]"), keep('name = "alpha"')],
    },
  ],
  added: 1,
  removed: 1,
  omitted: 0,
};
const edit = (id: string, view: EditView = notesEdit, outcome: ToolResult | null = result("ok")): ToolCallItem =>
  call(id, "Edit", {}, outcome, view);
const command = (id: string, line: string, output: readonly string[], exitCode: number | null = null): ToolCallItem =>
  call(id, "Bash", { command: line }, result(output.join("\n")), {
    kind: "command",
    command: { kind: "text", text: line },
    output: output.map((text) => ({ kind: "text", text })),
    exitCode,
  });
const editIn = (rows: readonly ChatRow[]): EditRow => {
  const row = rows.find((candidate): candidate is EditRow => candidate.kind === "edit");
  assert.ok(row !== undefined, "there is an edit row");
  return row;
};
const image = (bytes: number, mediaType = "image/png"): ImageReference => ({
  kind: "image",
  line: 0,
  start: 10,
  end: 99,
  mediaType,
  bytes,
});

const SECOND = 1000;
const turnOf = (items: readonly TurnItem[], over: Partial<Turn> = {}): Turn => ({
  id: items[0]?.id ?? "turn",
  items,
  startedAt: 0,
  endedAt: 12 * SECOND,
  finished: true,
  ...over,
});

const rowsOfTurn = (turn: Turn): TurnRows => {
  const [only] = new ConversationRows().of([turn]);
  assert.ok(only !== undefined);
  return only;
};
const kinds = (rows: readonly ChatRow[]): string[] => rows.map((row) => row.kind);
const worked = (turn: TurnRows): WorkedRow => {
  const row = turn.rows.find((candidate): candidate is WorkedRow => candidate.kind === "worked");
  assert.ok(row !== undefined, "the turn has a worked row");
  return row;
};
const groupIn = (rows: readonly ChatRow[]): ToolGroupRow => {
  const row = rows.find((candidate): candidate is ToolGroupRow => candidate.kind === "tool-group");
  assert.ok(row !== undefined, "there is a tool group");
  return row;
};
/** The names a group of one call of each of these tools shows in its title. */
const namesOf = (...tools: string[]): string => {
  const calls = tools.map((tool, at) => call(`c${at}`, tool));
  return groupIn(rowsOfTurn(turnOf([person("p1", "go"), ...calls], { finished: false })).rows).names;
};
/** A part of an input the reader helper left out, as an adapter passes it on. */
const leftOut = (bytes: number) => ({ kind: "elided", line: 1, start: 2, end: 3, bytes });
/** What the row of a call of another tool with this input shows. */
const fieldsOf = (input: Record<string, unknown>): Extract<CallContent, { kind: "fields" }> => {
  const turn = turnOf([person("p1", "go"), call("c1", "Other", input)], { finished: false });
  const content = groupIn(rowsOfTurn(turn).rows).calls[0]?.content;
  assert.equal(content?.kind, "fields");
  return content as Extract<CallContent, { kind: "fields" }>;
};

describe("the person's message", () => {
  it("is a bubble row with the text", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "run the tests"), say("a1", "done")]));
    assert.deepEqual(rows.rows[0], { kind: "person", id: "p1", text: "run the tests", images: [] });
  });

  it("holds the references of the images attached, in the order they were attached", () => {
    const first = image(2048);
    const second = { ...image(3 * 1024 * 1024, "image/jpeg"), start: 500, end: 900 };
    const rows = rowsOfTurn(turnOf([person("p1", "see", [first, second]), say("a1", "ok")]));
    assert.deepEqual(rows.rows[0], { kind: "person", id: "p1", text: "see", images: [first, second] });
  });

  it("holds no images for a message that attached none", () => {
    const first = rowsOfTurn(turnOf([person("p1", "plain"), say("a1", "ok")])).rows[0];
    assert.equal(first?.kind === "person" ? first.images.length : undefined, 0);
  });

  it("labels an image by its media type and size, for a place that cannot draw it", () => {
    assert.equal(imageLabel(image(2048)), "image/png, 2 KB");
    assert.equal(imageLabel(image(3 * 1024 * 1024, "image/jpeg")), "image/jpeg, 3 MB");
  });

  it("keeps the text that surrounds a part left out, and says how much was left out", () => {
    const body: Body = [
      { kind: "text", text: "before " },
      { kind: "elided", line: 0, start: 1, end: 2, bytes: 300_000 },
      { kind: "text", text: " after" },
    ];
    const rows = rowsOfTurn(turnOf([{ kind: "person", id: "p1", body, images: [] }, say("a1", "ok")]));
    const first = rows.rows[0];
    assert.equal(first?.kind === "person" ? first.text : undefined, "before [293 KB left out] after");
  });
});

describe("the agent's text", () => {
  it("is a Markdown row of the whole text", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "hi"), say("a1", "# Title\n\n- one\n- two")]));
    assert.deepEqual(rows.rows[1], { kind: "agent-text", id: "a1", markdown: "# Title\n\n- one\n- two" });
  });

  it("says how much of an elided part was left out instead of showing the reference", () => {
    const body: Body = [
      { kind: "text", text: "start " },
      { kind: "elided", line: 7, start: 100, end: 900, bytes: 65_536 },
    ];
    const rows = rowsOfTurn(turnOf([person("p1", "hi"), { kind: "agent-text", id: "a1", body }]));
    const row = rows.rows[1];
    assert.equal(row?.kind === "agent-text" ? row.markdown : undefined, "start [64 KB left out]");
    assert.ok(!JSON.stringify(rows).includes('"start":100'));
  });
});

describe("tool calls", () => {
  it("form one group row for consecutive calls, with the count and the names", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Read"), call("c2", "Bash"), call("c3", "Read")], {
      finished: false,
    });
    const group = groupIn(rowsOfTurn(turn).rows);
    assert.equal(group.title, "3 tools");
    assert.equal(group.names, "Read ×2, Bash");
    assert.equal(group.calls.length, 3);
    assert.equal(group.id, "c1#group");
  });

  it("start a new group after the agent's text", () => {
    const turn = turnOf(
      [person("p1", "go"), call("c1", "Read"), say("a1", "reading"), call("c2", "Bash"), call("c3", "Bash")],
      { finished: false },
    );
    const groups = rowsOfTurn(turn).rows.filter((row): row is ToolGroupRow => row.kind === "tool-group");
    assert.deepEqual(
      groups.map((group) => group.title),
      ["1 tool", "2 tools"],
    );
  });

  it("list a call of another tool with its main field, its other fields and its result", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "WebSearch", { query: "gpui" }, result("results\n"))], {
      finished: false,
    });
    const [only] = groupIn(rowsOfTurn(turn).rows).calls;
    assert.deepEqual(only, {
      id: "c1",
      name: "WebSearch",
      content: { kind: "fields", main: "gpui", fields: [] },
      result: { text: "results\n", whole: "results\n", copies: true, failed: false, images: [] },
    });
  });

  it("list a command as the command and its first four lines of output, counting the lines after them", () => {
    const turn = turnOf(
      [person("p1", "go"), command("c1", "npm test", ["one", "", "two", "three", "four", "five", "six"])],
      { finished: false },
    );
    const [only] = groupIn(rowsOfTurn(turn).rows).calls;
    assert.deepEqual(only?.content, {
      kind: "command",
      command: "npm test",
      head: ["one", "two", "three", "four"],
      more: 2,
      rest: "five\nsix",
      status: undefined,
    });
  });

  it("list a command with the exit status it ended with", () => {
    const turn = turnOf([person("p1", "go"), command("c1", "false", [], 1), command("c2", "true", [], 0)], {
      finished: false,
    });
    const calls = groupIn(rowsOfTurn(turn).rows).calls;
    assert.deepEqual(
      calls.map((row) => (row.content.kind === "command" ? row.content.status : "not a command")),
      ["exit 1", "exit 0"],
    );
  });

  it("list a read as its file name after its folder, and a search as its pattern, each on one line with its detail", () => {
    const read = call("c1", "Read", {}, result("x"), {
      kind: "read",
      path: "/home/me/work/src/a.ts",
      detail: "12 lines",
    });
    const search = call("c2", "Grep", {}, null, { kind: "search", pattern: "a/b", detail: null });
    const turn = turnOf([person("p1", "go"), read, search], { finished: false });
    const calls = groupIn(rowsOfTurn(turn).rows).calls;
    assert.deepEqual(
      calls.map((row) => row.content),
      [
        { kind: "line", did: "read", folder: "src/", target: "a.ts", detail: "12 lines" },
        { kind: "line", did: "search", folder: "", target: "a/b", detail: undefined },
      ],
    );
  });

  it("cut a long input value and say how many characters were cut", () => {
    const long = "x".repeat(250);
    assert.deepEqual(fieldsOf({ path: "/a", content: long, short: "y".repeat(200) }).fields, [
      { name: "content", value: `${"x".repeat(200)}… 50 more characters` },
      { name: "short", value: "y".repeat(200) },
    ]);
  });

  it("show an input value left out as how much was left out, even deep in the input", () => {
    const input = { edits: [{ new_string: leftOut(131_072) }] };
    assert.deepEqual(fieldsOf(input).fields, [{ name: "edits.0.new_string", value: "[128 KB left out]" }]);
  });

  it("says what another tool did by its main field", () => {
    const cases: [string, Record<string, unknown>, string | undefined, [string, string][]][] = [
      ["one field", { query: "gpui" }, "gpui", []],
      ["the main field after another", { limit: 5, query: "a" }, "a", [["limit", "5"]]],
      ["a blank preferred field", { query: "  ", id: 7 }, "7", []],
      ["a value of several lines", { prompt: "one\ntwo" }, "one", [["prompt", "one\ntwo"]]],
      [
        "blank lines before the first one",
        { summary: "\n\n  first\nsecond" },
        "first",
        [["summary", "\n\n  first\nsecond"]],
      ],
      ["one line between blank ones", { summary: "\n only \n" }, "only", []],
      ["no input", {}, undefined, []],
      ["a main field left out", { query: leftOut(131_072) }, "[128 KB left out]", []],
      ["no field that reads on a line", { list: ["a"], nothing: null }, undefined, [["list", "a"]]],
      ["a boolean", { list: [], force: false }, "false", []],
      ["a main field of the wrong shape", { command: { run: "x" }, url: "u" }, "u", [["command.run", "x"]]],
    ];
    for (const [what, input, main, fields] of cases)
      assert.deepEqual(
        fieldsOf(input),
        { kind: "fields", main, fields: fields.map(([name, value]) => ({ name, value })) },
        what,
      );
    const preferred = "command query pattern url file_path path description summary title name skill prompt".split(" ");
    preferred.forEach((name, at) => {
      // This field and those after it, given last first, so that the input's order does not choose.
      const later = preferred.slice(at);
      later.reverse();
      const input = Object.fromEntries([["other", "first"], ...later.map((field) => [field, `the ${field}`])]);
      assert.equal(fieldsOf(input).main, `the ${name}`, name);
    });
  });

  it("writes the other fields of a call without JSON marks", () => {
    const input = {
      query: "q",
      text: "a\nb",
      zero: 0,
      on: false,
      tags: ["a", "", "b", 3, null, true],
      edits: [
        { path: "/a", replace: null },
        { path: "/b", extra: { deep: "d" } },
      ],
      none: null,
      empty: "",
      blank: "   ",
      noList: [],
      noObject: {},
      noValues: [null, ""],
    };
    assert.deepEqual(fieldsOf(input).fields, [
      { name: "text", value: "a\nb" },
      { name: "zero", value: "0" },
      { name: "on", value: "false" },
      { name: "tags", value: "a, b, 3, true" },
      { name: "edits.0.path", value: "/a" },
      { name: "edits.1.path", value: "/b" },
      { name: "edits.1.extra.deep", value: "d" },
    ]);
  });

  it("says what another tool did by its main field, holding 2000 characters of it and keeping among the fields one it cannot hold", () => {
    const x = (length: number): string => "x".repeat(length);
    const held = `${x(2000)}… 1 more character`;
    const cases: [string, string, string, [string, string][]][] = [
      ["200 characters", x(200), x(200), []],
      ["201 characters", x(201), x(201), []],
      ["2000 characters", x(2000), x(2000), []],
      ["2001 characters", x(2001), held, [["url", held]]],
      ["two lines", "one\ntwo", "one", [["url", "one\ntwo"]]],
      ["two lines past 200 characters", `${x(300)}\ntwo`, x(300), [["url", `${x(300)}\ntwo`]]],
      ["one short line", "one", "one", []],
      ["200 characters and a line break", `${x(200)}\n`, x(200), []],
    ];
    for (const [what, value, main, fields] of cases)
      assert.deepEqual(
        fieldsOf({ url: value }),
        { kind: "fields", main, fields: fields.map(([name, held]) => ({ name, value: held })) },
        what,
      );
  });

  it("says what another tool did by its main field, in bounded work for an input of many keys", () => {
    const size = 100_000;
    /** An input of `size` keys holding `filler`, with a `url` before the key at `mainAt`, and the keys read of it. */
    const watched = (filler: string, mainAt: number | undefined) => {
      const record: Record<string, unknown> = {};
      for (let at = 0; at <= size; at += 1) {
        if (at === mainAt) record["url"] = "u";
        if (at < size) record[`f${at}`] = filler;
      }
      const read = new Set<PropertyKey>();
      const input = new Proxy(record, {
        get: (target, key) => {
          read.add(key);
          return Reflect.get(target, key) as unknown;
        },
        getOwnPropertyDescriptor: (target, key) => {
          read.add(key);
          return Reflect.getOwnPropertyDescriptor(target, key);
        },
      });
      return { input, read };
    };
    for (const filler of ["v", ""])
      for (const mainAt of [0, size / 2, size, undefined]) {
        const what = `filled with "${filler}", main field at ${mainAt}`;
        const { input, read } = watched(filler, mainAt);
        const { main, fields } = fieldsOf(input);
        assert.equal(main, mainAt === undefined ? filler || undefined : "u", what);
        // The read limit, and the names the main field is looked for by.
        assert.ok(read.size <= 1012, `${what}: ${read.size} keys read`);
        if (filler === "") continue;
        const others = mainAt === undefined ? size - 1 : size;
        assert.equal(fields.length, 40, what);
        assert.deepEqual(fields.at(-1), { name: "…", value: `${others - 39} more` }, what);
      }
  });

  it("writes the other fields of a call without JSON marks, with a true note of what a list was cut by", () => {
    const x = "x".repeat(500);
    const short = new Array<string>();
    for (let at = 0; at < 100; at += 1) short.push("abcde");
    const cases: [string, string[], string][] = [
      ["one long text", [x], `${x.slice(0, 200)}… 300 more characters`],
      ["two texts", [x.slice(0, 100), "y".repeat(120)], `${x.slice(0, 100)}, ${"y".repeat(98)}… 22 more characters`],
      ["a long text and more", [x, "b", "c"], `${x.slice(0, 200)}… 300 more characters, 2 more values`],
      ["many short values", short, `${short.join(", ").slice(0, 200)}… 1 more character, 71 more values`],
      ["one character over", [x.slice(0, 201)], `${x.slice(0, 200)}… 1 more character`],
      ["one value left", [x.slice(0, 198), "b"], `${x.slice(0, 198)}… 1 more value`],
      ["only empty values left", [x.slice(0, 200), "", ""], x.slice(0, 200)],
    ];
    for (const [what, values, value] of cases)
      assert.deepEqual(fieldsOf({ query: "q", l: values }).fields, [{ name: "l", value }], what);
    const over = x.slice(0, 201);
    const shown = `${x.slice(0, 200)}… 1 more character`;
    assert.deepEqual(fieldsOf({ query: "q", note: over, [over]: "v" }).fields, [
      { name: "note", value: shown },
      { name: shown, value: "v" },
    ]);
  });

  it("writes the other fields of a call without JSON marks, for a list that mixes plain values and objects", () => {
    assert.deepEqual(fieldsOf({ query: "q", l: ["a", { b: 1 }, "c"] }).fields, [
      { name: "l.0", value: "a" },
      { name: "l.1.b", value: "1" },
      { name: "l.2", value: "c" },
    ]);
  });

  /** A main field and this many numbered ones after it. */
  const numbered = (count: number): Record<string, unknown> => ({
    query: "q",
    ...Object.fromEntries(Array.from({ length: count }, (_, at) => [`f${at}`, at])),
  });

  it("writes the other fields of a call without JSON marks, 40 at most and the last counting the rest", () => {
    const all = fieldsOf(numbered(40)).fields;
    assert.equal(all.length, 40);
    assert.deepEqual(all.at(-1), { name: "f39", value: "39" });
    const cut = fieldsOf(numbered(41)).fields;
    assert.equal(cut.length, 40);
    assert.deepEqual(cut.slice(-2), [
      { name: "f38", value: "38" },
      { name: "…", value: "2 more" },
    ]);
  });

  it("writes the other fields of a call without JSON marks, in bounded work for a hostile input", () => {
    let deep: unknown = "bottom";
    for (let level = 0; level < 50; level += 1) deep = { a: deep };
    const [nested, ...none] = fieldsOf({ query: "q", deep }).fields;
    assert.deepEqual(none, []);
    assert.match(nested?.name ?? "", /^deep(\.a)+$/);
    assert.equal(nested?.value, "…");

    let read = 0;
    const items = Array.from({ length: 10_000 }, (_, at) => ({
      get n() {
        read += 1;
        return at;
      },
    }));
    const many = fieldsOf({ items }).fields;
    assert.equal(many.length, 40);
    assert.deepEqual(many.at(-1), { name: "…", value: "9961 more" });
    assert.ok(read <= 41, `${read} of the 10000 objects were read`);

    let looked = 0;
    const blanks = new Proxy(
      Array.from({ length: 10_000 }, () => ""),
      {
        get: (target, key) => {
          if (typeof key === "string" && key !== "length") looked += 1;
          return Reflect.get(target, key) as unknown;
        },
      },
    );
    assert.equal(fieldsOf({ query: "q", blanks }).fields.length, 1);
    assert.ok(looked <= 1000, `${looked} of the 10000 blanks were read`);

    assert.deepEqual(fieldsOf({ query: "q", paths: ["a", leftOut(2048)] }).fields, [
      { name: "paths", value: "a, [2 KB left out]" },
    ]);
    const hostile = JSON.parse('{"query":"q","__proto__":{"polluted":"yes"}}') as Record<string, unknown>;
    assert.deepEqual(fieldsOf(hostile).fields, [{ name: "__proto__.polluted", value: "yes" }]);
  });

  it("counts the calls of a repeated tool in the title of a group", () => {
    assert.equal(namesOf("WebSearch"), "WebSearch");
    assert.equal(namesOf("ToolSearch", ...Array.from({ length: 5 }, () => "WebSearch")), "ToolSearch, WebSearch ×5");
    assert.equal(namesOf("Read", "Bash", "Read"), "Read ×2, Bash");
  });

  it("show a result with its error flag and the references of its images", () => {
    const picture = image(5000);
    const outcome = result("boom", { isError: true, images: [picture] });
    const turn = turnOf([person("p1", "go"), call("c1", "Bash", {}, outcome)], { finished: false });
    const group = groupIn(rowsOfTurn(turn).rows);
    assert.deepEqual(group.calls[0]?.result, {
      text: "boom",
      whole: "boom",
      copies: true,
      failed: true,
      images: [picture],
    });
    assert.equal(group.failed, true);
  });

  it("show no images for a result that holds none", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash", {}, result("ok"))], { finished: false });
    assert.deepEqual(groupIn(rowsOfTurn(turn).rows).calls[0]?.result?.images, []);
  });

  it("cut a long result text and say how many characters were cut", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash", {}, result("z".repeat(4001)))], { finished: false });
    const [only] = groupIn(rowsOfTurn(turn).rows).calls;
    assert.equal(only?.result?.text, `${"z".repeat(4000)}… 1 more characters`);
  });

  it("show a call with no result yet as running, and its group too", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash", {}, result("ok")), call("c2", "Bash", {}, null)], {
      finished: false,
    });
    const group = groupIn(rowsOfTurn(turn).rows);
    assert.equal(group.calls[0]?.result !== undefined, true);
    assert.equal(group.calls[1]?.result, undefined);
    assert.equal(group.running, true);
  });

  it("show a group whose calls all have results as not running", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash")], { finished: false });
    assert.equal(groupIn(rowsOfTurn(turn).rows).running, false);
  });
});

describe("a change to a file", () => {
  it("is a row of its own between the groups of the calls around it, in order", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Read"), call("c2", "Grep"), edit("c3"), call("c4", "Bash")], {
      finished: false,
    });
    const rows = rowsOfTurn(turn).rows;
    assert.deepEqual(kinds(rows), ["person", "tool-group", "edit", "tool-group"]);
    const groups = rows.filter((row): row is ToolGroupRow => row.kind === "tool-group");
    assert.deepEqual(
      groups.map((group) => group.names),
      ["Read, Grep", "Bash"],
    );
    assert.equal(rows[2]?.id, "c3");
  });

  it("alone is one edit row: the file, the counts, and each line numbered with its changed words marked", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), edit("c1")], { finished: false })).rows;
    assert.deepEqual(kinds(rows), ["person", "edit"]);
    const lines = [
      { op: "context", number: 1, segments: [{ text: "# Notes", changed: false }] },
      {
        op: "remove",
        number: 2,
        segments: [
          { text: "count = [", changed: false },
          { text: "3", changed: true },
          { text: "]", changed: false },
        ],
      },
      {
        op: "add",
        number: 2,
        segments: [
          { text: "count = [", changed: false },
          { text: "4", changed: true },
          { text: "]", changed: false },
        ],
      },
      { op: "context", number: 3, segments: [{ text: 'name = "alpha"', changed: false }] },
    ] as const;
    assert.deepEqual(editIn(rows), {
      kind: "edit",
      id: "c1",
      name: "Edit",
      title: "Update",
      folder: "work/",
      file: "notes.txt",
      added: 1,
      removed: 1,
      head: [lines],
      more: 0,
      hunks: [lines],
      omitted: 0,
      newText: '# Notes\ncount = [4]\nname = "alpha"',
      copies: true,
      result: { text: "ok", whole: "ok", copies: true, failed: false, images: [] },
    } satisfies EditRow);
  });

  it("numbers a kept or removed line as the old file counts it and an added line as the new file does", () => {
    const moved: EditView = {
      ...notesEdit,
      hunks: [{ oldStart: 10, newStart: 12, lines: [keep("a"), remove("b"), add("c"), keep("d")] }],
    };
    const row = editIn(rowsOfTurn(turnOf([person("p1", "go"), edit("c1", moved)], { finished: false })).rows);
    assert.deepEqual(
      row.hunks.flat().map((line) => line.number),
      [10, 11, 13, 12],
    );
  });

  it("numbers a made file's lines from its first one, and no line of a change with no start", () => {
    const created: EditView = {
      kind: "edit",
      path: "notes.txt",
      change: "create",
      hunks: [{ oldStart: null, newStart: 1, lines: [add("a"), add("b")] }],
      added: 2,
      removed: 0,
      omitted: 0,
    };
    const made = editIn(
      rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Write", {}, result("ok"), created)], { finished: false }))
        .rows,
    );
    assert.deepEqual(
      made.hunks.flat().map((line) => line.number),
      [1, 2],
    );
    const running: EditView = {
      ...notesEdit,
      hunks: [{ oldStart: null, newStart: null, lines: [keep("x"), remove("y")] }],
    };
    const unnumbered = editIn(
      rowsOfTurn(turnOf([person("p1", "go"), edit("c2", running, null)], { finished: false })).rows,
    );
    assert.deepEqual(
      unnumbered.hunks.flat().map((line) => line.number),
      [undefined, undefined],
    );
  });

  it("opens its first 40 lines across its hunks and counts the rest behind them", () => {
    const lines = (count: number, from: number): DiffLine[] =>
      Array.from({ length: count }, (_, index) => add(`line ${from + index}`));
    const long: EditView = {
      ...notesEdit,
      hunks: [
        { oldStart: 1, newStart: 1, lines: lines(30, 1) },
        { oldStart: 50, newStart: 80, lines: lines(15, 31) },
      ],
      added: 45,
      removed: 0,
    };
    const row = editIn(rowsOfTurn(turnOf([person("p1", "go"), edit("c1", long)], { finished: false })).rows);
    assert.deepEqual(
      row.head.map((hunk) => hunk.length),
      [30, 10],
    );
    assert.equal(row.more, 5);
    assert.deepEqual(
      row.hunks.map((hunk) => hunk.length),
      [30, 15],
    );
    assert.equal(row.head[1]?.at(-1)?.number, 89);
  });

  it("opens a change of 40 lines whole", () => {
    const whole: EditView = {
      ...notesEdit,
      hunks: [{ oldStart: 1, newStart: 1, lines: Array.from({ length: 40 }, () => keep("x")) }],
    };
    const row = editIn(rowsOfTurn(turnOf([person("p1", "go"), edit("c1", whole)], { finished: false })).rows);
    assert.deepEqual([row.head[0]?.length, row.more], [40, 0]);
  });

  it("one after another are consecutive edit rows", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), edit("c1"), edit("c2")], { finished: false })).rows;
    assert.deepEqual(kinds(rows), ["person", "edit", "edit"]);
  });

  it("while it runs is an edit row with no result, and with no numbers where the change gives none", () => {
    const running: EditView = {
      ...notesEdit,
      hunks: [{ oldStart: null, newStart: null, lines: [remove("count = [3]"), add("count = [4]")] }],
    };
    const row = editIn(rowsOfTurn(turnOf([person("p1", "go"), edit("c1", running, null)], { finished: false })).rows);
    assert.equal(row.result, undefined);
    assert.deepEqual(
      row.hunks.flat().map((line) => line.number),
      [undefined, undefined],
    );
  });

  it("that makes a file is titled Create and counts the lines it leaves out", () => {
    const created: EditView = {
      kind: "edit",
      path: "notes.txt",
      change: "create",
      hunks: [{ oldStart: null, newStart: 1, lines: [add("a"), add("b")] }],
      added: 30,
      removed: 0,
      omitted: 28,
    };
    const row = editIn(
      rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Write", {}, result("ok"), created)], { finished: false }))
        .rows,
    );
    assert.deepEqual([row.title, row.folder, row.file, row.added, row.omitted], ["Create", "", "notes.txt", 30, 28]);
    assert.deepEqual(
      row.hunks.flat().map((line) => [line.number, line.segments]),
      [
        [1, [{ text: "a", changed: false }]],
        [2, [{ text: "b", changed: false }]],
      ],
    );
  });

  it("that failed keeps the error it got", () => {
    const row = editIn(
      rowsOfTurn(
        turnOf([person("p1", "go"), edit("c1", notesEdit, result("File has not been read yet.", { isError: true }))], {
          finished: false,
        }),
      ).rows,
    );
    assert.deepEqual(row.result, {
      text: "File has not been read yet.",
      whole: "File has not been read yet.",
      copies: true,
      failed: true,
      images: [],
    });
  });

  it("stays in sight after its turn ends, after the fold of the other work and before the last text", () => {
    const rows = rowsOfTurn(
      turnOf([
        person("p1", "go"),
        say("a1", "editing"),
        call("c1", "Read"),
        edit("c2"),
        call("c3", "Bash"),
        edit("c4"),
        say("a2", "done"),
      ]),
    );
    assert.deepEqual(kinds(rows.rows), ["person", "worked", "edit", "edit", "agent-text"]);
    assert.deepEqual(
      rows.rows.filter((row) => row.kind === "edit").map((row) => row.id),
      ["c2", "c4"],
    );
    assert.deepEqual(kinds(worked(rows).rows), ["agent-text", "tool-group", "tool-group"]);
  });

  it("stays in sight after a turn that ended without text, after the fold of its other calls", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Read"), edit("c2")]));
    assert.deepEqual(kinds(rows.rows), ["person", "worked", "edit"]);
  });

  it("leaves no Worked row when it was the only work before the last text", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), edit("c1"), say("a1", "done")]));
    assert.deepEqual(kinds(rows.rows), ["person", "edit", "agent-text"]);
  });
});

describe("a finished turn", () => {
  it("folds what lies between the person's message and the last text behind one Worked row, closed by default", () => {
    const turn = turnOf([
      person("p1", "go"),
      say("a1", "let me look"),
      call("c1", "Read"),
      call("c2", "Bash"),
      say("a2", "all done"),
    ]);
    const rows = rowsOfTurn(turn);
    assert.deepEqual(kinds(rows.rows), ["person", "worked", "agent-text"]);
    const fold = worked(rows);
    assert.equal(fold.label, "Worked for 12 s");
    assert.equal(fold.defaultOpen, false);
    assert.deepEqual(kinds(fold.rows), ["agent-text", "tool-group"]);
    const last = rows.rows[2];
    assert.equal(last?.kind === "agent-text" ? last.markdown : undefined, "all done");
  });

  it("has no Worked row when nothing lies between the message and the text", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "hi"), say("a1", "hello")]));
    assert.deepEqual(kinds(rows.rows), ["person", "agent-text"]);
  });

  it("folds a turn of only tool calls with no final text, and shows nothing as the answer", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Bash"), call("c2", "Bash")]));
    assert.deepEqual(kinds(rows.rows), ["person", "worked"]);
    assert.deepEqual(kinds(worked(rows).rows), ["tool-group"]);
  });

  it("keeps a notice after the work visible as a muted line outside the fold", () => {
    const rows = rowsOfTurn(
      turnOf([person("p1", "go"), call("c1", "Bash"), notice("n1", "interrupted", "Interrupted by the person")]),
    );
    assert.deepEqual(kinds(rows.rows), ["person", "worked", "notice"]);
    assert.deepEqual(rows.rows[2], { kind: "notice", id: "n1", text: "Interrupted by the person" });
  });

  it("keeps the stop and what the person ran after it in sight, when the turn said nothing", () => {
    const stop = notice("n1", "interrupted", "Interrupted");
    const ranAfter = rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Bash"), stop, call("c2", "Bash")]));
    assert.deepEqual(kinds(ranAfter.rows), ["person", "worked", "notice", "tool-group"]);
    assert.deepEqual(kinds(worked(ranAfter).rows), ["tool-group"]);
    const compacted = notice("n0", "compaction", "");
    const shorter = rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Bash"), compacted, stop]));
    assert.deepEqual(kinds(shorter.rows), ["person", "worked", "notice", "notice"]);
    const goesOn = rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Bash"), compacted, call("c2", "Bash")]));
    assert.deepEqual(kinds(goesOn.rows), ["person", "worked"]);
  });

  it("names a notice that carries no text by its reason", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), say("a1", "ok"), notice("n1", "compaction", "")]));
    assert.deepEqual(rows.rows[2], { kind: "notice", id: "n1", text: "Conversation compacted" });
  });

  it("draws a turn whose person message is on an earlier page without a person row", () => {
    const rows = rowsOfTurn(turnOf([call("c1", "Bash"), say("a1", "done")], { id: "c1" }));
    assert.deepEqual(kinds(rows.rows), ["worked", "agent-text"]);
  });

  it("says only Worked when the turn has no times", () => {
    const rows = rowsOfTurn(turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")], { startedAt: null }));
    assert.equal(worked(rows).label, "Worked");
  });

  it("gives the Worked row an id that stays when more turns follow it", () => {
    const first = turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")]);
    const next = turnOf([person("p2", "again"), say("a2", "ok")], { finished: false });
    const before = worked(rowsOfTurn(first)).id;
    const [firstRows] = new ConversationRows().of([first, next]);
    assert.equal(worked(firstRows ?? { id: "", rows: [] }).id, before);
  });
});

describe("an unfinished turn", () => {
  it("shows everything, in order, with its tool groups open", () => {
    const turn = turnOf([person("p1", "go"), say("a1", "looking"), call("c1", "Read"), call("c2", "Read")], {
      finished: false,
    });
    const rows = rowsOfTurn(turn);
    assert.deepEqual(kinds(rows.rows), ["person", "agent-text", "tool-group"]);
    assert.equal(groupIn(rows.rows).defaultOpen, true);
  });
});

describe("a duration", () => {
  const label = (milliseconds: number): string => formatDuration(milliseconds);

  it("is seconds under a minute: 0 s and 59 s", () => {
    assert.deepEqual([label(0), label(59_000), label(59_999)], ["0 s", "59 s", "59 s"]);
  });

  it("is minutes and seconds from a minute: 61 s, 2 min and 59 min 59 s", () => {
    assert.deepEqual(
      [label(60_000), label(61_000), label(120_000), label(3_599_000)],
      ["1 min", "1 min 1 s", "2 min", "59 min 59 s"],
    );
  });

  it("is hours and minutes from an hour: 1 h 2 min, 1 h and 25 h", () => {
    assert.deepEqual(
      [label(3_720_000), label(3_600_000), label(3_725_000), label(25 * 3_600_000)],
      ["1 h 2 min", "1 h", "1 h 2 min", "25 h"],
    );
  });

  it("is 0 s when the end lies before the start", () => {
    assert.equal(label(-5000), "0 s");
  });

  it("is what a Worked row says for the turn's times", () => {
    const turn = turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")], {
      startedAt: 1000,
      endedAt: 1000 + 3_720_000,
    });
    assert.equal(worked(rowsOfTurn(turn)).label, "Worked for 1 h 2 min");
  });
});

describe("the rows of one conversation", () => {
  it("are the same object when the same turns come again, so the view does no work", () => {
    const model = new ConversationRows();
    const turns = [turnOf([person("p1", "hi"), say("a1", "hello")])];
    assert.equal(model.of(turns), model.of(turns));
  });

  it("are made anew when the turns are another array", () => {
    const model = new ConversationRows();
    const first = model.of([turnOf([person("p1", "hi"), say("a1", "hello")])]);
    const second = model.of([turnOf([person("p1", "hi"), say("a1", "hello")])]);
    assert.notEqual(first, second);
    assert.deepEqual(first, second);
  });

  it("keep the rows of a turn that did not change when the turns are made anew, and make only the changed turn's", () => {
    const model = new ConversationRows();
    const settled = (): Turn => turnOf([person("p1", "hi"), call("c1", "Bash"), say("a1", "hello")]);
    const first = model.of([settled(), turnOf([person("p2", "next")], { finished: false, endedAt: null })]);
    const second = model.of([
      settled(),
      turnOf([person("p2", "next"), say("a2", "typing")], { finished: false, endedAt: null }),
    ]);
    assert.equal(second[0], first[0]);
    assert.notEqual(second[1], first[1]);
    assert.deepEqual(
      second[1]?.rows.map((row) => row.kind),
      ["person", "agent-text"],
    );
  });

  it("make a turn's rows anew when a result arrives for one of its calls", () => {
    const model = new ConversationRows();
    const running = turnOf([person("p1", "go"), call("c1", "Bash", {}, null)], { finished: false, endedAt: null });
    const done = turnOf([person("p1", "go"), call("c1", "Bash", {}, result("fake-tool-ok"))], {
      finished: false,
      endedAt: null,
    });
    const first = model.of([running]);
    const second = model.of([done]);
    assert.notEqual(second[0], first[0]);
    assert.equal(groupIn(second[0]?.rows ?? []).calls[0]?.result?.text, "fake-tool-ok");
  });

  it("make a turn's rows anew when it finishes or its text grows", () => {
    const model = new ConversationRows();
    const first = model.of([turnOf([person("p1", "go"), say("a1", "one")], { finished: false })]);
    const grown = model.of([turnOf([person("p1", "go"), say("a1", "one two")], { finished: false })]);
    const finished = model.of([turnOf([person("p1", "go"), say("a1", "one two")])]);
    assert.notEqual(grown[0], first[0]);
    assert.notEqual(finished[0], grown[0]);
  });

  it("hold one entry per turn, in order, named by the turn", () => {
    const turns = [turnOf([person("p1", "one"), say("a1", "x")]), turnOf([person("p2", "two"), say("a2", "y")])];
    assert.deepEqual(
      new ConversationRows().of(turns).map((turn) => turn.id),
      ["p1", "p2"],
    );
  });
});

describe("the lines drawn under a call for its result", () => {
  const picture = image(2048);
  const callOf = (item: ToolCallItem) => {
    const [only] = groupIn(rowsOfTurn(turnOf([person("p1", "go"), item], { finished: false })).rows).calls;
    assert.ok(only?.result !== undefined, "the call has a result row");
    return { content: only.content, result: only.result };
  };
  const resultOf = (outcome: ToolResult) => callOf(call("c1", "WebSearch", { query: "x" }, outcome)).result;
  const commandRow = (outcome: ToolResult, output: readonly string[]) => {
    const { content, result: row } = callOf({ ...command("c1", "ls", output), result: outcome });
    assert.ok(content.kind === "command", "the call is a command");
    return { content, result: row };
  };

  it("is a line saying there was no output for a result with neither text nor an image", () => {
    assert.deepEqual(callResultLines(resultOf(result(""))), ["(No output)"]);
  });

  it("is no line for a result that holds only an image, which is drawn under the call", () => {
    assert.deepEqual(callResultLines(resultOf(result("", { images: [picture] }))), []);
  });

  it("is the text's lines for a result with text, whether or not it holds an image", () => {
    assert.deepEqual(callResultLines(resultOf(result("a\nb"))), ["a", "b"]);
    assert.deepEqual(callResultLines(resultOf(result("a\nb", { images: [picture] }))), ["a", "b"]);
  });

  it("is a line saying there was no output for a command that printed nothing and returned no image", () => {
    const { content, result: outcome } = commandRow(result(""), []);
    assert.deepEqual(commandOutputLines(content, outcome, false), ["(No output)"]);
  });

  it("is no line for a command that printed nothing and returned only an image", () => {
    const { content, result: outcome } = commandRow(result("", { images: [picture] }), []);
    assert.deepEqual(commandOutputLines(content, outcome, false), []);
    assert.deepEqual(commandOutputLines(content, outcome, true), []);
  });

  it("is a command's first lines, and all of them once opened", () => {
    const lines = ["1", "2", "3", "4", "5", "6"];
    const { content, result: outcome } = commandRow(result(lines.join("\n"), { images: [picture] }), lines);
    assert.deepEqual(commandOutputLines(content, outcome, false), lines.slice(0, 4));
    assert.deepEqual(commandOutputLines(content, outcome, true), lines);
  });
});

describe("which rows are open", () => {
  it("is each row's own default until the person opens or closes it", () => {
    const disclosure = new Disclosure();
    assert.equal(disclosure.isOpen({ id: "w", defaultOpen: false }), false);
    assert.equal(disclosure.isOpen({ id: "g", defaultOpen: true }), true);
  });

  it("flips a row on each toggle", () => {
    const row = { id: "w", defaultOpen: false };
    const opened = new Disclosure().toggled(row);
    assert.equal(opened.isOpen(row), true);
    assert.equal(opened.toggled(row).isOpen(row), false);
    assert.equal(opened.isOpen(row), true, "a toggle changes the choices it was asked of");
  });

  it("stays as the person left it across a redraw that adds lines, by the row's id", () => {
    const model = new ConversationRows();
    const before = [turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")])];
    const fold = worked(model.of(before)[0] ?? { id: "", rows: [] });
    const disclosure = new Disclosure().toggled(fold);
    const after = [...before, turnOf([person("p2", "more"), say("a2", "sure")], { finished: false })];
    const [firstTurn] = model.of(after);
    const sameFold = worked(firstTurn ?? { id: "", rows: [] });
    assert.equal(disclosure.isOpen(sameFold), true);
  });

  it("keeps what the person chose for a tool group when its turn finishes and the group moves into the fold", () => {
    const model = new ConversationRows();
    const running = turnOf([person("p1", "go"), call("c1", "Bash")], { finished: false });
    const group = groupIn(rowsOfTurn(running).rows);
    const disclosure = new Disclosure().toggled(group);
    assert.equal(disclosure.isOpen(group), false);
    const finished = turnOf([person("p1", "go"), call("c1", "Bash"), say("a1", "ok")]);
    const [turnRows] = model.of([finished]);
    const moved = groupIn(worked(turnRows ?? { id: "", rows: [] }).rows);
    assert.equal(moved.id, group.id);
    assert.equal(disclosure.isOpen(moved), false);
  });
});

describe("a sub-agent the turn started", () => {
  const agentView = (over: Partial<Extract<ToolView, { kind: "agent" }>> = {}): ToolView => ({
    kind: "agent",
    agentType: "reviewer",
    task: "Review chat per pane",
    background: false,
    agentId: null,
    state: "running",
    toolUses: null,
    durationMs: null,
    summary: null,
    ...over,
  });
  const subAgent = (id: string, over: Partial<Extract<ToolView, { kind: "agent" }>> = {}): ToolCallItem =>
    call(id, "Agent", { description: "Review chat per pane" }, null, agentView(over));

  it("is a row of its own between the groups of the calls around it, with its call id, type, task and state", () => {
    const { rows } = rowsOfTurn(
      turnOf([person("p", "go"), call("c1", "Read"), subAgent("s1"), call("c2", "Grep")], { finished: false }),
    );
    assert.deepEqual(kinds(rows), ["person", "tool-group", "sub-agent", "tool-group"]);
    const row = rows[2];
    assert.deepEqual(row, {
      kind: "sub-agent",
      id: "s1",
      callId: "call-s1",
      agentType: "reviewer",
      task: "Review chat per pane",
      background: false,
      state: "running",
      toolUses: null,
      durationMs: null,
      summary: null,
    });
  });

  it("stays in sight after its turn ends, after the fold of the other work and before the last text", () => {
    const { rows } = rowsOfTurn(
      turnOf([
        person("p", "go"),
        call("c1", "Read"),
        subAgent("s1", { state: "done", toolUses: 2, durationMs: 42_000, summary: "No failure." }),
        say("t", "Done."),
      ]),
    );
    assert.deepEqual(kinds(rows), ["person", "worked", "sub-agent", "agent-text"]);
  });

  it("is drawn anew when the sub-agent ends though its call's result did not change", () => {
    const model = new ConversationRows();
    const [before] = model.of([turnOf([person("p", "go"), subAgent("s1", { background: true })], { finished: false })]);
    const [afterwards] = model.of([
      turnOf([person("p", "go"), subAgent("s1", { background: true, state: "done", toolUses: 1 })], {
        finished: false,
      }),
    ]);
    assert.notEqual(afterwards, before);
    assert.equal(afterwards?.rows[1]?.kind === "sub-agent" ? afterwards.rows[1].state : undefined, "done");
  });
});

describe("a request the agent made of the person", () => {
  const questions = (state: "waiting" | "answered" | "declined", answers: readonly (string | null)[]): ToolView => ({
    kind: "questions",
    state,
    questions: [
      { header: "Tests", question: "Which suites should run?", answer: answers[0] ?? null },
      { header: "Branch", question: "Where should I commit?", answer: answers[1] ?? null },
    ],
  });
  const ask = (id: string, view: ToolView, outcome: ToolResult | null): ToolCallItem =>
    call(id, "AskUserQuestion", { questions: [{ question: "Which suites should run?" }] }, outcome, view);
  const requestIn = (rows: readonly ChatRow[]): Extract<ChatRow, { kind: "request" }> => {
    const row = rows.find(
      (candidate): candidate is Extract<ChatRow, { kind: "request" }> => candidate.kind === "request",
    );
    assert.ok(row !== undefined, "there is a request row");
    return row;
  };

  it("names the questions in one line while they wait, and never shows the call's input", () => {
    const { rows } = rowsOfTurn(
      turnOf([person("p1", "ask"), ask("q1", questions("waiting", []), null)], { finished: false }),
    );
    assert.deepEqual(kinds(rows), ["person", "request"]);
    assert.deepEqual(requestIn(rows), {
      kind: "request",
      id: "q1",
      request: "questions",
      title: "Asking 2 questions",
      detail: "Tests · Branch",
      state: "waiting",
      answers: [],
    });
  });

  it("says one question in the singular", () => {
    const view: ToolView = {
      kind: "questions",
      state: "waiting",
      questions: [{ header: "Color", question: "Which color?", answer: null }],
    };
    assert.equal(
      requestIn(rowsOfTurn(turnOf([person("p1", "ask"), ask("q1", view, null)], { finished: false })).rows).title,
      "Asking 1 question",
    );
  });

  it("shows each question with its answers once answered, and stays in sight after the fold", () => {
    const answered = ask("q1", questions("answered", ["Unit, End-to-end", "Stay on main"]), result("answered"));
    const { rows } = rowsOfTurn(turnOf([person("p1", "ask"), call("r1", "Read"), answered, say("a1", "Thanks.")]));
    assert.deepEqual(kinds(rows), ["person", "worked", "request", "agent-text"]);
    assert.deepEqual(requestIn(rows), {
      kind: "request",
      id: "q1",
      request: "questions",
      title: "Asked 2 questions",
      detail: undefined,
      state: "answered",
      answers: [
        { label: "Tests", answer: "Unit, End-to-end" },
        { label: "Branch", answer: "Stay on main" },
      ],
    });
  });

  it("says Skipped for a question the person skipped", () => {
    const row = requestIn(
      rowsOfTurn(turnOf([person("p1", "ask"), ask("q1", questions("answered", ["Unit", null]), result("answered"))]))
        .rows,
    );
    assert.deepEqual(row.answers, [
      { label: "Tests", answer: "Unit" },
      { label: "Branch", answer: "Skipped" },
    ]);
  });

  it("names a question by its text when it has no header", () => {
    const view: ToolView = {
      kind: "questions",
      state: "answered",
      questions: [{ header: "", question: "Which color?", answer: "teal" }],
    };
    assert.deepEqual(requestIn(rowsOfTurn(turnOf([person("p1", "ask"), ask("q1", view, result("ok"))])).rows).answers, [
      { label: "Which color?", answer: "teal" },
    ]);
  });

  it("says the questions were declined when the person dismissed them", () => {
    const row = requestIn(
      rowsOfTurn(
        turnOf([person("p1", "ask"), ask("q1", questions("declined", []), result("declined", { isError: true }))]),
      ).rows,
    );
    assert.deepEqual(
      { title: row.title, detail: row.detail, state: row.state, answers: row.answers },
      { title: "Asked 2 questions", detail: "Declined", state: "declined", answers: [] },
    );
  });

  it("shows a plan by its title, waiting, approved or rejected", () => {
    const plan = (state: "waiting" | "approved" | "rejected"): Extract<ChatRow, { kind: "request" }> =>
      requestIn(
        rowsOfTurn(
          turnOf(
            [
              person("p1", "plan"),
              call("x1", "ExitPlanMode", { plan: "## Rename the parser" }, state === "waiting" ? null : result("ok"), {
                kind: "plan",
                title: "Rename the parser",
                state,
              }),
            ],
            { finished: state === "waiting" ? false : true },
          ),
        ).rows,
      );
    assert.deepEqual(
      [plan("waiting").title, plan("approved").title, plan("rejected").title],
      ["Plan waiting for approval", "Plan approved", "Plan rejected"],
    );
    assert.deepEqual(
      { request: plan("approved").request, detail: plan("approved").detail, state: plan("rejected").state },
      { request: "plan", detail: "Rename the parser", state: "rejected" },
    );
  });

  it("shows a denied call as the tool and its command, not as a failed tool", () => {
    const denied = call("b1", "Bash", { command: "rm -rf /work/build-probe" }, result("denied", { isError: true }), {
      kind: "denied",
      tool: "Bash",
      subject: "rm -rf /work/build-probe",
    });
    const { rows } = rowsOfTurn(turnOf([person("p1", "remove"), denied, say("a1", "Stopped.")]));
    assert.deepEqual(kinds(rows), ["person", "request", "agent-text"]);
    assert.deepEqual(requestIn(rows), {
      kind: "request",
      id: "b1",
      request: "permission",
      title: "Denied",
      detail: "Bash · rm -rf /work/build-probe",
      state: "denied",
      answers: [],
    });
  });

  it("names a denied call by its tool alone when it has no command or file", () => {
    const denied = call("w1", "WebFetch", {}, result("denied", { isError: true }), {
      kind: "denied",
      tool: "WebFetch",
      subject: "",
    });
    assert.equal(requestIn(rowsOfTurn(turnOf([person("p1", "fetch"), denied])).rows).detail, "WebFetch");
  });

  it("is drawn anew when the questions are answered", () => {
    const rows = new ConversationRows();
    const waiting = rows.of([
      turnOf([person("p1", "ask"), ask("q1", questions("waiting", []), null)], { finished: false }),
    ]);
    const answered = rows.of([
      turnOf([person("p1", "ask"), ask("q1", questions("answered", ["Unit", "Stay on main"]), result("answered"))], {
        finished: false,
      }),
    ]);
    assert.notEqual(answered[0], waiting[0]);
    assert.equal(requestIn(answered[0]?.rows ?? []).state, "answered");
  });
});

describe("a web search and a page read", () => {
  type Fields = Extract<CallContent, { kind: "fields" }>;
  type Found = { title: string; url: string };
  const contentOfCall = (name: string, input: Record<string, unknown>, view: ToolView): Fields => {
    const one = call("w1", name, input, result("raw"), view);
    const content = groupIn(rowsOfTurn(turnOf([person("p1", "go"), one], { finished: false })).rows).calls[0]?.content;
    assert.equal(content?.kind, "fields");
    return content as Fields;
  };
  const search = (links: readonly Found[] | null, durationMs: number | null = null): Fields =>
    contentOfCall("WebSearch", { query: "gpui" }, { kind: "web-search", query: "gpui", links, durationMs });
  const page = (
    url: string,
    over: { status?: number | null; bytes?: number | null; durationMs?: number | null } = {},
  ): Fields =>
    contentOfCall(
      "WebFetch",
      { url, prompt: "read it" },
      { kind: "web-page", url, status: null, bytes: null, durationMs: null, ...over },
    );
  const found = (count: number): Found[] =>
    Array.from({ length: count }, (_, at) => ({ title: `Page ${at}`, url: `https://a.com/${at}` }));
  const linkOf = (title: string, url: string) => search([{ title, url }]).links?.[0];

  it("says at the right how many links a search found and how long it took", () => {
    assert.deepEqual(
      [search(found(9), 6100), search(found(1), 4000), search([], 3000), search(found(9))].map(
        (content) => content.detail,
      ),
      ["9 links · 6.1s", "1 link · 4s", "0 links · 3s", "9 links"],
    );
    for (const content of [search(null), search(null, 3000)]) assert.ok(!("detail" in content), content.detail);
  });

  it("says at the right the status, the size and the time of a page read, each only when known", () => {
    const url = "https://a.com";
    assert.equal(page(url, { status: 200, bytes: 86016, durationMs: 2100 }).detail, "200 · 84 KB · 2.1s");
    assert.equal(page(url, { status: 404, bytes: 0, durationMs: 500 }).detail, "404 · 0.5s");
    assert.equal(page(url, { status: 200 }).detail, "200");
    assert.equal(page(url, { bytes: 12 }).detail, "12 B");
    assert.ok(!("detail" in page(url)));
    assert.ok(!("detail" in page(url, { bytes: 0 })));
  });

  it("writes a time under 10 seconds with a decimal, then whole seconds, then minutes", () => {
    const times: [number, string][] = [
      [0, "0.1s"],
      [49, "0.1s"],
      [6000, "6s"],
      [6040, "6s"],
      [9900, "9.9s"],
      [9960, "10s"],
      [10_400, "10s"],
      [31_600, "32s"],
      [59_400, "59s"],
      [59_700, "1 min"],
      [60_000, "1 min"],
      [61_900, "1 min 1 s"],
    ];
    assert.deepEqual(
      times.map(([durationMs]) => page("https://a.com", { durationMs }).detail),
      times.map(([, written]) => written),
    );
  });

  it("gives a link's title on one line, cut at 200 characters, and its address when it is blank", () => {
    const url = "https://a.com/x";
    assert.equal(linkOf("  A\n\n  title\t of \r\n words ", url)?.title, "A title of words");
    assert.equal(linkOf("t".repeat(200), url)?.title, "t".repeat(200));
    assert.equal(linkOf("t".repeat(201), url)?.title, `${"t".repeat(200)}…`);
    assert.equal(linkOf(" \n ", url)?.title, url);
    assert.equal(linkOf("", "file:///etc/hosts")?.title, "file:///etc/hosts");
  });

  it("names a link's site by its host, without www and port, and shows the end of a long one", () => {
    const site = (url: string) => linkOf("t", url)?.site;
    assert.equal(site("https://www.github.com:8443/a/b"), "github.com");
    assert.equal(site("https://my_docs.a.com/"), "my_docs.a.com");
    assert.equal(site("https://www.com/"), "www.com");
    assert.equal(site("https://www./x"), "www.");
    assert.equal(site("https://gist.github.com?x=1"), "gist.github.com");
    const thirty = `${"a".repeat(18)}.example.com`;
    assert.equal(thirty.length, 30);
    assert.equal(site(`https://${thirty}/`), thirty);
    assert.equal(site(`https://b${thirty}/`), `…${thirty.slice(1)}`);
    assert.equal(site(`https://github.com.${"a".repeat(30)}.evil.com/`), `…${"a".repeat(20)}.evil.com`);
  });

  it("opens only an http or https address with a host, and still shows the title of another", () => {
    const opens = [
      "https://a.com",
      "HTTP://A.com/x",
      "https://a.com:8080/?q=1#f",
      "https://sub.a-b.co.uk/ç",
      "https://a.com/@user",
      `https://a.com/${"x".repeat(3986)}`,
    ];
    for (const url of opens) {
      const link = linkOf("Title", url);
      assert.equal(link?.url, url);
      assert.ok((link?.site ?? "") !== "", url);
    }
    const refused = [
      "javascript:alert(1)",
      "file:///etc/hosts",
      "ftp://a.com",
      "https://",
      "https:///x",
      "//a.com",
      "a.com",
      " https://a.com",
      "https://github.com@evil.com",
      "https://evil.com\\@github.com",
      "https://a.com/a b",
      "https://a.com/a\nb",
      "https://a.com/\n",
      "https://a.com/a\u0001b",
      "https://a.com/a\u007fb",
      "https://a.com:99999/",
      `https://a.com/${"x".repeat(3987)}`,
    ];
    for (const url of refused)
      assert.deepEqual(linkOf("Title", url), { title: "Title", site: undefined, url: undefined }, JSON.stringify(url));
  });

  it("opens a search to its links in place of the result's text, only when it found any", () => {
    const content = search(found(2));
    assert.equal(content.main, "gpui");
    assert.deepEqual(content.fields, []);
    assert.deepEqual(content.links, [
      { title: "Page 0", site: "a.com", url: "https://a.com/0" },
      { title: "Page 1", site: "a.com", url: "https://a.com/1" },
    ]);
    assert.equal(content.hidesResult, true);
    for (const none of [search(null), search([])])
      assert.deepEqual([none.links, none.hidesResult], [undefined, undefined]);
  });

  it("names a page by its address without the scheme, with a link that opens it", () => {
    const content = page("https://www.a.com/x");
    assert.equal(content.main, "www.a.com/x");
    assert.deepEqual(content.fields, [{ name: "prompt", value: "read it" }]);
    assert.deepEqual(content.links, [{ title: "Open the page", site: "a.com", url: "https://www.a.com/x" }]);
    assert.equal(content.hidesResult, undefined);
    assert.equal(page("HTTP://a.com").main, "a.com");
    assert.equal(page("ftp://a.com").main, "ftp://a.com");
    assert.equal("links" in page("ftp://a.com"), false);
  });

  it("leaves the row of any other call as it was", () => {
    assert.deepStrictEqual(contentOfCall("WebSearch", { query: "https://a.com" }, { kind: "other" }), {
      kind: "fields",
      main: "https://a.com",
      fields: [],
    });
  });
});

describe("how the tool calls show, as chosen in Settings > Look", () => {
  const work = (over: Partial<Turn> = {}): Turn =>
    turnOf([person("p1", "go"), call("c1", "Read"), command("c2", "ls", ["a"]), say("a1", "done")], over);
  const rowsAs = (turn: Turn, shown: "automatic" | "open" | "closed"): TurnRows => {
    const [only] = new ConversationRows().of([turn], shown);
    assert.ok(only !== undefined);
    return only;
  };

  it("keeps a working turn's groups open and folds a finished turn's work, when automatic", () => {
    assert.equal(groupIn(rowsAs(work({ finished: false }), "automatic").rows).defaultOpen, true);
    assert.deepEqual(kinds(rowsAs(work(), "automatic").rows), ["person", "worked", "agent-text"]);
  });

  it("keeps a finished turn's groups open and in sight, when open", () => {
    const rows = rowsAs(work(), "open").rows;
    assert.deepEqual(kinds(rows), ["person", "tool-group", "agent-text"]);
    assert.equal(groupIn(rows).defaultOpen, true);
  });

  it("shows every group as one closed line, even while the agent works, when closed", () => {
    assert.equal(groupIn(rowsAs(work({ finished: false }), "closed").rows).defaultOpen, false);
    assert.equal(groupIn(worked(rowsAs(work(), "closed")).rows).defaultOpen, false);
  });

  it("draws the rows again when the choice changes, for the same turns", () => {
    const model = new ConversationRows();
    const turns = [work()];
    const automatic = model.of(turns);
    assert.equal(model.of(turns, "automatic"), automatic);
    const open = model.of(turns, "open");
    assert.notEqual(open, automatic);
    assert.deepEqual(kinds(open[0]?.rows ?? []), ["person", "tool-group", "agent-text"]);
  });
});

/** The group of these calls of a turn at work. */
const groupOf = (...calls: ToolCallItem[]): ToolGroupRow =>
  groupIn(rowsOfTurn(turnOf([person("p1", "go"), ...calls], { finished: false })).rows);
/** The row of one call with this view. */
const rowOfView = (
  name: string,
  input: Record<string, unknown>,
  view: ToolView,
  outcome: ToolResult | null = result("ok"),
) => {
  const [row] = groupOf(call("c1", name, input, outcome, view)).calls;
  assert.ok(row !== undefined, "there is a call");
  return row;
};
const fieldsContentOf = (content: CallContent): Extract<CallContent, { kind: "fields" }> => {
  assert.equal(content.kind, "fields");
  return content as Extract<CallContent, { kind: "fields" }>;
};

describe("a program a call ran", () => {
  const program = (code: string, about: string | null = null) =>
    rowOfView("mcp__codemode__codemode", { code }, { kind: "program", language: "JavaScript", code, about });
  const content = (code: string, about: string | null = null) => fieldsContentOf(program(code, about).content);

  it("is named by its tool, counts its lines and holds its first three, how many follow and the rest", () => {
    assert.deepEqual(program("a\nb\nc\nd\ne"), {
      id: "c1",
      name: "codemode",
      content: {
        kind: "fields",
        did: "program",
        main: "5 lines of JavaScript",
        fields: [],
        code: { head: ["a", "b", "c"], more: 2, rest: ["d", "e"], whole: "a\nb\nc\nd\ne" },
      },
      result: { text: "ok", whole: "ok", copies: true, failed: false, images: [] },
    });
    assert.equal(content("a").main, "1 line of JavaScript");
    assert.deepEqual(content("a").code, { head: ["a"], more: 0, rest: [], whole: "a" });
  });

  it("leaves nothing to count at three lines and one at four", () => {
    assert.deepEqual([content("a\nb\nc").code?.more, content("a\nb\nc").code?.rest], [0, []]);
    assert.deepEqual([content("a\nb\nc\nd").code?.more, content("a\nb\nc\nd").code?.rest], [1, ["d"]]);
  });

  it("says its description on one line in place of the count", () => {
    assert.equal(content("a", "Read the\n  files").main, "Read the files");
  });

  it("drops the blank lines around the code and keeps one between and the indentation", () => {
    const { main, code } = content("\n  \nif (a) {\n\n  b();\n}\r\n\n  \n");
    assert.equal(main, "4 lines of JavaScript");
    assert.deepEqual([code?.head, code?.more, code?.rest], [["if (a) {", "", "  b();"], 1, ["}"]]);
  });

  it("cuts the rest where a result's text is cut, saying how much was left out", () => {
    const { code } = content(`a\nb\nc\n${"x".repeat(4100)}`);
    assert.deepEqual(code?.rest, [`${"x".repeat(4000)}… 100 more characters`]);
    assert.equal(code?.more, 1);
  });

  it("cuts each of its first lines at the same limit", () => {
    assert.deepEqual(content(`${"x".repeat(4000)}\n${"y".repeat(4100)}`).code?.head, [
      "x".repeat(4000),
      `${"y".repeat(4000)}… 100 more characters`,
    ]);
  });
});

describe("a message sent to another agent", () => {
  type Message = Extract<ToolView, { kind: "message" }>;
  const message = (over: Partial<Message> = {}, outcome: ToolResult | null = result("ok"), input = {}) =>
    rowOfView(
      "SendMessage",
      input,
      {
        kind: "message",
        to: "coder",
        about: "Fix the nits",
        text: "Please\nfix",
        sent: true,
        answer: "Queued",
        ...over,
      },
      outcome,
    );
  const content = (over: Partial<Message> = {}, input = {}) =>
    fieldsContentOf(message(over, result("ok"), input).content);

  it("says who it went to and about what, holds them whole and answers with the record's words", () => {
    assert.deepEqual(message(), {
      id: "c1",
      name: "SendMessage",
      content: {
        kind: "fields",
        did: "message",
        main: "→ coder · Fix the nits",
        fields: [
          { name: "to", value: "coder" },
          { name: "message", value: "Please\nfix" },
        ],
        detail: "sent",
      },
      result: { text: "Queued", whole: "Queued", copies: true, failed: false, images: [] },
    });
  });

  it("says the message's first line that holds something when it has no summary", () => {
    assert.equal(content({ about: null, text: "\n   \n  First words  \nmore" }).main, "→ coder · First words");
    assert.equal(content({ about: null, text: null }).main, "→ coder");
    assert.deepEqual(content({ about: null, text: null }).fields, [{ name: "to", value: "coder" }]);
    assert.equal(content({ about: null, text: " \n " }).main, "→ coder");
  });

  it("shortens a sub-agent's id on its line only", () => {
    const id = "a767b8c0123456789";
    const sent = content({ to: id });
    assert.equal(sent.main, "→ a767b8c · Fix the nits");
    assert.deepEqual(sent.fields[0], { name: "to", value: id });
    for (const to of ["agent-1234567890abcdef", "a767b8c012345678", "a767b8c01234567890", "a767b8c012345678g"])
      assert.equal(content({ to }).main, `→ ${to} · Fix the nits`);
  });

  it("cuts the message where a main value is cut", () => {
    const [, field] = content({ text: "x".repeat(2100) }).fields;
    assert.deepEqual(field, { name: "message", value: `${"x".repeat(2000)}… 100 more characters` });
  });

  it("says a message the reader helper cut was left out", () => {
    const sent = content({ text: null }, { message: leftOut(2048) });
    assert.deepEqual(sent.fields[1], { name: "message", value: "[2 KB left out]" });
  });

  it("holds what a message that is no text says, as the fields of any other call", () => {
    const sent = content({ about: null, text: null }, { message: { type: "shutdown_request", reason: "done" } });
    assert.equal(sent.main, "→ coder");
    assert.deepEqual(sent.fields.slice(1), [
      { name: "message.type", value: "shutdown_request" },
      { name: "message.reason", value: "done" },
    ]);
  });

  it("is a failed row, and fails its group, when it was not sent", () => {
    const row = message({ sent: false, answer: "No such agent" });
    assert.equal(fieldsContentOf(row.content).detail, "not sent");
    assert.deepEqual(row.result, {
      text: "No such agent",
      whole: "No such agent",
      copies: true,
      failed: true,
      images: [],
    });
    const view: ToolView = { kind: "message", to: "coder", about: null, text: null, sent: false, answer: "no" };
    assert.equal(groupOf(call("c1", "SendMessage", {}, result("{}"), view)).failed, true);
  });

  it("shows its result as it is and no detail with no record, and nothing while it runs", () => {
    const row = message({ sent: null, answer: null });
    assert.ok(!("detail" in row.content));
    assert.deepEqual(row.result, { text: "ok", whole: "ok", copies: true, failed: false, images: [] });
    assert.equal(message({ sent: null, answer: null }, null).result, undefined);
  });
});

describe("a search for tools to load", () => {
  const load = (query: string, names: readonly string[] | null, told = "") =>
    fieldsContentOf(rowOfView("ToolSearch", { query }, { kind: "loaded-tools", query, names }, result(told)).content);

  it("names the tools it asked for by name, holds those it loaded in full and counts them", () => {
    assert.deepEqual(load("select:WebSearch, mcp__a__b", ["WebSearch", "mcp__a__b"]), {
      kind: "fields",
      main: "WebSearch, b",
      fields: [{ name: "loaded", value: "WebSearch, mcp__a__b" }],
      detail: "2 loaded",
      hidesResult: true,
    });
  });

  it("keeps words as they were asked", () => {
    assert.equal(load("notebook jupyter", null).main, "notebook jupyter");
  });

  it("says how many it loaded only when that is known", () => {
    assert.equal(load("q", ["A"]).detail, "1 loaded");
    assert.equal(load("q", []).detail, "none loaded");
    assert.deepEqual(load("q", []).fields, []);
    assert.ok(!("detail" in load("q", null)));
    assert.deepEqual(load("q", null).fields, []);
  });

  it("opens to its result's text when it has one, and never to an empty one", () => {
    assert.equal(load("select:Nope", null, "No matching deferred tools found").hidesResult, undefined);
    assert.equal(load("q", null, " \n").hidesResult, true);
  });
});

describe("a tool of an MCP server", () => {
  const view = (server: string, tool: string): ToolView => ({ kind: "mcp", server, tool });
  const explore = (input: Record<string, unknown>) =>
    rowOfView("mcp__codegraph__codegraph_explore", input, view("codegraph", "codegraph_explore"));

  it("is named by its server, with its tool before the main field on its line", () => {
    const row = explore({ query: "rows", limit: 5 });
    assert.equal(row.name, "codegraph");
    assert.deepEqual(row.content, {
      kind: "fields",
      main: "codegraph_explore · rows",
      fields: [{ name: "limit", value: "5" }],
    });
    assert.deepEqual(explore({}).content, { kind: "fields", main: "codegraph_explore", fields: [] });
  });

  it("names a plugin's server by the plugin, once", () => {
    for (const [server, name] of [
      ["plugin_agent-memory_agent-memory", "agent-memory"],
      ["plugin_agent_memory_agent_memory", "agent_memory"],
      ["plugin_a_b", "a_b"],
      ["plugin_", "plugin_"],
      ["claude-in-chrome", "claude-in-chrome"],
      ["a_a", "a_a"],
    ] as const)
      assert.equal(rowOfView(`mcp__${server}__t`, {}, view(server, "t")).name, name, server);
  });

  it("keeps a main value past its limit among the fields too", () => {
    const held = `${"q".repeat(2000)}… 100 more characters`;
    assert.deepEqual(explore({ query: "q".repeat(2100) }).content, {
      kind: "fields",
      main: `codegraph_explore · ${held}`,
      fields: [{ name: "query", value: held }],
    });
  });

  it("counts two tools of one server as one name in the group's title", () => {
    const server = "plugin_agent-memory_agent-memory";
    const calls = ["memory_read", "memory_write"].map((tool, at) =>
      call(`c${at}`, `mcp__${server}__${tool}`, {}, result("ok"), view(server, tool)),
    );
    assert.equal(groupOf(...calls).names, "agent-memory ×2");
  });
});

describe("what was said of a command", () => {
  const rowOfCommand = (about?: string) =>
    rowOfView(
      "Bash",
      { command: "make" },
      {
        kind: "command",
        command: { kind: "text", text: "make" },
        output: [],
        exitCode: 0,
        ...(about === undefined ? {} : { about }),
      },
    );
  const plain = { kind: "command", command: "make", head: [], more: 0, rest: "", status: "exit 0" };

  it("is on its row, on one line", () => {
    assert.deepEqual(rowOfCommand("  Build\n  the app ").content, { ...plain, about: "Build the app" });
  });

  it("is no member of the row when there is none or it is blank", () => {
    for (const about of [undefined, "", " \n "]) assert.deepEqual(rowOfCommand(about).content, plain, String(about));
  });

  it("is cut where a main value is", () => {
    const content = rowOfCommand("q".repeat(2100)).content;
    assert.equal(content.kind === "command" && content.about, `${"q".repeat(2000)}… 100 more characters`);
  });
});

describe("what a call did, for its icon", () => {
  const didOf = (view: ToolView, input: Record<string, unknown> = {}): unknown => {
    const { content } = rowOfView("tool", input, view);
    return "did" in content ? content.did : "none";
  };
  const none = { status: null, bytes: null, durationMs: null };

  it("is named by a read and a search, by a file's place or not", () => {
    for (const path of ["a.ts", "/work/src/a.ts"])
      assert.equal(didOf({ kind: "read", path, detail: null }), "read", path);
    assert.equal(didOf({ kind: "search", pattern: "a+", detail: null }), "search");
  });

  it("is named by a web search, a page read, a program and a message, answered or not", () => {
    const views: [string, ToolView][] = [
      ["web-search", { kind: "web-search", query: "gpui", links: null, durationMs: null }],
      ["web-search", { kind: "web-search", query: "gpui", links: [], durationMs: 10 }],
      ["web-page", { kind: "web-page", url: "https://a.com", ...none }],
      ["program", { kind: "program", language: "JavaScript", code: "exit();", about: null }],
      ["message", { kind: "message", to: "coder", about: null, text: "x", sent: null, answer: null }],
    ];
    for (const [did, view] of views) assert.equal(didOf(view), did);
  });

  it("is not named by a tool with no view, a tool of an MCP server or a search for tools", () => {
    assert.equal(didOf({ kind: "other" }, { query: "q" }), "none");
    assert.equal(didOf({ kind: "mcp", server: "codegraph", tool: "explore" }, { query: "q" }), "none");
    assert.equal(didOf({ kind: "loaded-tools", query: "q", names: null }), "none");
  });
});

describe("what a conversation costs before it is drawn", () => {
  /** A finished turn with a web search and a change to a file, and how often the links and the lines were read. */
  function counted() {
    const reads = { links: 0, lines: 0 };
    const search: ToolView = {
      kind: "web-search",
      query: "gpui",
      get links() {
        reads.links += 1;
        return [{ title: "GPUI", url: "https://gpui.rs" }];
      },
      durationMs: null,
    };
    const hunk = {
      oldStart: 1,
      newStart: 1,
      lines: ["a", "b"].map((value) => ({
        op: "add" as const,
        get text() {
          reads.lines += 1;
          return { kind: "text" as const, text: value };
        },
      })),
    };
    const change: EditView = { ...notesEdit, hunks: [hunk] };
    const items = [
      person("p1", "Go"),
      call("c1", "WebSearch", { query: "gpui" }, result("ok"), search),
      call("c2", "Edit", {}, result("ok"), change),
      say("a1", "Done"),
    ];
    const turn: Turn = { id: "t1", items, startedAt: 0, endedAt: 1000, finished: true };
    return { reads, turn };
  }

  it("leaves what a call shows and the lines of a change unread until its row is drawn, then reads each once", () => {
    const { reads, turn } = counted();
    const [only] = new ConversationRows().of([turn]);
    assert.deepEqual(reads, { links: 0, lines: 0 });

    const [, worked, edit] = only?.rows ?? [];
    assert.ok(worked?.kind === "worked" && edit?.kind === "edit");
    const [group] = worked.rows;
    assert.ok(group?.kind === "tool-group");
    const [search] = group.calls;
    assert.equal(search?.content, search?.content);
    assert.ok(search?.content.kind === "fields");
    assert.equal(search.content.links?.length, 1);
    const once = { ...reads };
    assert.ok(once.links > 0);
    assert.equal(search.content.links.length, 1);
    assert.equal(edit.head, edit.head);
    assert.equal(edit.hunks[0]?.length, 2);
    assert.deepEqual(reads, { links: once.links, lines: 2 });
  });
});
