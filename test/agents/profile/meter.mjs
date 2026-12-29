// Puts a meter in an installed mod's bundle: each view of the mod counts its draws and the time they took, and the counts go
// to a log once a second. HERDR_APP_BENCH counts the whole window and does not say which mod spent the time; this does.
// A draw that Herdr stops (one past 50 ms, read in Herdr's sandbox.rs at 0.1.21) unwinds the script, so it is started and never
// finished: the log tells those too.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const VIEW_CLASS = /^(\s*)(?:var (\w+) = |return )?class(?: (\w+))? extends /;
const DRAW = /^(\s*)render\(([^)]*)\) \{$/;

/** An import of Herdr's functions, whose names may stand on lines of their own. */
const HERDR_IMPORT = /^import \{([^}]*)\} from "herdr";$/gm;
/** The calls that change what the window shows, whose times a trace tells beside the draws they cause. */
const WRITES = /^(setShared|run)(?: as ([\w$]+))?$/;

/**
 * The code the metered bundle starts with. Herdr's engine gives a mod no `setTimeout`, so the counts wait on the timer of the
 * view that drew; a view closed meanwhile takes its timer along, so a wait past its time is asked again. Time is told by
 * `performance` where the engine has it, else by the clock. A mod that fills several blocks of the layout is told by the role
 * of each, which its props name.
 */
const counter = (mod, log, traces) => `import { exec as meterExec, props as meterProps } from "herdr";
const meterViews = {};
const meterEvents = [];
const meterTraces = ${traces};
let meterWaitsSince;
let meterSince;
const meterNow = () => (typeof performance === "object" ? performance.now() : Date.now());
function meterTell() {
  meterWaitsSince = undefined;
  const at = Date.now();
  const events = meterEvents.splice(0);
  const line = JSON.stringify({ at, from: meterSince, mod: ${JSON.stringify(mod)}, views: meterViews, ...(meterTraces ? { events } : {}) });
  for (const name of Object.keys(meterViews)) delete meterViews[name];
  meterSince = undefined;
  void meterExec("sh", ["-c", 'exec 9>> "$2"; flock 9; printf "%s\\\\n" "$1" >&9', "sh", line, ${JSON.stringify(log)}]);
}
function meterWrote(call, write, given) {
  if (meterTraces) meterEvents.push({ at: Date.now(), wrote: call + " " + given[0] });
  return write(...given);
}
function meterDraw(name, cx, draw) {
  const { role, header, footer, focus } = meterProps() ?? {};
  const place = [role, header && "header", footer && "footer", focus && "focus"].filter(Boolean).join(" ");
  return meterCount(place === "" ? name : name + " (" + place + ")", cx, draw);
}
function meterCount(name, cx, draw) {
  meterSince ??= Date.now();
  if (meterTraces) meterEvents.push({ at: Date.now(), drew: name });
  const view = (meterViews[name] ??= { started: 0, finished: 0, ms: 0, longest: 0 });
  view.started += 1;
  if (meterWaitsSince === undefined || Date.now() - meterWaitsSince > 2000) {
    meterWaitsSince = Date.now();
    cx.timer.after(1000, () => meterTell());
  }
  const from = meterNow();
  const drawn = draw();
  const took = meterNow() - from;
  view.finished += 1;
  view.ms += took;
  view.longest = Math.max(view.longest, took);
  return drawn;
}
`;

/** The source with each call that changes the window told to the trace: its import takes another name, and its own is the teller's. */
function traced(source) {
  let count = 0;
  return source.replace(HERDR_IMPORT, (_whole, names) => {
    const tellers = [];
    const kept = names.split(",").map((given) => {
      const write = WRITES.exec(given.trim());
      if (write === null) return given;
      const [, call, own = call] = write;
      const raw = `meterRaw${(count += 1)}`;
      tellers.push(`function ${own}(...given) { return meterWrote("${call}", ${raw}, given); }`);
      return ` ${call} as ${raw}`;
    });
    return [`import {${kept.join(",")}} from "herdr";`, ...tellers].join("\n");
  });
}

/** The lines that stand for the first line of a view's draw: a metered draw, and the view's own under another name. */
const meteredDraw = (view, indent, given) => [
  `${indent}render(${given}) {`,
  `${indent}  return meterDraw(${JSON.stringify(view)}, arguments[0], () => this.meteredRender(${given}));`,
  `${indent}}`,
  `${indent}meteredRender(${given}) {`,
];

/** The view a line of the bundle is in, given the one the line before it is in; undefined outside every view. */
function viewAt(line, open) {
  const starts = VIEW_CLASS.exec(line);
  if (starts !== null) return { indent: starts[1], name: starts[2] ?? starts[3] ?? "View" };
  return open !== undefined && line.startsWith(`${open.indent}}`) ? undefined : open;
}

/**
 * The bundle with its views metered. A view is a class that extends another and has a `render` of its own; the loop and the
 * objects a view hands its draw to extend nothing, and are inside the view's time.
 *
 * @param {string} source - The bundle, as the build writes it.
 * @param {string} mod - The mod's name, for the log.
 * @param {string} log - The file the counts go to.
 * @param {boolean} traces - Whether the time of each draw and of each change the mod makes to the window goes there too.
 * @returns {{ source: string, views: string[] }} The metered bundle and the names of its views.
 * @throws {Error} When no view is found, since a table would then say that the mod draws nothing.
 */
export function metered(source, mod, log, traces = false) {
  const views = [];
  let open;
  const lines = (traces ? traced(source) : source).split("\n").flatMap((line) => {
    open = viewAt(line, open);
    const draw = open === undefined ? null : DRAW.exec(line);
    if (draw === null || draw[1] !== `${open.indent}  `) return [line];
    views.push(open.name);
    return meteredDraw(open.name, draw[1], draw[2]);
  });
  if (views.length === 0) throw new Error(`no view with a draw of its own in the bundle of ${mod}`);
  return { source: counter(mod, log, traces) + lines.join("\n"), views };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, mod, log] = process.argv.slice(2);
  const { source, views } = metered(readFileSync(file, "utf8"), mod, log, process.env.PROFILE_TRACE === "1");
  writeFileSync(file, source);
  process.stdout.write(`metered ${mod}: ${views.join(", ")}\n`);
}
