// Test design: the header looking up where the agents shown as chats work, driven through the chrome's public entry, with the answers sent
// back as messages.
//
// | Case      | Scenario                                                    | Asserts                                             |
// | looks     | a chat opens, stays, a turn runs and ends                   | one look when it opens and one for each ended turn  |
// | in flight | a turn ends while the look runs                             | the look is made again once it answers              |
// | sharing   | two answers, one that changes nothing, an earlier run's     | the places by terminal, shared only when changed    |
// | no answer | a look that fails, the tick, a turn that ends meanwhile     | asked again on the tick or the turn's end, not both |
// | back      | the terminal goes back to its pane, and to a chat again     | a late answer is dropped; it is asked for again     |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { TERMINAL_PLACES_SHARED, type TerminalPlace } from "@herdr-ade/kernel";
import { driveUpdate } from "@herdr-ade/view-program/testing";
import { chromeOver, commandsOf, hostState, mountChrome } from "./rig.ts";

const place = (branch: string | null, folder = "/w/app"): TerminalPlace => ({ folder, branch });
const chat = (terminal: string, busy = false, told?: TerminalPlace, turn = 1) => ({ terminal, busy, turn, told });
const read = (...parked: object[]) => ({ type: "parkedRead", parked });
const look = (terminal: string) => ({ type: "lookAtTerminal", terminal });
const looked = (terminal: string, at?: TerminalPlace) => ({ type: "terminalLooked", terminal, place: at });
const shares = (value: object) => ({ type: "setShared", key: TERMINAL_PLACES_SHARED, value });
const asked = (...msgs: object[]) => commandsOf({ header: true }, msgs);

const RETRY = { type: "looksDue" };
const MAIN = place("main");
const FIX = place("fix");

describe("the places of the agents shown as chats", () => {
  it("are asked for when the chat opens, and again when a turn ends", () => {
    assert.deepEqual(asked(read(chat("t1")), read(chat("t1"), chat("t2"))), [look("t1"), look("t2")]);
    const opened = [read(chat("t1")), looked("t1", MAIN)];
    const [, first] = asked(...opened);
    assert.deepEqual(first, shares({ t1: MAIN }));
    const turns = [read(chat("t1", true, MAIN)), read(chat("t1", false, MAIN))];
    assert.deepEqual(asked(...opened, turns[0]!).slice(2), []);
    assert.deepEqual(asked(...opened, ...turns).slice(2), [look("t1")]);
    const twice = asked(...opened, ...turns, looked("t1", MAIN), ...turns, looked("t1", FIX));
    assert.deepEqual(twice.slice(2), [look("t1"), look("t1"), shares({ t1: FIX })]);
  });

  it("are asked for again after a turn too short to be seen running, once for each", () => {
    const at = (turn: number, busy = false) => read(chat("t1", busy, MAIN, turn));
    const opened = [at(1), looked("t1", MAIN)];
    assert.deepEqual(asked(...opened, at(2)).slice(1), [look("t1")]);
    assert.deepEqual(asked(...opened, at(2), looked("t1", MAIN), at(2)).slice(1), [look("t1")]);
    assert.deepEqual(asked(...opened, at(2, true)).slice(1), []);
    assert.deepEqual(asked(...opened, at(2, true), at(2)).slice(1), [look("t1")]);
  });

  it("are asked for again after the answer when a turn ended while the look ran", () => {
    const during = [read(chat("t1", true)), read(chat("t1"))];
    assert.deepEqual(asked(...during), [look("t1")]);
    assert.deepEqual(asked(...during, looked("t1", MAIN)), [look("t1"), look("t1"), shares({ t1: MAIN })]);
    assert.deepEqual(asked(...during, looked("t1", MAIN), looked("t1", FIX)).slice(3), [shares({ t1: FIX })]);
    assert.deepEqual(asked(...during, looked("t1"), looked("t1", FIX), RETRY).slice(1), [
      look("t1"),
      shares({ t1: FIX }),
    ]);
  });

  it("are shared together, with what an earlier run shared for the ones not answered yet", () => {
    const both = asked(read(chat("t1", false, MAIN), chat("t2", false, MAIN)), looked("t1", MAIN), looked("t2", FIX));
    assert.deepEqual(both.slice(2), [shares({ t1: MAIN, t2: FIX })]);
    const none = asked(read(chat("t1"), chat("t2")), looked("t1", place(null)));
    assert.deepEqual(none.slice(2), [shares({ t1: place(null) })]);
  });

  it("are asked for again on the tick when they could not be, or when a turn ends before it", () => {
    const failed = [read(chat("t1", true)), looked("t1"), read(chat("t1", true), chat("t2"))];
    assert.deepEqual(asked(...failed), [look("t1"), look("t2")]);
    assert.deepEqual(asked(...failed, RETRY, RETRY).slice(2), [look("t1")]);
    assert.deepEqual(asked(...failed, read(chat("t1"), chat("t2")), RETRY).slice(2), [look("t1")]);
    assert.deepEqual(asked(...failed, read(chat("t2")), RETRY).slice(2), []);
  });

  it("are forgotten once the terminal is back in its pane, and asked for again with the next chat", () => {
    const back = asked(read(chat("t1")), read(), looked("t1", MAIN), read(chat("t1")), looked("t1", FIX));
    assert.deepEqual(back, [look("t1"), look("t1"), shares({ t1: FIX })]);
    const known = asked(read(chat("t1")), looked("t1", MAIN), read(), read(chat("t1", false, MAIN)));
    assert.deepEqual(known.slice(2), [look("t1")]);
  });

  it("tick only while a look waits to be made again", () => {
    const { program } = chromeOver();
    const ticksAfter = (...msgs: object[]) => {
      const { model } = driveUpdate(program.update as never, program.init({ header: true })[0], msgs);
      return program
        .subscriptions(model as never)
        .flatMap((sub) => (sub.kind === "tick" ? [[sub.ms, sub.toMsg()]] : []));
    };
    assert.deepEqual(ticksAfter(read(chat("t1"))), []);
    assert.deepEqual(ticksAfter(read(chat("t1")), looked("t1")), [[60_000, RETRY]]);
    assert.deepEqual(ticksAfter(read(chat("t1")), looked("t1"), RETRY), []);
  });

  it("are read by the header alone", () => {
    const state = { ...hostState(), parked: [chat("t1")] };
    const looks = (props: object) =>
      mountChrome(props, state).seen.filter((command) => (command as { type: string }).type === "lookAtTerminal");
    assert.deepEqual(looks({ header: true }), [look("t1")]);
    assert.deepEqual([...looks({ footer: true }), ...looks({})], []);
  });
});
