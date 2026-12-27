// What the plugin has of Pi.
import { PiConversation, PiUsageTally, piSessionRootOf } from "@herdr-ade/agent-pi";
import type { HelperRunners, HelperTarget } from "@herdr-ade/agent-port";
import { boundBy, recordedUsage, type HarnessAdapter } from "../harness.ts";
import { PI_BIND } from "#bind/pi.ts";
import { createFollowerBelow, type Clock, type TranscriptFollower } from "#follow/follow.ts";

const follow = (
  { runners, clock }: { runners: HelperRunners; clock: Clock },
  target: HelperTarget,
  transcript: string,
): TranscriptFollower => createFollowerBelow(runners, target, piSessionRootOf(transcript), transcript, { clock });

/** Pi's adapter; its usage is the tokens and the cost its session file records, summed over the whole file. */
export const pi: HarnessAdapter = {
  newConversation: () => new PiConversation(),
  usage: recordedUsage({ bind: PI_BIND, agent: "pi", newTally: () => new PiUsageTally(), follow }),
  chat: {
    prompt: undefined,
    requests: undefined,
    session: (wiring) => ({
      ...boundBy(PI_BIND, wiring),
      newConversation: () => new PiConversation(),
      follow: (target, transcript) => follow(wiring, target, transcript),
      commands: async () => ({ kind: "unknown", reason: "Pi's commands are not listed to the chat" }),
    }),
  },
};
