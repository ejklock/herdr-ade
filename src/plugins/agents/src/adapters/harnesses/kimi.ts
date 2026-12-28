// What the plugin has of Kimi Code.
import { KimiConversation, KimiUsageTally, kimiSessionRootOf } from "@herdr-ade/agent-kimi";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { boundBy, recordedUsage, type HarnessAdapter } from "../harness.ts";
import { KIMI_BIND } from "#bind/kimi.ts";
import { createFollowerBelow, type Clock, type TranscriptFollower } from "#follow/follow.ts";

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  transcript: string,
): TranscriptFollower => createFollowerBelow(runners, target, kimiSessionRootOf(transcript), transcript, { clock });

/** Kimi Code's adapter; its usage is summed from what its session file records of each request. */
export const kimi: HarnessAdapter = {
  newConversation: () => new KimiConversation(),
  usage: recordedUsage({ bind: KIMI_BIND, agent: "kimi", newTally: () => new KimiUsageTally(), follow }),
  chat: {
    prompt: undefined,
    requests: undefined,
    session: (wiring) => ({
      ...boundBy(KIMI_BIND, wiring),
      newConversation: () => new KimiConversation(),
      follow: (target, transcript) => follow(wiring, target, transcript),
      commands: async () => ({ kind: "unknown", reason: "Kimi Code's commands are not listed to the chat" }),
    }),
  },
};
