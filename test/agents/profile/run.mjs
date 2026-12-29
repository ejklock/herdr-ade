// run.mjs <feature> <folder>: takes every reading of a feature's battery and writes the run's tables to the folder.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { read } from "./app.mjs";
import { chatMoments, prepareChat } from "./chat.mjs";
import { moments, report } from "./table.mjs";

const FEATURES = { chat: { prepare: prepareChat, moments: chatMoments } };
const ROUNDS = Number(process.env.PROFILE_ROUNDS || 3);

const [feature, folder] = process.argv.slice(2);
const battery = FEATURES[feature];
if (battery === undefined)
  throw new Error(`no battery for ${feature}; there is one for: ${Object.keys(FEATURES).join(", ")}`);
const draws = join(folder, "draws.jsonl");
const readings = join(folder, "readings.jsonl");
const only = process.env.PROFILE_MOMENTS ?? "";
const wanted = battery.moments(await battery.prepare(draws)).filter(({ name }) => name.includes(only));
if (wanted.length === 0) throw new Error(`no moment of ${feature} is named "${only}"`);
for (let round = 1; round <= ROUNDS; round += 1) {
  for (const moment of wanted) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one moment is read at a time
    await read(moment, round, readings);
  }
}
const linesOf = (file) =>
  readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
const taken = { readings: linesOf(readings), bench: linesOf(join(folder, "bench.jsonl")), draws: linesOf(draws) };
const table = moments(taken);
writeFileSync(join(folder, "result.json"), `${JSON.stringify(table, null, 2)}\n`);
writeFileSync(join(folder, "result.md"), report(feature, table, process.env.PROFILE_DRAWN_BY));
for (const { moment, round, failed } of taken.readings) {
  process.stdout.write(
    failed === undefined ? `ok   ${moment}, round ${round}\n` : `FAIL ${moment}, round ${round}: ${failed}\n`,
  );
}
