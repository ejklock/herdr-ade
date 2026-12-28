import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { programLines } from "#chat-view/program-syntax.ts";

/** Each line as its runs, a colored one written "name:text". */
const written = (...lines: string[]): string[][] =>
  programLines(lines).map((runs) => runs.map(({ text, color }) => (color === undefined ? text : `${color}:${text}`)));

describe("the lines of a program in runs by syntax", () => {
  it("name its keywords, strings, comments, numbers, literals and the functions it calls", () => {
    assert.deepEqual(written("const a = 'x'; // why", "for (const f of files) read(f, 12, true);"), [
      ["keyword:const", " a = ", "string:'x'", "; ", "comment:// why"],
      [
        "keyword:for",
        " (",
        "keyword:const",
        " f ",
        "keyword:of",
        " files) ",
        "function:read",
        "(f, ",
        "number:12",
        ", ",
        "boolean:true",
        ");",
      ],
    ]);
  });

  it("keep a template and a comment over several lines in one color", () => {
    assert.deepEqual(written("a = `x", "const", "y`;", "/* if", "*/ if"), [
      ["a = ", "string:`x"],
      ["string:const"],
      ["string:y`", ";"],
      ["comment:/* if"],
      ["comment:*/", " ", "keyword:if"],
    ]);
  });

  it("read no string in the quotes of a pattern, nor a pattern in a division", () => {
    assert.deepEqual(written("s.replace(/['\"/]\\//g, b) / 2 / c"), [
      ["s.", "function:replace", "(", "string:/['\"/]\\//g", ", b) / ", "number:2", " / c"],
    ]);
  });

  it("read a pattern after an arrow and a return, so its quotes open no string", () => {
    assert.deepEqual(written("x => /it's/.test(x);", "return /`/;", "const"), [
      ["x => ", "string:/it's/", ".", "function:test", "(x);"],
      ["keyword:return", " ", "string:/`/", ";"],
      ["keyword:const"],
    ]);
  });

  it("read a slash that closes no pattern in 100 characters as plain text", () => {
    const pattern = (length: number): string[][] => written(`a = /${"b".repeat(length)}/;`);
    assert.deepEqual(pattern(98), [["a = ", `string:/${"b".repeat(98)}/`, ";"]]);
    assert.deepEqual(pattern(99), [[`a = /${"b".repeat(99)}/;`]]);
    assert.deepEqual(written("a = /b", "/;", "a = /[/]/"), [["a = /b"], ["/;"], ["a = ", "string:/[/]/"]]);
  });

  it("read no keyword in the name of a member or in part of a word", () => {
    assert.deepEqual(written("a.of = newest.$if + x1"), [["a.of = newest.$if + x1"]]);
  });

  it("end an open string at its line and an open template at the end", () => {
    assert.deepEqual(written("a = 'x", "if", "`y"), [["a = ", "string:'x"], ["keyword:if"], ["string:`y"]]);
  });

  it("join back into the program, whatever it holds", () => {
    const lines = ["", "  é = `${`a`}`", "\t/", "'\\", "//", "a\\'b\"", "1e5n 0xff", "/*"];
    assert.deepEqual(
      programLines(lines).map((runs) => runs.map(({ text }) => text).join("")),
      lines,
    );
  });

  it("leave what follows the first 2000 characters of a long line plain", () => {
    const [runs = []] = programLines(["if(a);".repeat(700), "if"]);
    assert.equal(runs.map(({ text }) => text).join(""), "if(a);".repeat(700));
    assert.ok((runs.at(-1)?.text.length ?? 0) >= 2200);
    assert.equal(runs.at(-1)?.color, undefined);
    assert.deepEqual(programLines(["x".repeat(2000), "if"])[1], [{ text: "if", color: undefined }]);
  });

  it("leave the lines past the first 2000 characters plain", () => {
    const line = `if (${"x".repeat(994)})`;
    const colored = programLines([line, line, line]).map((runs) => runs.some(({ color }) => color !== undefined));
    assert.deepEqual(colored, [true, true, false]);
  });
});
