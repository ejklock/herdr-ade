import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { asTyped } from "../../src/chat-view/typed-text.ts";

// The Markdown a person's message is drawn from. That Herdr 0.1.21 draws and copies it as typed was seen in the app, with a
// message of every mark below; these cases hold what that rests on.

describe("a person's message as Markdown", () => {
  it("has a backslash before every mark of ASCII, and no other character", () => {
    const marks = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
    assert.equal(marks.length, 32);
    assert.equal(asTyped(marks), [...marks].map((mark) => `\\${mark}`).join(""));
    assert.equal(asTyped("Ação 日本 😀 a1 Z9"), "Ação 日本 😀 a1 Z9");
  });

  it("keeps each line break in one paragraph, blank lines too, however it was written", () => {
    assert.equal(asTyped("a\nb\r\nc\rd"), "a\\\nb\\\nc\\\nd");
    assert.equal(asTyped("a\n\n\nb"), "a\\\n\\\n\\\nb");
    assert.equal(asTyped("\nb"), "\\\nb");
  });

  it("keeps the blanks a line starts with, and those inside it as they are", () => {
    assert.equal(asTyped("    four"), "&#32;   four");
    assert.equal(asTyped("a\n\t\tb  c\td"), "a\\\n&#9;\tb  c\td");
    assert.equal(asTyped("a\n  \nb"), "a\\\n&#32; \\\nb");
  });

  it("ends with no break, which Markdown would show as a backslash", () => {
    assert.equal(asTyped("a\n\n"), "a");
    assert.equal(asTyped("a \t\r\n "), "a");
    assert.equal(asTyped(" \n"), "");
  });
});
