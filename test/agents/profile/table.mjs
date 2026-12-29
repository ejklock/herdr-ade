// Makes the table of a battery from what its run wrote: the readings, each a moment of a feature between two times with the
// CPU time and the memory of the processes, the counts HERDR_APP_BENCH writes each second and the draws the metered mods
// tell. Pure: it is given the lines and answers the numbers and the text.

/** What of a second's line of HERDR_APP_BENCH is told, by the name it has in the table. */
const WINDOW = { draws: "window", script: "script_ms", build: "materialize_ms", frame: "frame_ms" };

/** A line is written after the second it counts, so one written up to this long after a reading ended is still of it. */
const TOLD_LATE_MS = 1_200;

const sum = (numbers) => numbers.reduce((total, number) => total + number, 0);

/**
 * The middle, the least and the most of some numbers.
 *
 * @param {readonly number[]} numbers - At least one.
 * @returns {{ middle: number, least: number, most: number }} The three; the middle of an even count is the mean of its two.
 */
export function spread(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  const middle = sorted.length % 2 === 1 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
  return { middle, least: sorted[0], most: sorted.at(-1) };
}

/** One reading's numbers, those of time and count for each action or second of it. */
function readingOf(reading, bench, draws) {
  const { from, to, times } = reading;
  const seconds = bench.filter(({ t }) => t * 1000 > from && t * 1000 <= to + TOLD_LATE_MS);
  const window = Object.fromEntries(
    Object.entries(WINDOW).map(([name, key]) => [name, sum(seconds.map((line) => line[key])) / times]),
  );
  const cpu = Object.fromEntries(Object.entries(reading.cpu).map(([process, ms]) => [process, ms / times]));
  const views = {};
  for (const line of draws.filter(
    ({ at, from: since }) => since >= from - TOLD_LATE_MS && at > from && at <= to + TOLD_LATE_MS,
  ))
    for (const [name, view] of Object.entries(line.views)) {
      const own = (views[`${line.mod}: ${name}`] ??= { draws: 0, ms: 0, longest: 0, stopped: 0 });
      own.draws += view.started / times;
      own.ms += view.ms / times;
      own.longest = Math.max(own.longest, view.longest);
      own.stopped += view.started - view.finished;
    }
  return { window, cpu, memory: reading.memory, views };
}

/** The same named numbers of each reading, each as its spread; a reading that lacks one counts as none of it. */
function spreads(records) {
  const names = [...new Set(records.flatMap((record) => Object.keys(record)))];
  return Object.fromEntries(names.map((name) => [name, spread(records.map((record) => record[name] ?? 0))]));
}

/** The views drawn in a moment's readings, each with its spreads and what is told of all the readings together. */
function viewsOf(readings) {
  const names = [...new Set(readings.flatMap(({ views }) => Object.keys(views)))];
  return Object.fromEntries(
    names.map((name) => {
      const own = readings.map(({ views }) => views[name] ?? { draws: 0, ms: 0, longest: 0, stopped: 0 });
      return [
        name,
        {
          draws: spread(own.map(({ draws }) => draws)),
          ms: spread(own.map(({ ms }) => ms)),
          longest: Math.max(...own.map(({ longest }) => longest)),
          stopped: sum(own.map(({ stopped }) => stopped)),
        },
      ];
    }),
  );
}

/**
 * The numbers of each moment over its rounds.
 *
 * @param {object} run - What the run wrote: `readings`, `bench` and `draws`, each a list of records.
 * @returns {object[]} The moments in the order first read: the name, what the numbers are for each of, and either why it was
 *   not measured or the rounds, `window`, `cpu`, `memory` and `views`.
 */
export function moments({ readings, bench, draws }) {
  const names = [...new Set(readings.map(({ moment }) => moment))];
  return names.map((name) => {
    const own = readings.filter(({ moment }) => moment === name);
    const { per } = own[0];
    const failed = own.find((reading) => reading.failed !== undefined);
    if (failed !== undefined) return { name, per, failed: failed.failed };
    const read = own.map((reading) => readingOf(reading, bench, draws));
    if (bench.length === 0) return { name, per, failed: "Herdr wrote no counts" };
    return {
      name,
      per,
      rounds: own.length,
      window: spreads(read.map(({ window }) => window)),
      cpu: spreads(read.map(({ cpu }) => cpu)),
      memory: spreads(read.map(({ memory }) => memory)),
      views: viewsOf(read),
    };
  });
}

const number = (value) => (value >= 100 ? value.toFixed(0) : value.toFixed(1));
const cell = ({ middle, least, most }) => `${number(middle)} (${number(least)}–${number(most)})`;
const row = (cells) => `| ${cells.join(" | ")} |`;
const table = (heads, rows) => [row(heads), row(heads.map(() => "---")), ...rows.map(row)].join("\n");

/**
 * The battery's report, in Markdown.
 *
 * @param {string} feature - The feature measured.
 * @param {ReturnType<typeof moments>} read - Its moments.
 * @param {string} drawnBy - What drew the app's pixels: the graphics card's name, or the processor.
 * @returns {string} The text: the window's numbers, the processes' and each view's; a moment not measured says why.
 */
export function report(feature, read, drawnBy) {
  const measured = read.filter(({ failed }) => failed === undefined);
  const missed = read.filter(({ failed }) => failed !== undefined);
  const processes = [...new Set(measured.flatMap(({ cpu }) => Object.keys(cpu)))];
  const named = ({ name, per }) => `${name}, ${per}`;
  const parts = [
    `# Battery: ${feature}`,
    `Each number is the middle of ${measured[0]?.rounds ?? 0} rounds, with the least and the most. Times are in milliseconds, memory in MB. The pixels were drawn by ${drawnBy}.`,
  ];
  if (measured.length > 0)
    parts.push(
      "## The window",
      table(
        ["Moment", "Draws", "Scripts", "Elements built", "Frame"],
        measured.map((moment) => [named(moment), ...Object.keys(WINDOW).map((name) => cell(moment.window[name]))]),
      ),
      "## The processes",
      table(
        ["Moment", ...processes.map((name) => `CPU of ${name}`), ...processes.map((name) => `Memory of ${name}`)],
        measured.map((moment) => [
          named(moment),
          ...processes.map((name) => cell(moment.cpu[name] ?? spread([0]))),
          ...processes.map((name) => cell(moment.memory[name] ?? spread([0]))),
        ]),
      ),
      "## The views",
      "Herdr stops a draw that takes more than 50 ms, and shows a red line until the next.",
      table(
        ["Moment", "View", "Draws", "Time", "Longest draw", "Draws stopped"],
        measured.flatMap((moment) =>
          Object.entries(moment.views)
            .sort(([, a], [, b]) => b.ms.middle - a.ms.middle)
            .map(([name, view]) => [
              named(moment),
              name,
              cell(view.draws),
              cell(view.ms),
              number(view.longest),
              view.stopped,
            ]),
        ),
      ),
    );
  if (missed.length > 0) parts.push("## Not measured", ...missed.map(({ name, failed }) => `- ${name}: ${failed}`));
  return `${parts.join("\n\n")}\n`;
}
