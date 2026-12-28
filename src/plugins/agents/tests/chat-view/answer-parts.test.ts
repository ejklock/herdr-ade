import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { answerParts, type MarkdownPart } from "#chat-view/answer-parts.ts";

// The chat draws each block of code of an answer with a button that copies it, so the answer is cut around its fences. The
// cut has to agree with the Markdown the text between them is drawn as: a fence missed or closed early draws text as code
// and code as text, and copies the wrong lines.

const md = (...lines: string[]): string => lines.join("\n");

/** The parts, each block of code as "language:code" and the text as it is. */
const said = (markdown: string): string[] =>
  answerParts(markdown).map((part: MarkdownPart) =>
    part.kind === "markdown" ? part.text : `${part.kind === "shell" ? "shell" : part.language}:${part.code}`,
  );

describe("the parts of an answer", () => {
  it("cut the text around a shell fence", () => {
    assert.deepEqual(answerParts("Run:\n\n```sh\nnpm ci && npm test\n```\n\nThen look."), [
      { kind: "markdown", text: "Run:\n" },
      { kind: "shell", code: "npm ci && npm test", console: false },
      { kind: "markdown", text: "\nThen look." },
    ]);
  });

  it("take bash, shell, zsh and console fences, and ~~~ fences, by the info string's first word", () => {
    const kinds = ["```bash\na\n```", "```shell title\na\n```", "~~~zsh\na\n~~~", "```Console\n$ a\n```"].map(
      (markdown) => answerParts(markdown).map(({ kind }) => kind),
    );
    assert.deepEqual(kinds, [["shell"], ["shell"], ["shell"], ["shell"]]);
  });

  it("cut a fence of another language out too, naming it apart, with a shell fence inside it", () => {
    const code = "```sh\nls\n```";
    assert.deepEqual(answerParts(md("One:", "", "````Md title", code, "````", "Two")), [
      { kind: "markdown", text: "One:\n" },
      { kind: "code", text: md("````", code, "````"), language: "Md", code },
      { kind: "markdown", text: "Two" },
    ]);
  });

  it("cut out a fence that names no language, and one still being written", () => {
    assert.deepEqual(answerParts("~~~\na\n\n  b\n~~~"), [
      { kind: "code", text: "~~~\na\n\n  b\n~~~", language: "", code: "a\n\n  b" },
    ]);
    assert.deepEqual(answerParts("```ts\nconst a"), [
      { kind: "code", text: "```\nconst a", language: "ts", code: "const a" },
    ]);
    assert.deepEqual(said("```ts\na\n"), ["ts:a"]);
  });

  it("read a sh fence whose lines start with a $ prompt as a console fence", () => {
    assert.deepEqual(answerParts("```sh\n$ echo ok\nok\n```"), [
      { kind: "shell", code: "$ echo ok\nok", console: true },
    ]);
  });

  it("run an unclosed shell fence to the end", () => {
    assert.deepEqual(answerParts("```sh\nls\npwd"), [{ kind: "shell", code: "ls\npwd", console: false }]);
  });

  it("keep a fence written four blanks in inside the block that holds it", () => {
    const code = md("def f():", '    """', "    ```", "    f()", "    ```", '    """', "    return 1");
    assert.deepEqual(said(md("```python", code, "```", "Done.")), [`python:${code}`, "Done."]);
    const tabbed = md("a: |", "\t```", "\tb");
    assert.deepEqual(said(md("```yaml", tabbed, "   ```", "Done.")), [`yaml:${tabbed}`, "Done."]);
  });

  it("take no fence from a line written four blanks in, nor from one that holds its marks in its text", () => {
    for (const text of ["    ```js\n    a", "```a``` is code\nb", "\t~~~\nb"])
      assert.deepEqual(said(text), [text], JSON.stringify(text));
  });

  it("take a ~~~ fence whose info string holds a backtick", () => {
    assert.deepEqual(said("~~~js `x`\na\n~~~\nb"), ["js:a", "b"]);
  });

  it("take a fence written up to three blanks in, without those blanks", () => {
    assert.deepEqual(answerParts("  ```js\n  a\n    b\n c\n ```\nd"), [
      { kind: "code", text: "```\na\n  b\nc\n```", language: "js", code: "a\n  b\nc" },
      { kind: "markdown", text: "d" },
    ]);
  });

  it("leave the fence of a list's item in its list, and cut out the one after it", () => {
    for (const list of [
      "1. Run\n   ```sh\n   ls\n   ```",
      "- ```js\n  a\n  ```",
      "1. ```bash\n   ls\n   ```\n2. b",
      "- a\n  - b\n\n    ```js\n    c\n\n    d\n    ```",
      "10)\n    ```js\n    a\n    ```",
      "-\t~~~\n\ta\n\t~~~",
      "- - ```js\n    a\n    ```",
    ])
      assert.deepEqual(said(md(list, "```ts", "b", "```")), [list, "ts:b"], JSON.stringify(list));
  });

  it("end the fence of a list's item with the item", () => {
    assert.deepEqual(said(md("- ```js", "  a", "", "Text", "```ts", "b", "```")), [
      md("- ```js", "  a", "", "Text"),
      "ts:b",
    ]);
  });

  it("cut out a fence that follows a list at the left edge or short of its text", () => {
    assert.deepEqual(said(md("- a", "```js", "b", "```", "- c")), ["- a", "js:b", "- c"]);
    assert.deepEqual(said(md("10. a", " ```js", " b", " ```")), ["10. a", "js:b"]);
  });

  it("leave the fence of a quote in its quote, and cut out the one after it", () => {
    const quote = "> ```js\n> a";
    assert.deepEqual(said(md(quote, "```ts", "b", "```")), [quote, "ts:b"]);
  });

  it("hold no carriage return of a text written with them", () => {
    assert.deepEqual(said("Run:\r\n```js\r\na\r\n\r\nb\r\n```\r\nDone."), ["Run:", "js:a\n\nb", "Done."]);
  });

  it("give each text the addresses its links name in another", () => {
    const first = "[docs]: https://a.b/c_(d) 'The docs'";
    const last = "[1]: <https://e.f>";
    assert.deepEqual(said(md("See [docs][1].", "", first, "```js", "a", "```", "And [docs].", "", last)), [
      md("See [docs][1].", "", first, "", last),
      "js:a",
      md("And [docs].", "", last, "", first),
    ]);
  });

  it("give no text what only looks like an address, and one without a fence nothing", () => {
    const text = md("[^1]: note", "[a]: two words", "[ ]: x");
    assert.deepEqual(said(md(text, "```js", "[c]: d", "```", "b")), [text, "js:[c]: d", "b"]);
    assert.deepEqual(said("[a]\n\n[a]: b"), ["[a]\n\n[a]: b"]);
  });
});
