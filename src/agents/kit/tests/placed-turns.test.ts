// Test design: the turns of messages that are written again, held by their places.
//
// | what       | case                                                   | expected                                     |
// | order      | messages put out of order, a page before all           | the turns of the messages in order           |
// | again      | a message put at a place that is held                  | takes it; only its turn is a new object      |
// | joined     | a page before a reply that had no person's message     | one turn with both                           |
// | same array | nothing changed since the last draw                    | the same array                               |
// | aside      | what the person did beside a turn, or before any       | the turn as it was; one that is over         |
// | settled    | what another message says of an item, its turn touched | drawn with it                                |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PlacedTurns, firstFrom, putInPlace, type PlacedRow } from "@herdr-ade/agent-kit";
import type { Turn } from "@herdr-ade/agent-port";

const person = (seq: number): PlacedRow => ({
  seq,
  at: seq,
  startsTurn: true,
  ends: false,
  items: [{ kind: "person", id: `p${seq}`, body: [], images: [] }],
});
const reply = (seq: number, id = `r${seq}`): PlacedRow => ({
  seq,
  at: seq,
  startsTurn: false,
  ends: true,
  items: [{ kind: "agent-text", id, body: [] }],
});

const idsIn = (turns: readonly Turn[]) => turns.map(({ items }) => items.map(({ id }) => id));

const heldOf = (...rows: PlacedRow[]) => {
  const placed = new PlacedTurns();
  placed.reset(rows);
  return placed;
};

describe("the turns of messages held by their places", () => {
  it("are in the order of the places, however the messages arrive", () => {
    const placed = heldOf(person(5), reply(6));
    placed.put([reply(8)]);
    placed.put([person(7)]);
    placed.put([person(1), reply(2)]);
    assert.deepEqual(idsIn(placed.turns()), [
      ["p1", "r2"],
      ["p5", "r6"],
      ["p7", "r8"],
    ]);
  });

  it("take a message written again in its place, and stay the same object where nothing changed", () => {
    const placed = heldOf(person(1), reply(2), person(3), reply(4), person(5));
    const [first, second, third] = placed.turns();
    placed.put([reply(4, "again")]);
    const turns = placed.turns();
    assert.deepEqual(idsIn(turns), [["p1", "r2"], ["p3", "again"], ["p5"]]);
    assert.deepEqual([turns[0] === first, turns[1] === second, turns[2] === third], [true, false, true]);
  });

  it("join a page to the reply it was cut from", () => {
    const placed = heldOf(reply(3), person(4));
    assert.deepEqual(idsIn(placed.turns()), [["r3"], ["p4"]]);
    placed.put([person(1), reply(2)]);
    assert.deepEqual(idsIn(placed.turns()), [["p1", "r2", "r3"], ["p4"]]);
  });

  it("stay as they were beside what the person did meanwhile, which is over by itself when nothing came before", () => {
    const aside = (seq: number): PlacedRow => ({ ...reply(seq), ends: undefined, aside: true });
    const stateOf = (...rows: PlacedRow[]) =>
      heldOf(...rows)
        .turns()
        .map(({ items, endedAt, finished }) => [items.length, endedAt, finished]);
    assert.deepEqual(stateOf(person(1), aside(2)), [[2, 1, false]]);
    assert.deepEqual(stateOf(person(1), reply(2), aside(3)), [[3, 2, true]]);
    assert.deepEqual(stateOf(aside(3)), [[1, 3, true]]);
  });

  it("are the same array while nothing changed, and none after a reset to nothing", () => {
    const placed = heldOf(person(1));
    assert.equal(placed.turns(), placed.turns());
    placed.put([]);
    placed.reset([]);
    assert.deepEqual(placed.turns(), []);
  });

  it("show what another message says of an item once its turn is touched", () => {
    let name = "before";
    const placed = new PlacedTurns((item) => ({ ...item, id: name }));
    placed.reset([person(1), person(2)]);
    placed.turns();
    name = "after";
    placed.touch(1);
    assert.deepEqual(idsIn(placed.turns()), [["after"], ["before"]]);
  });
});

describe("entries in the order of their places", () => {
  const seqOf = (entry: number) => entry;

  it("are found by the first that does not lie before a place", () => {
    assert.deepEqual(
      [0, 1, 2, 5, 6].map((seq) => firstFrom([1, 3, 5], seq, seqOf)),
      [0, 0, 1, 2, 3],
    );
  });

  it("take an entry between two others, or in place of the one that is there", () => {
    const entries = [1, 5];
    for (const entry of [3, 5, 7]) putInPlace(entries, entry, seqOf);
    assert.deepEqual(entries, [1, 3, 5, 7]);
  });
});
