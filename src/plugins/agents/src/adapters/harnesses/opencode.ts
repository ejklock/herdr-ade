// What the plugin has of OpenCode.
import { OpenCodeConversation } from "@herdr-ade/agent-opencode";
import { boundByChoice, type HarnessAdapter } from "../harness.ts";
import { OPENCODE_BIND, OPENCODE_CHOICE } from "#bind/opencode.ts";
import { createRowsFollower } from "#follow/rows.ts";

/** What stops OpenCode's turn: the first Esc only asks for a second one. Measured on 2.4.4, where Herdr's own stop, one Esc, left it working. */
const STOP_KEYS = ["esc", "esc"];

/** OpenCode's adapter. */
export const openCode: HarnessAdapter = {
  newConversation: () => new OpenCodeConversation(),
  usage: undefined,
  chat: {
    prompt: undefined,
    requests: undefined,
    stopKeys: STOP_KEYS,
    session: (wiring) => ({
      ...boundByChoice(OPENCODE_BIND, OPENCODE_CHOICE, wiring),
      newConversation: () => new OpenCodeConversation(),
      follow: (target, database, session) =>
        createRowsFollower(
          wiring.runners,
          target,
          { command: "opencode-rows", database, session },
          { clock: wiring.clock },
        ),
      commands: async () => ({ kind: "unknown", reason: "OpenCode's commands are not listed to the chat" }),
    }),
  },
};
