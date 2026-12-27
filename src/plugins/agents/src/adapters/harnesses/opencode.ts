// What the plugin has of OpenCode.
import { OpenCodeConversation } from "@herdr-ade/agent-opencode";
import { boundByChoice, type HarnessAdapter } from "../harness.ts";
import { OPENCODE_BIND, OPENCODE_CHOICE } from "#bind/opencode.ts";
import { createRowsFollower } from "#follow/rows.ts";

/** OpenCode's adapter. */
export const openCode: HarnessAdapter = {
  newConversation: () => new OpenCodeConversation(),
  usage: undefined,
  chat: {
    prompt: undefined,
    requests: undefined,
    session: (wiring) => ({
      ...boundByChoice(OPENCODE_BIND, OPENCODE_CHOICE, wiring),
      newConversation: () => new OpenCodeConversation(),
      follow: (target, database, session) =>
        createRowsFollower(wiring.runners, target, { database, session }, { clock: wiring.clock }),
      commands: async () => ({ kind: "unknown", reason: "OpenCode's commands are not listed to the chat" }),
    }),
  },
};
