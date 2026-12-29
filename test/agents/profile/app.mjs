// What a battery does to the app and reads of its processes, inside the harness's container.
import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";

/** The processes a table tells, by the name the kernel gives each: the window, herdr-core with its keepers and the chat's reader. */
const PROCESSES = {
  "herdr-app": "the app",
  hc: "herdr-core",
  "herdr-core": "herdr-core",
  "reader-helper": "the reader",
};

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs one of the app's commands; throws with its answer when it fails. */
export const appDo = (command, args = {}) =>
  execFileSync(process.env.H, ["do", command, JSON.stringify(args)], { encoding: "utf8" });

/** The first value of a name in an answer of the app, which may hold lines around its JSON. */
export const field = (answer, name) => new RegExp(`"${name}"\\s*:\\s*"([^"]*)"`).exec(answer)?.[1];

/** Asks again until the answer is yes; throws, naming what never came, after that many seconds. */
export async function until(what, seconds, holds) {
  for (let time = 0; time < seconds * 2; time += 1) {
    if (holds()) return;
    // oxlint-disable-next-line eslint/no-await-in-loop -- it is asked again after a while
    await pause(500);
  }
  throw new Error(`${what} did not come in ${seconds} s`);
}

export const hc = (...args) => execFileSync("hc", args, { encoding: "utf8" });

const TICKS_MS = 1000 / Number(execFileSync("getconf", ["CLK_TCK"], { encoding: "utf8" }));

/** What the known processes used so far and hold now, by process id; one that ends while it is read is left out. */
function processes() {
  const found = new Map();
  for (const pid of readdirSync("/proc").filter((name) => /^\d+$/.test(name))) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const name = PROCESSES[Object.keys(PROCESSES).find((known) => stat.includes(`(${known}`)) ?? ""];
      if (name === undefined) continue;
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      const held = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"));
      found.set(pid, {
        name,
        ms: (Number(fields[11]) + Number(fields[12])) * TICKS_MS,
        mb: Number(held?.[1] ?? 0) / 1024,
      });
    } catch {
      // The process ended between the two reads.
    }
  }
  return found;
}

const added = (numbers, name, more) => ({ ...numbers, [name]: (numbers[name] ?? 0) + more });

/**
 * Takes one reading of a moment and writes it to the run's readings. What a moment throws is written as why it was not read.
 *
 * @param {object} moment - `name`, `per`, `times`, `ready`, which gets the app to where the reading starts, `act`, what is
 *   measured, `check`, which throws when the app is not where the moment says, and `after`, which undoes what it started.
 * @param {number} round - Which round of the run it is.
 * @param {string} file - The run's readings.
 */
export async function read({ name, per, times, ready, act, check, after }, round, file) {
  const write = (more) => appendFileSync(file, `${JSON.stringify({ moment: name, per, round, times, ...more })}\n`);
  try {
    await ready?.();
    await pause(2_500);
    const before = processes();
    const from = Date.now();
    await act();
    const to = Date.now();
    const now = processes();
    let cpu = {};
    let memory = {};
    for (const [pid, { name: process, ms, mb }] of now) {
      cpu = added(cpu, process, ms - (before.get(pid)?.ms ?? 0));
      memory = added(memory, process, mb);
    }
    await pause(1_500);
    await check?.({ from, to });
    write({ from, to, cpu, memory });
  } catch (error) {
    write({ failed: String(error.message ?? error).split("\n")[0] });
  } finally {
    after?.();
  }
}
