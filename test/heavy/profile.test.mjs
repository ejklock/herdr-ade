// The meter of the batteries over bundles of the shapes the builds write, run with stand-ins for the host, and the table over
// made-up readings.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { metered } from "../agents/profile/meter.mjs";
import { moments, report, spread } from "../agents/profile/table.mjs";

const BUNDLE = `var View = class {};
var Loop = class {
  render() {
    return "the loop's";
  }
};
var Block = class extends View {
  name = "";
  render(_cx) {
    return "block";
  }
};
function mountEachCopy(Base, start) {
  return class extends Base {
    init() {
    }
    render() {
      return new Loop().render();
    }
  };
}
function routerOf() {
  return class Router extends View {
    render(cx) {
      if (cx.stops) throw new Error("interrupted");
      return "drawn";
    }
  };
}`;

/** Runs a metered bundle; its classes, and each line it told once its wait ended. */
function run(source, props = null) {
  const told = [];
  const waits = [];
  const body = source.replace(/^import \{[^}]*\} from "herdr";$/gm, "");
  const cx = { timer: { after: (_ms, tell) => waits.push(tell) } };
  const made = new Function(
    "meterExec",
    "meterProps",
    "meterRaw1",
    "meterRaw2",
    `${body}\nreturn { Block, Mounted: mountEachCopy(View), Router: routerOf(), press: typeof press === "function" ? press : undefined };`,
  )(
    (_command, args) => told.push(JSON.parse(args[3])),
    () => props,
    (key, value) => `shared ${key} ${value}`,
    (command) => `ran ${command}`,
  );
  return { ...made, cx, told, pass: () => waits.splice(0).forEach((tell) => tell()) };
}

describe("the meter", () => {
  it("counts the views' draws and leaves the loop inside the view that calls it", () => {
    const { source, views } = metered(BUNDLE, "chat-view", "/log");
    assert.deepEqual(views, ["Block", "View", "Router"]);
    const { Block, Mounted, cx, told, pass } = run(source);
    assert.deepEqual(
      [new Block().render(cx), new Block().render(cx), new Mounted().render(cx)],
      ["block", "block", "the loop's"],
    );
    assert.deepEqual(told, []);
    pass();
    const [{ mod, views: counted }] = told;
    assert.equal(mod, "chat-view");
    assert.deepEqual(
      Object.entries(counted).map(([name, { started, finished }]) => [name, started, finished]),
      [
        ["Block", 2, 2],
        ["View", 1, 1],
      ],
    );
  });

  it("tells the blocks of one mod apart by the role their props name", () => {
    const { source } = metered(BUNDLE, "workspaces", "/log");
    const { Block, cx, told, pass } = run(source, { role: "chrome", footer: true });
    new Block().render(cx);
    pass();
    assert.deepEqual(Object.keys(told[0].views), ["Block (chrome footer)"]);
    assert.equal("events" in told[0], false);
  });

  it("traces, when asked, each draw and each change the mod makes, which still does what it did", () => {
    const bundle = `import {
  theme,
  setShared as setShared2,
  run
} from "herdr";
${BUNDLE}
function press() { return [setShared2("chat.panes", 1), run("pane.split", {})]; }`;
    const { source } = metered(bundle, "chat", "/log", true);
    const { Block, press, cx, told, pass } = run(source);
    assert.deepEqual(press(), ["shared chat.panes 1", "ran pane.split"]);
    new Block().render(cx);
    pass();
    assert.deepEqual(
      told[0].events.map(({ wrote, drew }) => wrote ?? drew),
      ["setShared chat.panes", "run pane.split", "Block"],
    );
  });

  it("dates its counts from their first draw, also after a while with none", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
    const { Block, cx, told, pass } = run(metered(BUNDLE, "chat-view", "/log").source);
    new Block().render(cx);
    t.mock.timers.setTime(2_000);
    pass();
    t.mock.timers.setTime(60_000);
    new Block().render(cx);
    t.mock.timers.setTime(61_000);
    pass();
    assert.deepEqual(
      told.map(({ from, at }) => [from, at]),
      [
        [1_000, 2_000],
        [60_000, 61_000],
      ],
    );
  });

  it("tells a draw that was stopped as started and never finished, and starts again after it told", () => {
    const { Router, cx, told, pass } = run(metered(BUNDLE, "m", "/log").source);
    assert.throws(() => new Router().render({ ...cx, stops: true }), /interrupted/);
    pass();
    new Router().render(cx);
    pass();
    assert.deepEqual(
      told.map(({ views: { Router: own } }) => [own.started, own.finished]),
      [
        [1, 0],
        [1, 1],
      ],
    );
  });

  it("refuses a bundle with no view, which a table would show as one that draws nothing", () => {
    assert.throws(() => metered("var Loop = class {\n  render() {\n  }\n};", "m", "/log"), /no view/);
  });
});

const second = (t, window) => ({ t, window, script_ms: window * 2, materialize_ms: window, frame_ms: window * 10 });
const reading = (over = {}) => ({
  moment: "switch",
  per: "each",
  from: 10_000,
  to: 12_000,
  times: 2,
  cpu: { app: 50 },
  memory: { app: 300 },
  ...over,
});
const told = (at, view) => ({ at, from: at - 1000, mod: "chat-view", views: { ChatView: view } });

describe("the table", () => {
  it("takes the middle of the rounds with the least and the most", () => {
    assert.deepEqual(spread([5, 1, 3]), { middle: 3, least: 1, most: 5 });
    assert.deepEqual(spread([4, 2]), { middle: 3, least: 2, most: 4 });
  });

  it("counts for each action what was written from the reading's start to just after its end, and nothing else", () => {
    const [moment] = moments({
      readings: [reading()],
      bench: [second(10, 100), second(11, 4), second(13, 6), second(14, 100)],
      draws: [
        told(11_000, { started: 3, finished: 3, ms: 30, longest: 12 }),
        told(13_000, { started: 1, finished: 0, ms: 0, longest: 0 }),
        told(20_000, { started: 9, finished: 9, ms: 9, longest: 9 }),
      ],
    });
    assert.equal(moment.window.draws.middle, 5);
    assert.equal(moment.cpu.app.middle, 25);
    assert.equal(moment.memory.app.middle, 300);
    const view = moment.views["chat-view: ChatView"];
    assert.deepEqual([view.draws.middle, view.ms.middle, view.longest, view.stopped], [2, 15, 12, 1]);
  });

  it("gives no number for a moment that one of its rounds did not reach, and says why", () => {
    const read = moments({
      readings: [reading(), reading({ failed: "the chat was not drawn" })],
      bench: [second(11, 4)],
      draws: [],
    });
    assert.deepEqual(read, [{ name: "switch", per: "each", failed: "the chat was not drawn" }]);
    const text = report("chat", read, "a card");
    assert.match(text, /The pixels were drawn by a card\./);
    assert.match(text, /## Not measured\n\n- switch: the chat was not drawn/);
    assert.doesNotMatch(text, /## The window/);
  });

  it("gives no number when Herdr wrote no counts", () => {
    assert.deepEqual(moments({ readings: [reading()], bench: [], draws: [] })[0].failed, "Herdr wrote no counts");
  });
});
