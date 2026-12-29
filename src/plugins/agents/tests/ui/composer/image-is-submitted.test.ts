import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Composer, type HcAnswer } from "#ui/composer/store.ts";
import type { PromptReading } from "@herdr-ade/agent-port";

// Claude Code 2.1.358 loses the Enter of `hc send` while it takes in a large picture, and `hc send` still ends well.

const EMPTY: PromptReading = { kind: "empty", box: "" };
const PASTING: PromptReading = { kind: "empty", box: "", pasting: true };
const draft = (text: string): PromptReading => ({
  kind: "draft",
  text,
  appendable: true,
  mayBeSuggestion: false,
  box: text,
});
const LEFT = draft("[Image #1] look at\nthis");
const answer = (stdout: string): HcAnswer => ({ code: 0, stdout, stderr: "" });

/** What `hc send` says, what the prompt reads after Enter, the draft in it before the send, and whether the Enter key fails. */
type Outside = { started: boolean; entered: PromptReading; before: string; keyFails: boolean };

/** A composer over a terminal whose prompt reads as `after` lists once the message was sent, its last reading for good; `entered` is what it reads once Enter was pressed. */
function terminal(
  after: PromptReading[],
  { started = true, entered = EMPTY, before = "", keyFails = false }: Partial<Outside> = {},
) {
  const calls: string[][] = [];
  const has = (verb: string, last: string): boolean => calls.some((call) => call[0] === verb && call.at(-1) === last);
  const next = (): PromptReading => {
    if (!calls.some(([verb]) => verb === "send"))
      return before === "" || has("keys", "ctrl+u") !== has("keys", "ctrl+y") ? EMPTY : draft(before);
    if (has("keys", "enter")) return entered;
    return (after.length > 1 ? after.shift() : after[0]) ?? EMPTY;
  };
  const composer: Composer = new Composer({
    hc: async (args) => {
      if (args[0] !== "read") calls.push(args);
      if (keyFails && args.at(-1) === "enter") return { code: 1, stdout: "", stderr: "connection lost" };
      return answer(args[0] === "send" ? JSON.stringify({ started }) : "");
    },
    promptReader: () => next,
    pickFiles: async () => null,
    sizeOf: async () => 1000,
    isLocal: () => true,
    sendMode: () => "steer",
    after: (_milliseconds, action) => void setImmediate(action),
    now: () => 1000,
    changed: () => undefined,
  });
  const press = (text: string): Promise<void> => {
    composer.edit("t1", text);
    return composer.submit("t1", text, "send", "idle", "!");
  };
  const sendWith = async (path: string): Promise<void> => {
    await composer.attach("t1", [path]);
    await press("look at this");
  };
  const sendOver = async (text: string): Promise<void> => {
    await composer.attach("t1", ["/a/shot.png"]);
    await press(text);
    await composer.sendAnyway("t1", text, "send", "idle", "!");
  };
  /** What `hc` was asked after the send, looks left out. */
  const keysAfter = (): string[][] => calls.slice(calls.findIndex(([verb]) => verb === "send") + 1);
  return { calls, composer, press, sendWith, sendOver, keysAfter };
}

const ENTER = ["keys", "t1", "enter"];
const SENT = ["send", "t1", "--", "look at this\n\n/a/shot.png"];

describe("a message with a picture", () => {
  it("is submitted with Enter once the picture was taken in and the message still stands in the prompt", async () => {
    const { calls, composer, sendWith } = terminal([PASTING, PASTING, LEFT], { started: false });
    await sendWith("/a/shot.png");
    assert.deepEqual(calls, [SENT, ENTER]);
    assert.equal(composer.draft("t1"), "");
    assert.equal(composer.card("t1", "idle").error, undefined);
  });

  it("is submitted too when the agent worked, for which `hc send` says that a turn started", async () => {
    const { calls, sendWith } = terminal([PASTING, LEFT]);
    await sendWith("/a/shot.png");
    assert.deepEqual(calls, [SENT, ENTER]);
  });

  it("gets no second Enter when it left the prompt by itself", async () => {
    const { calls, sendWith } = terminal([EMPTY]);
    await sendWith("/a/shot.png");
    assert.deepEqual(calls, [SENT]);
  });

  it("holds the next message until it was submitted, so the two arrive apart and in order", async () => {
    const { calls, composer, press } = terminal([PASTING, PASTING, LEFT], { started: false });
    await composer.attach("t1", ["/a/shot.png"]);
    await Promise.all([press("look at this"), press("go on")]);
    assert.deepEqual(calls.slice(0, 3), [SENT, ENTER, ["send", "t1", "--", "go on"]]);
  });

  it("presses nothing over a text that is not the message", async () => {
    const { calls, sendWith } = terminal([draft("words of a person")]);
    await sendWith("/a/shot.png");
    assert.deepEqual(calls, [SENT]);
  });

  it("is back in the card, which says so, when Enter did not submit it either", async () => {
    const { composer, sendWith } = terminal([LEFT], { started: false, entered: LEFT });
    await sendWith("/a/shot.png");
    assert.equal(composer.draft("t1"), "look at this");
    assert.match(composer.card("t1", "idle").error ?? "", /did not take it/);
  });
});

describe("a message with a picture that is not taken in as usual", () => {
  const LINES = Array.from({ length: 12 }, (_, at) => `short row ${at}`).join("\n");
  const said = ({ composer }: ReturnType<typeof terminal>): string => composer.card("t1", "idle").error ?? "";

  it("is told as left in the prompt when the picture is still being taken in at the last look", async () => {
    const outside = terminal([PASTING], { started: false });
    await outside.sendWith("/a/shot.png");
    assert.deepEqual(outside.keysAfter(), []);
    assert.equal(outside.composer.draft("t1"), "look at this");
    assert.match(said(outside), /did not take it/);
  });

  it("is told as left in the prompt, and not submitted, when words of a person stand there with it", async () => {
    const outside = terminal([PASTING, draft("do not send this yet [Image #1] look at this")]);
    await outside.sendWith("/a/shot.png");
    assert.deepEqual(outside.keysAfter(), []);
    assert.match(said(outside), /did not take it/);
  });

  it("is submitted when it holds only the picture", async () => {
    const { composer, press, keysAfter } = terminal([PASTING, draft("[Image #1]")]);
    await composer.attach("t1", ["/a/shot.png"]);
    await press("");
    assert.deepEqual(keysAfter(), [ENTER]);
  });

  it("is submitted when its text names a picture of the conversation, or gives one by its path", async () => {
    for (const [text, prompt] of [
      ["compare it with [Image #1]", "[Image #2] compare it with [Image #1]"],
      ["see /a/other.png now", "[Image #1] see [Image #2] now"],
    ] as const) {
      const { composer, press, keysAfter } = terminal([PASTING, draft(prompt)]);
      await composer.attach("t1", ["/a/shot.png"]);
      await press(text);
      assert.deepEqual(keysAfter(), [ENTER], text);
    }
  });

  it("is submitted when its long text is drawn as pasted text of as many lines, and no other", async () => {
    for (const [lines, keys] of [
      [11, [ENTER]],
      [30, []],
    ] as const) {
      const { composer, press, keysAfter } = terminal([PASTING, draft(`[Image #1] [Pasted text #2 +${lines} lines]`)]);
      await composer.attach("t1", ["/a/shot.png"]);
      await press(LINES);
      assert.deepEqual(keysAfter(), keys);
    }
  });

  it("is submitted with the draft it was sent over, whatever it holds", async () => {
    for (const [text, prompt] of [
      ["look at this", "my words[Image #1] look at this"],
      ["", "my words[Image #1]"],
      [LINES, "my words[Image #1] [Pasted text #2 +11 lines]"],
    ] as const) {
      const { sendOver, keysAfter } = terminal([PASTING, draft(prompt)], { before: "my words" });
      await sendOver(text);
      assert.deepEqual(keysAfter(), [ENTER], prompt);
    }
  });

  it("went out when the Enter key failed and the prompt no longer holds it, so it is not sent twice", async () => {
    const outside = terminal([LEFT], { keyFails: true });
    await outside.sendWith("/a/shot.png");
    assert.equal(outside.composer.draft("t1"), "");
    assert.equal(said(outside), "");
  });

  it("is back in the card with the key's reason when the Enter key failed and the prompt still holds it", async () => {
    const outside = terminal([LEFT], { keyFails: true, entered: LEFT });
    await outside.sendWith("/a/shot.png");
    assert.equal(outside.composer.draft("t1"), "look at this");
    assert.match(said(outside), /connection lost/);
  });

  it("is looked for no longer than ten times on a screen that tells nothing", async () => {
    const { composer, sendWith, keysAfter } = terminal([{ kind: "unknown" }]);
    await sendWith("/a/shot.png");
    assert.deepEqual(keysAfter(), []);
    assert.equal(composer.draft("t1"), "");
  });
});

describe("a message with no picture", () => {
  it("is submitted with Enter when no turn started and it stands in the prompt", async () => {
    const { calls, press } = terminal([draft("look at this")], { started: false });
    await press("look at this");
    assert.deepEqual(calls, [["send", "t1", "--", "look at this"], ENTER]);
  });

  it("leaves alone a text of a person that ends as it does, or one they pasted", async () => {
    for (const [text, prompt] of [
      ["ok", "delete the notebook"],
      ["/clear", "[Pasted text #1 +30 lines]"],
    ] as const) {
      const { composer, press, keysAfter } = terminal([draft(prompt)], { started: false });
      await press(text);
      assert.deepEqual(keysAfter(), [], text);
      assert.equal(composer.draft("t1"), "");
    }
  });

  it("is not looked for once a turn started", async () => {
    const { calls, press } = terminal([draft("look at this")]);
    await press("look at this");
    assert.deepEqual(calls, [["send", "t1", "--", "look at this"]]);
  });
});
