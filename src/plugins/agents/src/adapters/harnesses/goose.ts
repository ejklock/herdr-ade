// What the plugin has of goose.
import { GooseConversation, GooseUsageTally } from "@herdr-ade/agent-goose";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { boundByChoice, recordedUsage, type HarnessAdapter } from "../harness.ts";
import { GOOSE_BIND, GOOSE_CHOICE } from "#bind/goose.ts";
import type { Clock, TranscriptFollower } from "#follow/follow.ts";
import { createRowsFollower } from "#follow/rows.ts";

/** What stops goose's turn: it takes no notice of Esc. Measured on 1.64.0. */
const STOP_KEYS = ["ctrl+c"];

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  database: string,
  session: string,
): TranscriptFollower => createRowsFollower(runners, target, { command: "goose-rows", database, session }, { clock });

/** goose's adapter; its usage is summed from what its database records with each of the model's messages. */
export const goose: HarnessAdapter = {
  newConversation: () => new GooseConversation(),
  usage: recordedUsage({ bind: GOOSE_BIND, agent: "goose", newTally: () => new GooseUsageTally(), follow }),
  chat: {
    prompt: undefined,
    requests: undefined,
    stopKeys: STOP_KEYS,
    // At its prompt the same key ends goose.
    stopKeysClose: true,
    shellKeys: [],
    // Measured on 1.64.0: what is typed during a turn becomes one message of the next, a command among it too, and is lost
    // when the turn is stopped.
    holdsMessages: true,
    session: (wiring) => ({
      ...boundByChoice(GOOSE_BIND, GOOSE_CHOICE, wiring),
      newConversation: () => new GooseConversation(),
      follow: (target, database, session) => follow(wiring, target, database, session),
      commands: async () => ({ kind: "unknown", reason: "goose's commands are not listed to the chat" }),
    }),
  },
};
