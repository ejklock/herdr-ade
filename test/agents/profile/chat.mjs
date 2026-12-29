// The moments of the chat's battery: opened, at rest, hidden, left and come back to, with its agent at work and with its agent
// writing. Two chats of long conversations are open, each in a tab, beside a tab with a plain terminal.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { appDo, field, hc, pause, until } from "./app.mjs";
import { grow, lengthen } from "./transcript.mjs";

const SECONDS = 8;
const TURNS = 60;
const PROJECTS = "/root/.claude/projects";
const REPLIES = JSON.parse(readFileSync("/agents/replies.json", "utf8"));

const drawsIn = (file) => {
  try {
    return readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
};

/** Whether anything of the chat was drawn in that stretch of time: while its agent works, that may be its clock alone. */
const drawnIn = (draws, from, to) =>
  drawsIn(draws).some((line) => line.at > from && line.from < to && line.mod === "chat-view");

const newestTranscript = () =>
  readdirSync(PROJECTS, { recursive: true })
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => join(PROJECTS, name))
    .toSorted((one, other) => statSync(other).mtimeMs - statSync(one).mtimeMs)[0];

/** A tab whose Claude Code finished one turn, turned into the chat of a long conversation. */
async function openChat(name, draws) {
  const made = appDo("tab.new", { name, folder: "/work", argv: ["/tmp/claude-in-work"] });
  const agent = field(made, "terminal");
  await until("Claude Code's input", 60, () => hc("read", agent).includes("shift+tab"));
  hc("send", agent, "--", REPLIES.prompt);
  await until("the end of the turn", 90, () => hc("read", agent).includes("Done: fake-tool-ok"));
  await pause(1_000);
  const transcript = newestTranscript();
  lengthen(transcript, TURNS);
  const from = Date.now();
  appDo("chat.toggle");
  await until("the chat's first draw", 60, () => drawnIn(draws, from, Date.now()));
  return { tab: field(made, "tab"), agent, transcript };
}

/** Opens what the moments need and tells where each thing is. */
export async function prepareChat(draws) {
  appDo("space.new", { name: "battery", argv: ["bash", "-c", "seq 200; exec sleep infinity"] });
  const other = await openChat("claude-1", draws);
  const { tab, agent, transcript } = await openChat("claude-2", draws);
  const terminal = field(
    appDo("tab.new", { name: "shell", argv: ["bash", "-c", "seq 200; exec sleep infinity"] }),
    "tab",
  );
  return { chat: tab, other: other.tab, terminal, agent, transcript, held: REPLIES.held.prompt, draws };
}

/**
 * The moments, in the order a round reads them.
 *
 * @param {object} place - What `prepareChat` opened: the tabs `chat`, `other` and `terminal`, the `agent`'s terminal and its
 *   `transcript`, the prompt it stays at work on, `held`, and the file of the metered draws, `draws`.
 * @returns {object[]} The moments.
 */
export function chatMoments({ chat, other, terminal, agent, transcript, held, draws }) {
  const show = (tab) => appDo("tab.select", { id: tab });
  const back = (tab) => async () => {
    for (let time = 0; time < 4; time += 1) {
      show(tab);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each switch comes to rest before the next
      await pause(1_500);
      show(chat);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each switch comes to rest before the next
      await pause(1_500);
    }
  };
  /** Refuses a reading in which the chat drew, or did not, against what the moment says. */
  const drew =
    (expected) =>
    ({ from, to }) => {
      if (drawnIn(draws, from, to) === expected) return;
      throw new Error(expected ? "the chat was not drawn" : "the chat was drawn while it was hidden");
    };
  const still = () => pause(SECONDS * 1000);
  const second = { per: "a second", times: SECONDS };
  const working = () => hc("ls", "--json").includes('"working"');
  const atWork = async () => {
    show(chat);
    if (working()) return;
    hc("send", agent, "--", held);
    await until("an agent at work", 30, working);
  };
  return [
    {
      name: "opened over its terminal and closed",
      per: "each",
      times: 4,
      ready: () => show(chat),
      act: async () => {
        for (let time = 0; time < 4; time += 1) {
          appDo("chat.toggle");
          // oxlint-disable-next-line eslint/no-await-in-loop -- the terminal is back before the chat opens
          await pause(1_500);
          appDo("chat.toggle");
          // oxlint-disable-next-line eslint/no-await-in-loop -- the chat is whole before it closes
          await pause(2_500);
        }
      },
      check: drew(true),
    },
    { name: "at rest", ...second, ready: () => show(chat), act: still },
    { name: "hidden", ...second, ready: () => show(terminal), act: still, check: drew(false) },
    {
      name: "left for another chat and back",
      per: "a switch",
      times: 8,
      ready: () => show(chat),
      act: back(other),
      check: drew(true),
    },
    {
      name: "left for a terminal and back",
      per: "a switch",
      times: 8,
      ready: () => show(chat),
      act: back(terminal),
      check: drew(true),
    },
    { name: "its agent at work", ...second, ready: atWork, act: still, check: drew(true) },
    {
      name: "its agent writing four lines a second",
      ...second,
      ready: atWork,
      act: () => grow(transcript, SECONDS, 4),
      check: drew(true),
    },
    {
      name: "hidden, with its agent at work",
      ...second,
      ready: async () => {
        await atWork();
        show(terminal);
      },
      act: still,
      check: drew(false),
      after: () => hc("interrupt", agent),
    },
  ];
}
