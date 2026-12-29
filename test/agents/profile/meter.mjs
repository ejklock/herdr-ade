// Puts a meter in an installed mod's bundle: each view of the mod counts its draws and the time they took, and the counts go
// to a log once a second. HERDR_APP_BENCH counts the whole window and does not say which mod spent the time; this does.
// A draw that Herdr stops (one past 50 ms, read in Herdr's sandbox.rs at 0.1.21) unwinds the script, so it is started and never
// finished: the log tells those too.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const VIEW_CLASS = /^(\s*)(?:var (\w+) = |return )?class(?: (\w+))? extends /;
const DRAW = /^(\s*)render\(([^)]*)\) \{$/;

/**
 * The code the metered bundle starts with. Herdr's engine gives a mod no `setTimeout`, so the counts wait on the timer of the
 * view that drew; a view closed meanwhile takes its timer along, so a wait past its time is asked again. Time is told by `performance` where the engine has it, else by the clock.
 */
const counter = (mod, log) => `import { exec as meterExec } from "herdr";
const meterViews = {};
let meterWaitsSince;
let meterSince;
const meterNow = () => (typeof performance === "object" ? performance.now() : Date.now());
function meterTell() {
  meterWaitsSince = undefined;
  const at = Date.now();
  const line = JSON.stringify({ at, from: meterSince, mod: ${JSON.stringify(mod)}, views: meterViews });
  for (const name of Object.keys(meterViews)) delete meterViews[name];
  meterSince = undefined;
  void meterExec("sh", ["-c", 'exec 9>> "$2"; flock 9; printf "%s\\\\n" "$1" >&9', "sh", line, ${JSON.stringify(log)}]);
}
function meterDraw(name, cx, draw) {
  meterSince ??= Date.now();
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

/**
 * The bundle with its views metered. A view is a class that extends another and has a `render` of its own; the loop and the
 * objects a view hands its draw to extend nothing, and are inside the view's time.
 *
 * @param {string} source - The bundle, as the build writes it.
 * @param {string} mod - The mod's name, for the log.
 * @param {string} log - The file the counts go to.
 * @returns {{ source: string, views: string[] }} The metered bundle and the names of its views.
 * @throws {Error} When no view is found, since a table would then say that the mod draws nothing.
 */
export function metered(source, mod, log) {
  const views = [];
  let open;
  const lines = source.split("\n").flatMap((line) => {
    const starts = VIEW_CLASS.exec(line);
    if (starts !== null) open = { indent: starts[1], name: starts[2] ?? starts[3] ?? "View" };
    else if (open !== undefined && line.startsWith(`${open.indent}}`)) open = undefined;
    const draw = open === undefined ? null : DRAW.exec(line);
    if (draw === null || draw[1] !== `${open.indent}  `) return [line];
    const [, indent, given] = draw;
    views.push(open.name);
    return [
      `${indent}render(${given}) {`,
      `${indent}  return meterDraw(${JSON.stringify(open.name)}, arguments[0], () => this.meteredRender(${given}));`,
      `${indent}}`,
      `${indent}meteredRender(${given}) {`,
    ];
  });
  if (views.length === 0) throw new Error(`no view with a draw of its own in the bundle of ${mod}`);
  return { source: counter(mod, log) + lines.join("\n"), views };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file, mod, log] = process.argv.slice(2);
  const { source, views } = metered(readFileSync(file, "utf8"), mod, log);
  writeFileSync(file, source);
  process.stdout.write(`metered ${mod}: ${views.join(", ")}\n`);
}
