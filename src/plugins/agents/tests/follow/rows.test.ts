// Following an OpenCode session through the helper's `opencode-rows`. Test design:
//
// | Case                      | Input                                             | Asserts                                        |
// | the first window          | two messages and where to go on                   | the exec's arguments, the lines                |
// | a wait                    | a changed message; nothing; a change with no line | asked from the last cursor; idle; waits again  |
// | taken back                | `R`                                               | the newest messages again, as a reset          |
// | paging back               | more before, then none; an empty session          | asked before the first line; beginning         |
// | paging is apart           | a page between two waits                          | the wait goes on from its own cursor           |
// | read again first          | not open; a reset while a page is read            | `readAgainFirst`                               |
// | failures                  | a status, no helper, no record, a bad number      | why, and the pause before the next exec        |
// | shared and overtaken      | two waits at once; an open during a wait          | one exec; the overtaken wait is idle           |
// | closed                    | while a wait runs, and after                      | closed, nothing runs                           |
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HelperRun, HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { createRowsFollower } from "../../src/follow/rows.ts";

const TARGET: HelperTarget = { terminal: "box/t3", machine: "box", local: false };
const DATABASE = "/home/u/.local/share/opencode/opencode.db";
const SESSION = "ses_abc";

type Reply = HelperRun | Promise<HelperRun>;

const ran = (stdout: string, code = 0, stderr = ""): HelperRun => ({ kind: "ran", code, stdout, stderr });
const message = (seq: number, text = `{"seq":${seq}}`): string => `M\t${seq}\t${text}\n`;
const cursor = (values: string): string => `C\t${values.split(":").join("\t")}\n`;
const line = (seq: number, text = `{"seq":${seq}}`) => ({ start: seq, end: seq + 1, text });

function harness(...replies: Reply[]) {
  const calls: { args: string[]; timeout: number }[] = [];
  const sleeps: number[] = [];
  let time = 1_000;
  const runners: HelperRunners = {
    runnerFor: (target) => {
      assert.deepEqual(target, TARGET);
      return {
        run: async (args, { timeout }) => {
          calls.push({ args, timeout });
          const reply = replies.shift();
          if (reply === undefined) throw new Error(`no reply left for: ${args.join(" ")}`);
          return reply;
        },
      };
    },
  };
  const clock = {
    now: () => time,
    sleep: async (milliseconds: number) => {
      sleeps.push(milliseconds);
      time += milliseconds;
    },
  };
  const follower = createRowsFollower(
    runners,
    TARGET,
    { command: "opencode-rows", database: DATABASE, session: SESSION },
    { clock },
  );
  return { follower, calls, sleeps, wheres: () => calls.map(({ args }) => args[5]) };
}

const OPENED = ran(message(3) + message(8) + cursor("20:900:8:-:3:1"));

describe("following an OpenCode session", () => {
  it("opens on its newest messages", async () => {
    const h = harness(OPENED);
    assert.deepEqual(await h.follower.open(), { kind: "lines", lines: [line(3), line(8)] });
    assert.deepEqual(h.calls, [
      { args: ["opencode-rows", DATABASE, SESSION, "0", String(1 << 20), "tail:200"], timeout: 10_000 },
    ]);
  });

  it("keeps the tabs of a message's text", async () => {
    const h = harness(ran(message(3, '{"a":\t1}') + cursor("20:900:3:-:3:0")));
    assert.deepEqual(await h.follower.open(), { kind: "lines", lines: [line(3, '{"a":\t1}')] });
  });

  it("waits from where the last answer ended", async () => {
    const h = harness(
      OPENED,
      ran(message(8, '{"again":1}') + message(9) + cursor("23:950:9:12:8:1")),
      ran(cursor("24:950:9:12:-:1")),
      ran(""),
    );
    await h.follower.open();
    const heard = await h.follower.next();
    assert.deepEqual(heard, { kind: "lines", lines: [line(8, '{"again":1}'), line(9)], reset: false });
    assert.deepEqual(await h.follower.next(), { kind: "idle" });
    assert.deepEqual(h.wheres(), ["tail:200", "from:20:900:8:-", "from:23:950:9:12", "from:24:950:9:12"]);
    assert.deepEqual(h.calls[1], {
      args: ["opencode-rows", DATABASE, SESSION, "15", String(6 << 20), "from:20:900:8:-"],
      timeout: 25_000,
    });
    assert.deepEqual(h.sleeps, [100]);
  });

  it("reads the newest messages again when the person took some back", async () => {
    const h = harness(OPENED, ran("R\n"), ran(message(3) + cursor("21:900:3:8:3:0")));
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [line(3)], reset: true });
    assert.deepEqual(h.wheres(), ["tail:200", "from:20:900:8:-", "tail:200"]);
    assert.deepEqual(await h.follower.earlier(), { kind: "beginning" });
  });

  it("reads the newest messages when it is asked for more before it was opened", async () => {
    const h = harness(OPENED);
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [line(3), line(8)], reset: true });
  });

  it("pages back to the first message, and goes on from where the wait was", async () => {
    const h = harness(
      OPENED,
      ran(message(2) + cursor("22:910:2:-:2:1")),
      ran(message(1) + cursor("22:910:1:-:1:0")),
      ran(message(9) + cursor("23:950:9:-:9:1")),
    );
    await h.follower.open();
    assert.deepEqual(await h.follower.earlier(), { kind: "lines", lines: [line(2)] });
    assert.deepEqual(await h.follower.earlier(), { kind: "lines", lines: [line(1)] });
    assert.deepEqual(await h.follower.earlier(), { kind: "beginning" });
    await h.follower.next();
    assert.deepEqual(h.wheres(), ["tail:200", "before:3:200", "before:2:200", "from:20:900:8:-"]);
    assert.equal(h.calls[1]?.args[4], String(512 << 10));
  });

  it("has nothing before the first message of a session that was empty", async () => {
    const h = harness(ran(cursor("0:0:0:-:-:0")), ran(message(1) + cursor("2:900:1:-:1:0")));
    assert.deepEqual(await h.follower.open(), { kind: "lines", lines: [] });
    await h.follower.next();
    assert.deepEqual(await h.follower.earlier(), { kind: "beginning" });
  });

  it("asks to be read again before it pages back when it is not open or was reset meanwhile", async () => {
    const closed = await harness().follower.earlier();
    assert.ok("readAgainFirst" in closed);
    let answer: (run: HelperRun) => void = () => {};
    const h = harness(OPENED, new Promise<HelperRun>((resolve) => (answer = resolve)), OPENED);
    await h.follower.open();
    const page = h.follower.earlier();
    await h.follower.open().catch(() => undefined);
    answer(ran(message(2) + cursor("22:910:2:-:2:1")));
    assert.ok("readAgainFirst" in (await page));
  });

  it("says why it could not read, and waits longer after each failure", async () => {
    const h = harness(
      ran("", 3, "unknown schema\n"),
      { kind: "unsupported", message: "no helper" },
      ran(""),
      ran(message(3)),
      ran(cursor("1:2:x:-:-:0")),
      ran(cursor("1:2:3:-:-")),
      ran("what\n"),
      OPENED,
    );
    assert.deepEqual(await h.follower.open(), {
      kind: "failed",
      message: "the reader helper stopped with status 3: unknown schema",
    });
    assert.deepEqual(await h.follower.next(), { kind: "unsupported", message: "no helper" });
    for (let malformed = 0; malformed < 5; malformed += 1) {
      const answer = await h.follower.next();
      assert.ok(answer.kind === "failed" && answer.message.startsWith("the reader helper's answer is malformed"));
    }
    assert.equal((await h.follower.next()).kind, "lines");
    assert.deepEqual(h.sleeps, [250, 500, 1000, 2000, 4000, 8000, 10_000]);
  });

  it("keeps where it was after a wait that failed", async () => {
    const h = harness(OPENED, ran("", 4, "busy"), ran(message(9) + cursor("23:950:9:-:9:1")));
    await h.follower.open();
    assert.equal((await h.follower.next()).kind, "failed");
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [line(9)], reset: false });
    assert.equal(h.wheres()[2], "from:20:900:8:-");
  });

  it("shares one wait, and drops the answer of one that an open overtook", async () => {
    let answer: (run: HelperRun) => void = () => {};
    const h = harness(OPENED, new Promise<HelperRun>((resolve) => (answer = resolve)), OPENED);
    await h.follower.open();
    const [first, second] = [h.follower.next(), h.follower.next()];
    await h.follower.open();
    answer(ran(message(9) + cursor("23:950:9:-:9:1")));
    assert.deepEqual(await Promise.all([first, second]), [{ kind: "idle" }, { kind: "idle" }]);
    assert.equal(h.calls.length, 3);
  });

  it("ends its wait when it is closed and runs nothing after", async () => {
    const h = harness(OPENED, new Promise<HelperRun>(() => {}));
    await h.follower.open();
    const waiting = h.follower.next();
    h.follower.close();
    assert.deepEqual(await waiting, { kind: "closed" });
    assert.deepEqual(await h.follower.open(), { kind: "closed" });
    assert.deepEqual(await h.follower.earlier(), { kind: "closed" });
    assert.equal(h.calls.length, 2);
  });
});
