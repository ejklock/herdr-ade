// The contract every agent's conversation keeps, run against each adapter from that adapter's own tests: a view drives
// the source with the follower's answers and draws what `turns()` says, whatever the agent. What a line costs is part of
// it: a session grows for hours, so a line that arrives reads itself and changes its own turn, and no other.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ConversationSource, FollowLine, Turn } from "@herdr-ade/agent-port";

/** Makes the source under test, with the reader of a line's text it is to use. */
export type MakeSource = (options: { parse: (text: string) => unknown }) => ConversationSource;

/** What a contract run needs from one agent: a source, and the agent's own lines. */
export type ConversationScript = {
  name: string;
  make: MakeSource;
  /** The first turn's lines: the person says "first", the agent answers "reply one". */
  first: readonly FollowLine[];
  /** The second turn's lines, written after the first: "second" and "reply two". */
  second: readonly FollowLine[];
  /** Lines that are not a conversation: not JSON, not an object, not a line of this agent at all. */
  noise: (from: number) => FollowLine[];
  /** Sessions the agent itself wrote, by name, each one a conversation with more than one line. */
  sessions: Readonly<Record<string, readonly FollowLine[]>>;
};

/**
 * Lines as the reader helper reports them: each starts where the one before it ends.
 *
 * @param {readonly string[]} texts - The texts of the lines, without their line breaks.
 * @param {number} [from=0] - Where the first one starts.
 * @returns {FollowLine[]} The lines.
 */
export function linesOfFile(texts: readonly string[], from = 0): FollowLine[] {
  let end = from;
  return texts.map((text) => {
    const start = end;
    end = start + new TextEncoder().encode(text).length + 1;
    return { start, end, text };
  });
}

/** The kind and the text of each item, so two lists of turns compare by what a view draws. */
const drawn = (turns: readonly Turn[]): string[][] =>
  turns.map((turn) =>
    turn.items.map((item) =>
      item.kind === "person" || item.kind === "agent-text"
        ? `${item.kind}: ${item.body.map((part) => (part.kind === "text" ? part.text : "")).join("")}`
        : item.kind,
    ),
  );

const FIRST = ["person: first", "agent-text: reply one"];
const SECOND = ["person: second", "agent-text: reply two"];

const parse = (text: string): unknown => JSON.parse(text);

/** What a source draws of the lines given at once. */
function wholeOf(make: MakeSource, lines: readonly FollowLine[]): readonly Turn[] {
  const source = make({ parse });
  source.reset(lines);
  return source.turns();
}

function describeDrawing({ make, first, second, noise }: ConversationScript): void {
  it("has no turn and no permission label before it is given a line, and a prefix for a shell command", () => {
    const source = make({ parse });
    assert.deepEqual(source.turns(), []);
    assert.equal(source.permissionLabel(), undefined);
    assert.ok(source.shellPrefix.length > 0);
  });

  it("draws what reset is given, and only that after a second reset", () => {
    const source = make({ parse });
    source.reset([...first, ...second]);
    assert.deepEqual(drawn(source.turns()), [FIRST, SECOND]);
    source.reset(second);
    assert.deepEqual(drawn(source.turns()), [SECOND]);
  });

  it("adds an append after the turns it holds, and puts a prepend before them", () => {
    const [followed, paged] = [make({ parse }), make({ parse })];
    followed.reset(first);
    followed.append(second);
    paged.reset(second);
    paged.prepend(first);
    assert.deepEqual(drawn(followed.turns()), [FIRST, SECOND]);
    assert.deepEqual(drawn(paged.turns()), [FIRST, SECOND]);
  });

  it("gives each turn its person's message, its times and a finished flag the agent's end sets", () => {
    for (const turn of wholeOf(make, [...first, ...second])) {
      assert.equal(turn.items[0]?.kind, "person");
      assert.equal(turn.finished, true);
      assert.equal(typeof turn.startedAt, "number");
      assert.equal(typeof turn.endedAt, "number");
    }
    assert.equal(wholeOf(make, first.slice(0, 1))[0]?.finished, false);
  });

  it("leaves out lines it cannot read, keeps the rest and never throws", () => {
    const source = make({ parse });
    source.reset([...noise(1_000_000), ...first]);
    source.append(noise(2_000_000));
    source.prepend(noise(3_000_000));
    assert.deepEqual(drawn(source.turns()), [FIRST]);
  });
}

function describeSession({ make }: ConversationScript, name: string, lines: readonly FollowLine[]): void {
  it(`draws "${name}" the same at once, line by line, and in pages split at any line`, () => {
    const whole = wholeOf(make, lines);
    assert.ok(whole.length > 0);
    const followed = make({ parse });
    followed.reset([]);
    for (const line of lines) {
      followed.append([line]);
      followed.turns();
    }
    assert.deepEqual(followed.turns(), whole);
    for (let cut = 1; cut < lines.length; cut += 1) {
      const paged = make({ parse });
      paged.reset(lines.slice(cut));
      paged.turns();
      paged.prepend(lines.slice(0, cut));
      assert.deepEqual(paged.turns(), whole, `split at line ${cut}`);
    }
  });

  it(`draws "${name}" as it did when its lines come a second time`, () => {
    const source = make({ parse });
    source.reset(lines);
    const before = source.turns();
    source.append(lines);
    source.prepend(lines);
    assert.deepEqual(source.turns(), before);
  });
}

function describeCost({ make, first, second }: ConversationScript): void {
  it("gives the same array while no line arrives", () => {
    const source = make({ parse });
    source.reset([...first, ...second]);
    const turns = source.turns();
    assert.equal(source.turns(), turns);
    source.append([]);
    assert.equal(source.turns(), turns);
  });

  it("reads each line that arrives once, and keeps a turn as it is from when the next one began", () => {
    let read = 0;
    const source = make({
      parse: (text) => {
        read += 1;
        return JSON.parse(text);
      },
    });
    source.reset([...first, ...second.slice(0, 1)]);
    const [before, open] = source.turns();
    assert.equal(read, first.length + 1);
    for (const line of second.slice(1)) {
      source.append([line]);
      assert.equal(source.turns()[0], before);
    }
    assert.equal(read, first.length + second.length);
    assert.notEqual(source.turns()[1], open);
  });
}

/**
 * Runs the contract against an agent's conversation, as a suite of the test file that calls it.
 *
 * @param {ConversationScript} script - The agent's source and its lines.
 * @returns {void}
 */
export function checkConversation(script: ConversationScript): void {
  describe(`the conversation source of ${script.name}`, () => {
    describeDrawing(script);
    for (const [name, lines] of Object.entries(script.sessions)) describeSession(script, name, lines);
    describeCost(script);
  });
}
