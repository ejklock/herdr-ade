// What the plugin has of Crush.
import { CrushConversation, CrushUsageTally } from "@herdr-ade/agent-crush";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { boundBy, recordedUsage, type HarnessAdapter } from "../harness.ts";
import { CRUSH_BIND } from "#bind/crush.ts";
import type { Clock, TranscriptFollower } from "#follow/follow.ts";
import { createRowsFollower } from "#follow/rows.ts";

/**
 * What stops Crush's turn: a first Esc only asks for a second one, and with a message waiting in Crush the one before them
 * takes that message out. Crush takes no notice of one more. Measured on 1.2.1.
 */
const STOP_KEYS = ["esc", "esc", "esc"];

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  database: string,
  session: string,
): TranscriptFollower => createRowsFollower(runners, target, { command: "crush-rows", database, session }, { clock });

/** Crush's adapter; its usage is what its database keeps of the session. */
export const crush: HarnessAdapter = {
  newConversation: () => new CrushConversation(),
  usage: recordedUsage({ bind: CRUSH_BIND, agent: "crush", newTally: () => new CrushUsageTally(), follow }),
  chat: {
    prompt: undefined,
    requests: undefined,
    stopKeys: STOP_KEYS,
    session: (wiring) => ({
      ...boundBy(CRUSH_BIND, wiring),
      newConversation: () => new CrushConversation(),
      follow: (target, database, session) => follow(wiring, target, database, session),
      commands: async () => ({ kind: "unknown", reason: "Crush's commands are not listed to the chat" }),
    }),
  },
};
