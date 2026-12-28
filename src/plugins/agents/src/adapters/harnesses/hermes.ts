// What the plugin has of Hermes.
import { HermesConversation, HermesUsageTally } from "@herdr-ade/agent-hermes";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { boundBy, recordedUsage, type HarnessAdapter } from "../harness.ts";
import { HERMES_BIND } from "#bind/hermes.ts";
import type { Clock, TranscriptFollower } from "#follow/follow.ts";
import { createRowsFollower } from "#follow/rows.ts";

/** What stops Hermes' turn: it takes no notice of Esc. Measured on 1.1.2. */
const STOP_KEYS = ["ctrl+c"];

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  database: string,
  session: string,
): TranscriptFollower => createRowsFollower(runners, target, { command: "hermes-rows", database, session }, { clock });

/** Hermes' adapter; its usage is what its database keeps of the session. */
export const hermes: HarnessAdapter = {
  newConversation: () => new HermesConversation(),
  usage: recordedUsage({ bind: HERMES_BIND, agent: "hermes", newTally: () => new HermesUsageTally(), follow }),
  chat: {
    prompt: undefined,
    requests: undefined,
    stopKeys: STOP_KEYS,
    // At an empty prompt the same key ends Hermes.
    stopKeysClose: true,
    // Hermes keeps no record of a command run with `!`, so the chat would show nothing of it.
    shellKeys: [],
    session: (wiring) => ({
      ...boundBy(HERMES_BIND, wiring),
      newConversation: () => new HermesConversation(),
      follow: (target, database, session) => follow(wiring, target, database, session),
      commands: async () => ({ kind: "unknown", reason: "Hermes' commands are not listed to the chat" }),
    }),
  },
};
