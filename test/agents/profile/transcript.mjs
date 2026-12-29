// Makes a Claude Code conversation long, or has it grow at a steady pace, by adding turns to the transcript the chat follows.
import { appendFileSync, readFileSync } from "node:fs";
import { longTranscript } from "/repo/src/plugins/agents/tests/ui/conversation/long-transcript.ts";
import { pause } from "./app.mjs";

const recordsOf = (file) =>
  readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));

/** Records of made-up turns that go on from the last one of the transcript, with ids no earlier call gave. */
function following(file, turns) {
  const written = recordsOf(file);
  const { sessionId } = written.find((record) => record.sessionId !== undefined);
  let parent = written.findLast((record) => record.uuid !== undefined).uuid;
  const mark = written.length.toString(36);
  return longTranscript(turns).map(({ text }) => {
    const record = JSON.parse(text);
    const uuid = `${record.uuid}-${mark}`;
    const next = { ...record, sessionId, uuid, parentUuid: parent };
    parent = uuid;
    const id = record.message.id;
    return id === undefined ? next : { ...next, message: { ...record.message, id: `${id}_${mark}` } };
  });
}

const lineOf = (record) => `${JSON.stringify(record)}\n`;

/** Adds that many turns at once. */
export const lengthen = (file, turns) => appendFileSync(file, following(file, turns).map(lineOf).join(""));

/** Adds lines one by one for that many seconds. */
export async function grow(file, seconds, linesPerSecond) {
  const lines = following(file, Math.ceil((seconds * linesPerSecond) / 7)).slice(0, seconds * linesPerSecond);
  for (const line of lines) {
    appendFileSync(file, lineOf(line));
    // oxlint-disable-next-line eslint/no-await-in-loop -- the lines come at a pace
    await pause(1000 / linesPerSecond);
  }
}
